package th.co.glr.hr.importrequest;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.auth.ImportStaff;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.importrequest.ImportRequestDtos.ImportRequestDto;
import th.co.glr.hr.importrequest.ImportRequestDtos.ImportRequestItemDto;
import th.co.glr.hr.importrequest.ImportRequestDtos.IrLineCodeDto;
import th.co.glr.hr.importrequest.IrLineCodeRepository.DealLine;
import th.co.glr.hr.notification.DealNoticeText;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.DealLifecycle;
import th.co.glr.hr.ticket.RelatedDocumentType;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;
import th.co.glr.hr.ticket.TicketSummaryDto;

/**
 * Product codes on the ใบขอซื้อ (boards KC1 / KC2). A code on an ISSUED IR is corrected in place by the people who run the
 * import steps (import, Sales Support, CEO): same number, step and rounds, any step including RECEIVED, orders without a งาน
 * included, with who / when / the old code kept. Before the IR exists, the people who may issue it type the missing codes, or
 * ask import, who may then type them too.
 */
@Service
public class IrLineCodeService {
    private final ImportRequestRepository stored;
    private final IrLineCodeRepository codes;
    private final ImportRequestService irService;
    private final TicketRepository tickets;
    private final NotificationRepository notifications;

    public IrLineCodeService(ImportRequestRepository stored, IrLineCodeRepository codes, ImportRequestService irService,
                             TicketRepository tickets, NotificationRepository notifications) {
        this.stored = stored;
        this.codes = codes;
        this.irService = irService;
        this.tickets = tickets;
        this.notifications = notifications;
    }

    /** Returns false when the unsent order email was edited by hand and so still carries the old code. */
    @Transactional
    public boolean correct(long lineId, String rawCode, UserPrincipal actor) {
        boolean runsImport = irService.runsImportSteps(actor);
        ImportRequestRepository.LineToLink probe = stored.findLine(lineId);
        // A DRAFT line belongs to whoever may issue it; everyone else gets the same 403 whether the line exists or not.
        if (!runsImport && (probe == null || probe.ticketId() == null || !ImportRequestStatus.DRAFT.equals(probe.status())
                || !irService.canFullWrite(probe.ticketId(), actor))) {
            throw forbidden();
        }
        if (probe == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรายการนี้ในใบขอซื้อ");
        }
        String code = clean(rawCode);
        codes.lockIrAndDrafts(probe.importRequestId());
        ImportRequestDto before = irService.requireStored(probe.importRequestId());
        ImportRequestItemDto line = before.items().stream().filter(i -> i.id() == lineId).findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรายการนี้ในใบขอซื้อ"));
        if (ImportRequestStatus.SUPERSEDED.equals(before.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "ใบขอซื้อฉบับนี้ถูกแทนที่แล้ว แก้ไขไม่ได้");
        }
        boolean issued = ImportRequestStatus.ISSUED.equals(before.status());
        if (issued && !runsImport) {
            throw forbidden(); // issued between the probe and the lock
        }
        if (code.equals(line.code()) && !line.codeMissing()) {
            return true;
        }
        codes.changeLineCode(lineId, line.code(), code, actor.id());
        if (before.ticketId() != null && line.ticketItemId() != null) {
            DealLine dealLine = codes.ticketLine(before.ticketId(), line.ticketItemId());
            if (dealLine != null) {
                codes.saveCode(dealLine, code, actor.id()); // so the next IR of this line keeps the correction
            }
        }
        if (issued && !code.equals(line.code())) {
            irService.tellSupportCodeCorrected(before, line.code(), code, line.size(), actor);
        }
        if (!issued || before.ticketId() == null) {
            return true;
        }
        tickets.addEventWithDocument(before.ticketId(), actor.id(), actor.name(), TicketEventKind.IMPORT_STEP_ADVANCED, null, null,
            CODE_EVENT_PREFIX + before.docNumber() + ": " + line.code() + " → " + code, RelatedDocumentType.IMPORT_REQUEST, before.id());
        return irService.refreshUntouchedEmail(before);
    }

    /** DealHistoryPanel labels the event by this prefix (it has no event kind of its own, like the step undo). */
    static final String CODE_EVENT_PREFIX = "แก้รหัสสินค้าในใบขอซื้อ ";

