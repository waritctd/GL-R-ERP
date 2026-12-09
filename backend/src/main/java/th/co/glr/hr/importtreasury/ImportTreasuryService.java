package th.co.glr.hr.importtreasury;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.attachment.FileAttachmentBlobRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.ImportTreasuryPolicy;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFileDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FileLocation;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.InvoiceChange;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.SupplierInvoiceDto;
import th.co.glr.hr.importtreasury.ImportTreasuryRepository.InvoiceFields;

/** Import treasury (spec 0016). Access: {@link ImportTreasuryPolicy}. Slice T1: the factory file box. */
@Service
public class ImportTreasuryService {
    static final Set<String> KINDS = Set.of("PRICE_LIST", "CONDITIONS");
    /** PDF, Excel, Word and images, by file extension (a browser often sends Excel and Word as octet-stream). */
    static final Map<String, String> MIME_BY_EXTENSION = Map.of(
        "pdf", "application/pdf",
        "xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "xls", "application/vnd.ms-excel",
        "docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "jpg", "image/jpeg", "jpeg", "image/jpeg", "png", "image/png", "gif", "image/gif", "webp", "image/webp");
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final Pattern CURRENCY = Pattern.compile("^[A-Z]{3}$");
    private static final BigDecimal MAX_AMOUNT = new BigDecimal("99999999999999.99");
    private static final String DENIED = "ไม่มีสิทธิ์เข้าถึงรายการนี้";

    private final ImportTreasuryRepository repo;
    private final FileStorageService storage;
    private final FileAttachmentBlobRepository blobs;

    public ImportTreasuryService(ImportTreasuryRepository repo, FileStorageService storage, FileAttachmentBlobRepository blobs) {
        this.repo = repo;
        this.storage = storage;
        this.blobs = blobs;
    }

    /** One object per dashboard card, added by the slice that ships it. */
    public Map<String, Object> summary(UserPrincipal actor) {
        requireRead(actor);
        LocalDate today = LocalDate.now(BANGKOK);
        var rows = repo.dueTotals(today, today.plusDays(7));
        Map<String, Object> card = new LinkedHashMap<>();
        card.put("count", rows.stream().mapToInt(ImportTreasuryRepository.DueTotal::count).sum());
        card.put("overdueCount", rows.stream().mapToInt(ImportTreasuryRepository.DueTotal::overdue).sum());
        card.put("nextDueDate", rows.stream().map(ImportTreasuryRepository.DueTotal::nextDue).min(LocalDate::compareTo).orElse(null));
        card.put("totals", rows.stream().map(r -> Map.of("currency", r.currency(), "amount", r.amount())).toList());
        var rates = repo.fxLatestUpTo(today);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("factoryPayments", card);
        out.put("fxRates", rates.isEmpty() ? null : Map.of("rates", rates.stream().map(r -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("bank", r.bank());
            m.put("currency", r.currency());
            m.put("sellingTt", r.sellingTt());
            m.put("change", r.change());
            m.put("rateDate", r.rateDate());
            return m;
        }).toList()));
        return out;
    }

    public List<FactoryDto> factories(UserPrincipal actor) {
        requireRead(actor);
        Map<Long, Map<String, FactoryFileDto>> newest = new LinkedHashMap<>();
        for (FactoryFileDto f : repo.newestFiles()) {
            newest.computeIfAbsent(f.factoryId(), k -> new LinkedHashMap<>()).put(f.kind(), f);
        }
        List<FactoryDto> out = new ArrayList<>();
        for (var f : repo.factories()) {
            Map<String, FactoryFileDto> mine = newest.getOrDefault(f.id(), Map.of());
            out.add(new FactoryDto(f.id(), f.name(), f.country(), mine.get("PRICE_LIST"), mine.get("CONDITIONS"), f.creditDays()));
        }
        return out;
    }

    public List<FactoryFileDto> files(long factoryId, UserPrincipal actor) {
        requireRead(actor);
        requireFactory(factoryId);
        return repo.filesOf(factoryId);
    }

