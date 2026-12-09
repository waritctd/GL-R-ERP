package th.co.glr.hr.importtreasury;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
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
    private static final String DENIED = "ไม่มีสิทธิ์เข้าถึงรายการนี้";

    private final ImportTreasuryRepository repo;
    private final FileStorageService storage;
    private final FileAttachmentBlobRepository blobs;

    public ImportTreasuryService(ImportTreasuryRepository repo, FileStorageService storage, FileAttachmentBlobRepository blobs) {
        this.repo = repo;
        this.storage = storage;
        this.blobs = blobs;
    }

    /** One object per dashboard card, each null until its slice ships: nothing yet. */
    public Map<String, Object> summary(UserPrincipal actor) {
        requireRead(actor);
        return Map.of();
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
            out.add(new FactoryDto(f.id(), f.name(), f.country(), mine.get("PRICE_LIST"), mine.get("CONDITIONS")));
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
        String name = file.getOriginalFilename() == null ? "" : file.getOriginalFilename();
        String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT) : "";
        String mime = MIME_BY_EXTENSION.get(ext); // the stored type comes from the checked extension, never from the client
        if (mime == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "รองรับเฉพาะไฟล์ PDF, Excel (.xlsx, .xls), Word (.docx) หรือรูปภาพ");
        }
        String trimmed = note == null || note.isBlank() ? null : note.trim();
        if (trimmed != null && trimmed.length() > 255) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "หมายเหตุยาวเกินไป (ไม่เกิน 255 ตัวอักษร)");
        }
        var stored = storage.storeInDatabase("factory-file", factoryId, file, Set.of());
        long attachmentId = repo.insertAttachment(factoryId, stored.fileName(), stored.storageKey(), mime,
            stored.fileSize(), actor.id());
        blobs.saveContent(attachmentId, stored.content());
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