    @Transactional
    public List<IrLineCodeDto> save(long ticketId, List<ImportRequestRequests.DealLineCodeInput> inputs, UserPrincipal actor) {
        TicketSummaryDto deal = requireDeal(ticketId);
        boolean importSide = irService.runsImportSteps(actor)
            && (!ImportStaff.is(actor) || tickets.isInImportScope(ticketId) || tickets.hasIrCodeRequest(ticketId));
        if (!importSide && !irService.canFullWrite(ticketId, actor)) {
            throw forbidden();
        }
        requireActive(ticketId);
        Map<Long, ImportRequestQueryRepository.LineFactoryCandidate> lines = linesById(ticketId);
        boolean confirmed = tickets.hasItems(ticketId);
        Map<Long, String> wanted = new LinkedHashMap<>();
        for (var in : inputs) {
            if (!lines.containsKey(in.ticketItemId())) {
                throw new ApiException(HttpStatus.CONFLICT, "รายการเปลี่ยนไปแล้ว กรุณาเปิดหน้านี้ใหม่แล้วใส่รหัสอีกครั้ง");
            }
            wanted.put(in.ticketItemId(), clean(in.code()));
        }
        Map<Long, List<String>> answeredByAsker = new LinkedHashMap<>();
        wanted.forEach((id, code) -> {
            var line = lines.get(id);
            codes.saveCode(dealLine(ticketId, id, confirmed), code, actor.id());
            var state = line.lineCode();
            if (state.missing() && state.askedById() != null && state.askedById() != actor.id()) {
                answeredByAsker.computeIfAbsent(state.askedById(), k -> new ArrayList<>())
                    .add(ImportRequestService.lineName(line) + " → " + code);
            }
        });
        answeredByAsker.forEach((asker, filled) -> notifications.notifyEmployeeAtLink(asker, "IMPORT_CODE_FILLED",
            actor.name() + " ใส่รหัสสินค้าที่ขอไว้แล้ว: " + String.join(", ", filled) + "\n"
                + DealNoticeText.dealLabel(deal.code(), deal.customerName())
                + "\nสิ่งที่ต้องทำต่อ: กลับไปที่งานแล้วออกใบขอซื้อ (IR)", "/tickets/" + ticketId));
        return irService.lineCodes(ticketId);
    }

    @Transactional
    public List<IrLineCodeDto> ask(long ticketId, List<Long> ticketItemIds, UserPrincipal actor) {
        TicketSummaryDto deal = requireDeal(ticketId);
        if (!irService.canFullWrite(ticketId, actor)) {
            throw forbidden();
        }
        requireActive(ticketId);
        var lines = linesById(ticketId);
        boolean confirmed = tickets.hasItems(ticketId);
        List<String> asked = new ArrayList<>();
        for (Long id : new LinkedHashSet<>(ticketItemIds)) {
            var line = lines.get(id);
            if (line == null) {
                throw new ApiException(HttpStatus.CONFLICT, "รายการเปลี่ยนไปแล้ว กรุณาเปิดหน้านี้ใหม่");
            }
            if (line.lineCode().missing() && line.lineCode().askedAt() == null) { // a second tap asks nothing new
                codes.ask(dealLine(ticketId, id, confirmed), actor.id());
                asked.add(ImportRequestService.lineName(line) + (line.size() == null || line.size().isBlank() ? "" : " " + line.size()));
            }
        }
        if (!asked.isEmpty()) {
            notifications.notifyByRoleAtLink("import", "IMPORT_CODE_REQUESTED",
                actor.name() + " ขอรหัสสินค้า " + asked.size() + " รายการ: " + String.join(", ", asked) + "\n"
                    + DealNoticeText.dealLabel(deal.code(), deal.customerName())
                    + "\nสิ่งที่ต้องทำต่อ: ใส่รหัสในหน้างาน เซลล์รออยู่เพื่อออกใบขอซื้อ (IR)", "/import/deals/" + ticketId);
        }
        return irService.lineCodes(ticketId);
    }

    private DealLine dealLine(long ticketId, long id, boolean confirmed) {
        return confirmed ? codes.ticketLine(ticketId, id) : new DealLine(ticketId, null, id);
    }

    private Map<Long, ImportRequestQueryRepository.LineFactoryCandidate> linesById(long ticketId) {
        Map<Long, ImportRequestQueryRepository.LineFactoryCandidate> out = new LinkedHashMap<>();
        irService.linesToOrder(ticketId).forEach(l -> out.put(l.line().ticketItemId(), l.line()));
        return out;
    }

    private TicketSummaryDto requireDeal(long ticketId) {
        return tickets.findSummaryById(ticketId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
    }

    /** Locks the deal row for the rest of the transaction, so the lines read next cannot change under us. */
    private void requireActive(long ticketId) {
        if (!DealLifecycle.ACTIVE.equals(tickets.lockTicketForUpdate(ticketId))) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ไม่ได้อยู่ในสถานะที่ดำเนินการได้");
        }
    }

    /** One line of text: the code is printed in one cell of the form. */
    private static String clean(String raw) {
        String code = raw == null ? "" : raw.replaceAll("[\\s\\u00A0\\uFEFF]+", " ").strip();
        if (code.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาใส่รหัสสินค้า");
        }
        return code;
    }

    private static ApiException forbidden() {
        return new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
    }
}