    @Transactional
    public FactoryFileDto upload(long factoryId, String kind, MultipartFile file, String note, LocalDate validFrom, UserPrincipal actor) {
        requireWrite(actor);
        requireFactory(factoryId);
        if (kind == null || !KINDS.contains(kind)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ประเภทไฟล์ไม่ถูกต้อง (ไฟล์ราคา หรือ เงื่อนไขการขาย)");
        }
        if (file == null || file.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไฟล์ว่างเปล่า");
        }
        String mime = checkedMime(file);
        String trimmed = cleanNote(note);
        long attachmentId = storeFile("factory_file", "factory-file", factoryId, file, mime, actor);
        long id = repo.insertFile(factoryId, kind, attachmentId, trimmed, validFrom, actor.id());
        return repo.file(id).orElseThrow();
    }

    @Transactional
    public void remove(long fileId, UserPrincipal actor) {
        requireWrite(actor);
        if (repo.remove(fileId, actor.id()) == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์นี้");
        }
    }

    public FileLocation location(long fileId, UserPrincipal actor) {
        requireRead(actor);
        return repo.location(fileId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์นี้"));
    }

    public byte[] content(FileLocation location) {
        return blobs.findContent(location.attachmentId())
            .orElseThrow(() -> new ApiException(HttpStatus.GONE, "ไฟล์นี้สูญหายจากระบบจัดเก็บ กรุณาติดต่อผู้ดูแลระบบ"));
    }

    /** The stored type comes from the checked extension, never from the client. */
    private static String checkedMime(MultipartFile file) {
        String name = file.getOriginalFilename() == null ? "" : file.getOriginalFilename();
        String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT) : "";
        String mime = MIME_BY_EXTENSION.get(ext);
        if (mime == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "รองรับเฉพาะไฟล์ PDF, Excel (.xlsx, .xls), Word (.docx) หรือรูปภาพ");
        }
        return mime;
    }

    private static String cleanNote(String note) {
        String trimmed = note == null || note.isBlank() ? null : note.trim();
        if (trimmed != null && trimmed.length() > 255) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "หมายเหตุยาวเกินไป (ไม่เกิน 255 ตัวอักษร)");
        }
        return trimmed;
    }

    private long storeFile(String domain, String storageDomain, long ownerId, MultipartFile file, String mime, UserPrincipal actor) {
        var stored = storage.storeInDatabase(storageDomain, ownerId, file, Set.of());
        long attachmentId = repo.insertAttachment(domain, ownerId, stored.fileName(), stored.storageKey(), mime,
            stored.fileSize(), actor.id());
        blobs.saveContent(attachmentId, stored.content());
        return attachmentId;
    }

    @Transactional
    public FactoryDto setCreditDays(long factoryId, Integer creditDays, UserPrincipal actor) {
        requireWrite(actor);
        requireFactory(factoryId);
        if (creditDays != null && (creditDays < 0 || creditDays > 365)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "จำนวนวันเครดิตต้องอยู่ระหว่าง 0 ถึง 365 วัน");
        }
        repo.setCreditDays(factoryId, creditDays);
        return factories(actor).stream().filter(f -> f.id() == factoryId).findFirst().orElseThrow();
    }

    public List<SupplierInvoiceDto> invoices(String status, Long factoryId, UserPrincipal actor) {
        requireRead(actor);
        String s = status == null ? "OPEN" : status.toUpperCase(Locale.ROOT);
        if (!Set.of("OPEN", "PAID", "ALL").contains(s)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "สถานะไม่ถูกต้อง");
        }
        return repo.invoices(s, factoryId, today());
    }

    @Transactional
    public SupplierInvoiceDto createInvoice(Long factoryId, String invoiceNo, LocalDate invoiceDate, BigDecimal amount,
                                            String currency, Long roundId, LocalDate dueDate, String note,
                                            MultipartFile file, UserPrincipal actor) {
        requireWrite(actor);
        if (factoryId == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาเลือกโรงงาน");
        }
        var factory = repo.factory(factoryId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบโรงงานนี้"));
        if (invoiceDate == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุวันที่ใบแจ้งหนี้");
        }
        InvoiceFields v = validated(factoryId, invoiceNo, invoiceDate, amount, currency, roundId,
            due(invoiceDate, dueDate, factory.creditDays()), factory.creditDays(), cleanNote(note), null);
        String mime = file == null || file.isEmpty() ? null : checkedMime(file);
        Long attachmentId = mime == null ? null : storeFile("supplier_invoice", "supplier-invoice", factoryId, file, mime, actor);
        long id = insert(v, attachmentId, actor);
        return repo.invoice(id, today()).orElseThrow();
    }

    @Transactional
    public SupplierInvoiceDto changeInvoice(long id, InvoiceChange c, UserPrincipal actor) {
        requireWrite(actor);
        SupplierInvoiceDto cur = lockedOpen(id);
        if (c.factoryId() != null && c.factoryId() != cur.factoryId()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่สามารถเปลี่ยนโรงงานของใบแจ้งหนี้ได้ กรุณายกเลิกแล้วเพิ่มใหม่");
        }
        long factoryId = cur.factoryId();
        var factory = repo.factory(factoryId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบโรงงานนี้"));
        LocalDate invoiceDate = c.invoiceDate() != null ? c.invoiceDate() : cur.invoiceDate();
        Integer creditDays = factoryId != cur.factoryId() ? factory.creditDays() : cur.creditDays();
        LocalDate dueDate;
        if (c.dueDate() != null) {
            dueDate = c.dueDate();
        } else if (c.invoiceDate() != null && creditDays != null
            && cur.dueDate().equals(cur.invoiceDate().plusDays(creditDays))) { // a hand set due date is kept
            dueDate = invoiceDate.plusDays(creditDays);
        } else if (cur.dueDate().isBefore(invoiceDate)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันครบกำหนดต้องไม่ก่อนวันที่ใบแจ้งหนี้ กรุณาระบุวันครบกำหนด");
        } else {
            dueDate = cur.dueDate();
        }
        InvoiceFields v = validated(factoryId, c.invoiceNo() != null ? c.invoiceNo() : cur.invoiceNo(), invoiceDate,
            c.amount() != null ? c.amount() : cur.amount(), c.currency() != null ? c.currency() : cur.currency(),
            Boolean.TRUE.equals(c.clearShipmentRound()) ? null : c.shipmentRoundId() != null ? c.shipmentRoundId() : cur.shipmentRoundId(), dueDate, creditDays,
            c.note() != null ? cleanNote(c.note()) : cur.note(), id);
        try {
            repo.updateInvoice(id, v, actor.id());
        } catch (DuplicateKeyException e) {
            throw duplicate();
        }
        return repo.invoice(id, today()).orElseThrow();
    }

    @Transactional
    public SupplierInvoiceDto markPaid(long id, LocalDate paidOn, UserPrincipal actor) {
        requireWrite(actor);
        SupplierInvoiceDto cur = lockedOpen(id);
        if (paidOn == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุวันที่จ่าย");
        }
        if (paidOn.isAfter(today())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่จ่ายต้องไม่เป็นวันในอนาคต");
        }
        if (paidOn.isBefore(cur.invoiceDate())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่จ่ายต้องไม่ก่อนวันที่ใบแจ้งหนี้");
        }
        repo.markPaid(id, paidOn, actor.id());
        return repo.invoice(id, today()).orElseThrow();
    }

    @Transactional
    public SupplierInvoiceDto undoPaid(long id, UserPrincipal actor) {
        requireWrite(actor);
        SupplierInvoiceDto cur = locked(id);
        if (!"PAID".equals(cur.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบแจ้งหนี้นี้ยังไม่ได้ทำเครื่องหมายว่าจ่ายแล้ว");
        }
        repo.undoPaid(id, actor.id());
        return repo.invoice(id, today()).orElseThrow();
    }

    @Transactional
    public SupplierInvoiceDto cancelInvoice(long id, String reason, UserPrincipal actor) {
        requireWrite(actor);
        lockedOpen(id);
        String r = reason == null ? "" : reason.trim();
        if (r.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุเหตุผลที่ยกเลิก");
        }
        if (r.length() > 255) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เหตุผลยาวเกินไป (ไม่เกิน 255 ตัวอักษร)");
        }
        repo.cancel(id, r, actor.id());
        return repo.invoice(id, today()).orElseThrow();
    }

    public FileLocation invoiceFile(long id, UserPrincipal actor) {
        requireRead(actor);
        return repo.invoiceFile(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์นี้"));
    }

    private static LocalDate today() {
        return LocalDate.now(BANGKOK);
    }

    private SupplierInvoiceDto locked(long id) {
        if (!repo.lockInvoice(id)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบแจ้งหนี้นี้");
        }
        return repo.invoice(id, today()).orElseThrow();
    }

    private SupplierInvoiceDto lockedOpen(long id) {
        SupplierInvoiceDto cur = locked(id);
        if ("CANCELLED".equals(cur.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบแจ้งหนี้นี้ถูกยกเลิกแล้ว");
        }
        if ("PAID".equals(cur.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบแจ้งหนี้นี้จ่ายแล้ว กรุณายกเลิกการจ่ายก่อน");
        }
        return cur;
    }

    private static LocalDate due(LocalDate invoiceDate, LocalDate dueDate, Integer creditDays) {
        if (dueDate != null) {
            return dueDate;
        }
        if (creditDays == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "โรงงานนี้ยังไม่ได้ตั้งจำนวนวันเครดิต กรุณาระบุวันครบกำหนด");
        }
        return invoiceDate.plusDays(creditDays);
    }

    private InvoiceFields validated(long factoryId, String invoiceNo, LocalDate invoiceDate, BigDecimal amount, String currency,
                                    Long roundId, LocalDate dueDate, Integer creditDays, String note, Long exceptId) {
        String no = invoiceNo == null ? "" : invoiceNo.trim();
        if (no.isEmpty() || no.length() > 60) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุเลขที่ใบแจ้งหนี้ (ไม่เกิน 60 ตัวอักษร)");
        }
        BigDecimal money = amount == null ? null : amount.setScale(2, RoundingMode.HALF_UP);
        if (money == null || money.signum() <= 0 || money.compareTo(MAX_AMOUNT) > 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "จำนวนเงินต้องมากกว่า 0");
        }
        String cur = currency == null ? "" : currency.trim().toUpperCase(Locale.ROOT);
        if (!CURRENCY.matcher(cur).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "สกุลเงินไม่ถูกต้อง (ตัวอักษร 3 ตัว เช่น USD)");
        }
        if (dueDate.isBefore(invoiceDate)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันครบกำหนดต้องไม่ก่อนวันที่ใบแจ้งหนี้");
        }
        if (roundId != null && !repo.roundExists(roundId)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบรอบนำเข้านี้");
        }
        if (repo.invoiceNoTaken(factoryId, no, exceptId)) {
            throw duplicate();
        }
        return new InvoiceFields(factoryId, no, invoiceDate, money, cur, creditDays, dueDate, roundId, note);
    }

    private long insert(InvoiceFields v, Long attachmentId, UserPrincipal actor) {
        try {
            return repo.insertInvoice(v, attachmentId, actor.id());
        } catch (DuplicateKeyException e) {
            throw duplicate();
        }
    }

    private static ApiException duplicate() {
        return new ApiException(HttpStatus.CONFLICT, "เลขที่ใบแจ้งหนี้นี้ของโรงงานนี้มีอยู่แล้ว");
    }

    private void requireFactory(long id) {
        if (!repo.factoryExists(id)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบโรงงานนี้");
        }
    }

    private static void requireRead(UserPrincipal actor) {
        if (!ImportTreasuryPolicy.canRead(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, DENIED);
        }
    }

    private static void requireWrite(UserPrincipal actor) {
        if (!ImportTreasuryPolicy.canWrite(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, DENIED);
        }
    }
}
