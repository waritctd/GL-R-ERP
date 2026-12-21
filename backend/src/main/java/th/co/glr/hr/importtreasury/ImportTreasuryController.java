package th.co.glr.hr.importtreasury;

import jakarta.servlet.http.HttpSession;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoriesResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFileDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFilesResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.CancelRequest;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.CreditDaysRequest;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRateRequest;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRateResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRatesResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxReadResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FileLocation;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.InvoiceChange;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.PaidRequest;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.SupplierInvoiceResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.SupplierInvoicesResponse;

/** การเงินนำเข้า (spec 0016). Authorisation lives in ImportTreasuryService via ImportTreasuryPolicy. */
@RestController
@RequestMapping("/api/import-treasury")
public class ImportTreasuryController {
    private final ImportTreasuryService service;
    private final FxRateService fx;
    private final SessionContext sessions;

    public ImportTreasuryController(ImportTreasuryService service, FxRateService fx, SessionContext sessions) {
        this.service = service;
        this.fx = fx;
        this.sessions = sessions;
    }

    @GetMapping("/summary")
    Map<String, Object> summary(HttpSession session) {
        return service.summary(sessions.requireUser(session));
    }

    @GetMapping("/fx-rates")
    FxRatesResponse fxRates(@RequestParam(defaultValue = "30") int days, HttpSession session) {
        return fx.rates(days, sessions.requireUser(session));
    }

    @PostMapping("/fx-rates")
    FxRateResponse typeFxRate(@RequestBody FxRateRequest body, HttpSession session) {
        return new FxRateResponse(fx.type(body, sessions.requireUser(session)));
    }

    @PostMapping("/fx-rates/read-now")
    FxReadResponse readFxNow(HttpSession session) {
        return new FxReadResponse(fx.readNow(sessions.requireUser(session)));
    }

    @GetMapping("/factories")
    FactoriesResponse factories(HttpSession session) {
        return new FactoriesResponse(service.factories(sessions.requireUser(session)));
    }

    @GetMapping("/factories/{id}/files")
    FactoryFilesResponse files(@PathVariable long id, HttpSession session) {
        return new FactoryFilesResponse(service.files(id, sessions.requireUser(session)));
    }

    @PostMapping("/factories/{id}/files")
    Map<String, FactoryFileDto> upload(@PathVariable long id, @RequestParam String kind,
                                       @RequestParam("file") MultipartFile file,
                                       @RequestParam(required = false) String note,
                                       @RequestParam(required = false) LocalDate validFrom, HttpSession session) {
        return Map.of("file", service.upload(id, kind, file, note, validFrom, sessions.requireUser(session)));
    }

    @DeleteMapping("/factory-files/{fileId}")
    ResponseEntity<Void> remove(@PathVariable long fileId, HttpSession session) {
        service.remove(fileId, sessions.requireUser(session));
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/factory-files/{fileId}/file")
    ResponseEntity<Resource> download(@PathVariable long fileId, HttpSession session) {
        return attachment(service.location(fileId, sessions.requireUser(session)));
    }

    @PutMapping("/factories/{id}/credit-days")
    FactoryResponse creditDays(@PathVariable long id, @RequestBody CreditDaysRequest body, HttpSession session) {
        return new FactoryResponse(service.setCreditDays(id, body.creditDays(), sessions.requireUser(session)));
    }

    @GetMapping("/supplier-invoices")
    SupplierInvoicesResponse invoices(@RequestParam(required = false) String status,
                                      @RequestParam(required = false) Long factoryId, HttpSession session) {
        return new SupplierInvoicesResponse(service.invoices(status, factoryId, sessions.requireUser(session)));
    }

    @PostMapping("/supplier-invoices")
    SupplierInvoiceResponse createInvoice(@RequestParam(required = false) Long factoryId, @RequestParam(required = false) String invoiceNo,
                                          @RequestParam(required = false) LocalDate invoiceDate,
                                          @RequestParam(required = false) BigDecimal amount,
                                          @RequestParam(required = false) String currency,
                                          @RequestParam(required = false) Long shipmentRoundId,
                                          @RequestParam(required = false) LocalDate dueDate,
                                          @RequestParam(required = false) String note,
                                          @RequestParam(value = "file", required = false) MultipartFile file, HttpSession session) {
        return new SupplierInvoiceResponse(service.createInvoice(factoryId, invoiceNo, invoiceDate, amount, currency,
            shipmentRoundId, dueDate, note, file, sessions.requireUser(session)));
    }

    @PatchMapping("/supplier-invoices/{id}")
    SupplierInvoiceResponse changeInvoice(@PathVariable long id, @RequestBody InvoiceChange body, HttpSession session) {
        return new SupplierInvoiceResponse(service.changeInvoice(id, body, sessions.requireUser(session)));
    }

    @GetMapping("/supplier-invoices/{id}/file")
    ResponseEntity<Resource> invoiceFile(@PathVariable long id, HttpSession session) {
        return attachment(service.invoiceFile(id, sessions.requireUser(session)));
    }

    @PostMapping("/supplier-invoices/{id}/paid")
    SupplierInvoiceResponse paid(@PathVariable long id, @RequestBody PaidRequest body, HttpSession session) {
        return new SupplierInvoiceResponse(service.markPaid(id, body.paidOn(), sessions.requireUser(session)));
    }

    @DeleteMapping("/supplier-invoices/{id}/paid")
    SupplierInvoiceResponse undoPaid(@PathVariable long id, HttpSession session) {
        return new SupplierInvoiceResponse(service.undoPaid(id, sessions.requireUser(session)));
    }

    @PostMapping("/supplier-invoices/{id}/cancel")
    SupplierInvoiceResponse cancel(@PathVariable long id, @RequestBody CancelRequest body, HttpSession session) {
        return new SupplierInvoiceResponse(service.cancelInvoice(id, body.reason(), sessions.requireUser(session)));
    }

    private ResponseEntity<Resource> attachment(FileLocation f) {
        byte[] bytes = service.content(f);
        String mime = f.mimeType() != null ? f.mimeType() : MediaType.APPLICATION_OCTET_STREAM_VALUE;
        return ResponseEntity.ok().contentType(MediaType.parseMediaType(mime))
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(f.fileName(), java.nio.charset.StandardCharsets.UTF_8).build().toString())
            .body(new ByteArrayResource(bytes));
    }
}
