package th.co.glr.hr.paymentslip;

import jakarta.servlet.http.HttpSession;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.common.ApiException;

@RestController
@RequestMapping("/api/payment-slips")
public class PaymentSlipController {
    private final PaymentSlipService service;
    private final SessionContext sessions;

    public PaymentSlipController(PaymentSlipService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    record ReturnRequest(String reason) {}

    record LinkRequest(Long receiptId) {}

    record AmountRequest(BigDecimal amount) {}

    @GetMapping("/open-deals")
    Map<String, List<PaymentSlipDto.OpenDeal>> openDeals(@RequestParam(required = false) String q, HttpSession session) {
        return Map.of("deals", service.openDeals(q, sessions.requireUser(session)));
    }

    @GetMapping
    Map<String, List<PaymentSlipDto>> list(@RequestParam(required = false) Long ticketId,
                                           @RequestParam(required = false) String status, HttpSession session) {
        return Map.of("slips", service.list(ticketId, status, sessions.requireUser(session)));
    }

    @GetMapping("/missing")
    Map<String, List<PaymentSlipDto.MissingReceipt>> missing(HttpSession session) {
        return Map.of("receipts", service.missing(sessions.requireUser(session)));
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Map<String, PaymentSlipDto> submit(@RequestParam long ticketId, @RequestParam("file") MultipartFile file,
                                       @RequestParam BigDecimal amount,
                                       @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate transferDate,
                                       @RequestParam(required = false) String note,
                                       @RequestParam(required = false) String invoiceNumber,
                                       @RequestParam(required = false) String moneyKind,
                                       @RequestParam(required = false) Long aiCustomerId,
                                       @RequestParam(required = false) String aiCustomerSource,
                                       @RequestParam(required = false) String aiAddress,
                                       @RequestParam(required = false) String aiBranch,
                                       @RequestParam(required = false) MultipartFile addressFile, HttpSession session) {
        var kind = new PaymentSlipService.Kind(moneyKind, aiCustomerId, aiCustomerSource, aiAddress, aiBranch, addressFile);
        return Map.of("slip", service.submit(ticketId, file, amount, transferDate, note, invoiceNumber, kind,
            sessions.requireUser(session)));
    }

    @GetMapping("/ai-customers")
    PaymentSlipDto.AiCustomers aiCustomers(@RequestParam long ticketId, HttpSession session) {
        return service.aiCustomers(ticketId, sessions.requireUser(session));
    }

    /** Spec 0038 AC-8. Multipart like the submit, because a correction may need an address file. */
    @PutMapping(value = "/{id}/kind", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    Map<String, PaymentSlipDto> changeKind(@PathVariable long id,
                                           @RequestParam(required = false) String moneyKind,
                                           @RequestParam(required = false) Long aiCustomerId,
                                           @RequestParam(required = false) String aiCustomerSource,
                                           @RequestParam(required = false) String aiAddress,
                                           @RequestParam(required = false) String aiBranch,
                                           @RequestParam(required = false) MultipartFile addressFile, HttpSession session) {
        var kind = new PaymentSlipService.Kind(moneyKind, aiCustomerId, aiCustomerSource, aiAddress, aiBranch, addressFile);
        return Map.of("slip", service.changeKind(id, kind, sessions.requireUser(session)));
    }

    /** {@code inline} to look at it on screen; the default downloads it, for the Express document set. */
    @GetMapping("/{id}/file")
    ResponseEntity<Resource> file(@PathVariable long id, @RequestParam(defaultValue = "false") boolean inline,
                                  HttpSession session) {
        PaymentSlipDto slip = service.requireReadable(id, sessions.requireUser(session));
        // The saved name leads with the deal code and transfer date, so a folder of slips sorts into its jobs.
        String name = slip.ticketCode() + "_" + slip.transferDate() + "_" + slip.fileName();
        return serve(slip.attachmentId(), slip.mimeType(), name, inline);
    }

    /** The address file of an AI slip (spec 0038): whoever may read the slip. */
    @GetMapping("/{id}/address-file")
    ResponseEntity<Resource> addressFile(@PathVariable long id, @RequestParam(defaultValue = "false") boolean inline,
                                         HttpSession session) {
        PaymentSlipDto slip = service.requireReadable(id, sessions.requireUser(session));
        if (slip.ai() == null || slip.ai().addressAttachmentId() == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบไฟล์");
        }
        return serve(slip.ai().addressAttachmentId(), slip.ai().addressMimeType(),
            slip.ticketCode() + "_" + slip.transferDate() + "_" + slip.ai().addressFileName(), inline);
    }

    private ResponseEntity<Resource> serve(long attachmentId, String mimeType, String name, boolean inline) {
        String path = service.filePath(attachmentId);
        Resource resource = path == null ? null : new FileSystemResource(path);
        if (resource == null || !resource.exists()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไฟล์ถูกลบออกจากเซิร์ฟเวอร์แล้ว");
        }
        return ResponseEntity.ok()
            .contentType(MediaType.parseMediaType(mimeType))
            .header("X-Content-Type-Options", "nosniff")
            .header(HttpHeaders.CONTENT_DISPOSITION,
                (inline ? ContentDisposition.inline() : ContentDisposition.attachment())
                    .filename(name, StandardCharsets.UTF_8).build().toString())
            .body(resource);
    }

    @PostMapping("/{id}/return")
    Map<String, PaymentSlipDto> sendBack(@PathVariable long id, @RequestBody ReturnRequest request, HttpSession session) {
        return Map.of("slip", service.sendBack(id, request.reason(), sessions.requireUser(session)));
    }

    @PostMapping("/{id}/withdraw")
    Map<String, PaymentSlipDto> withdraw(@PathVariable long id, HttpSession session) {
        return Map.of("slip", service.withdraw(id, sessions.requireUser(session)));
    }

    @PostMapping("/{id}/amount")
    Map<String, PaymentSlipDto> editAmount(@PathVariable long id, @RequestBody AmountRequest request, HttpSession session) {
        return Map.of("slip", service.editAmount(id, request.amount(), sessions.requireUser(session)));
    }

    @PostMapping("/{id}/link")
    Map<String, PaymentSlipDto> link(@PathVariable long id, @RequestBody LinkRequest request, HttpSession session) {
        return Map.of("slip", service.link(id, request.receiptId(), sessions.requireUser(session)));
    }
}
