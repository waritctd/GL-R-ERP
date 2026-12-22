package th.co.glr.hr.deliveryrequest;

import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.format.annotation.DateTimeFormat.ISO;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.ConfirmInvoiceRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.CreateRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.IssuerReturnRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.ReturnRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.RoundResponse;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.RoundsResponse;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.SendRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.TaxInvoiceUpload;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.UpdateRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.InvoiceTotalRequest;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.VoidInvoiceRequest;
import th.co.glr.hr.ticket.RoundDeliveryRequest;

@RestController
@RequestMapping("/api")
public class DeliveryRequestController {
    private final DeliveryRequestService service;
    private final SessionContext sessions;

    public DeliveryRequestController(DeliveryRequestService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/delivery-requests/ship-statuses")
    DeliveryRequestDtos.ShipStatusesResponse shipStatuses(HttpSession session) {
        return new DeliveryRequestDtos.ShipStatusesResponse(service.shipStatusList(sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/ship-statuses")
    ShipStatusCatalog.Status addShipStatus(@RequestBody DeliveryRequestDtos.NewShipStatusRequest request, HttpSession session) {
        return service.addShipStatus(request.label(), request.group(), sessions.requireUser(session));
    }

    @PatchMapping("/delivery-requests/ship-statuses/{code}")
    ShipStatusCatalog.Status updateShipStatus(@PathVariable String code, @RequestBody DeliveryRequestDtos.ShipStatusUpdateRequest request,
                                              HttpSession session) {
        return service.updateShipStatus(code, request.label(), request.active(), request.group(), sessions.requireUser(session));
    }

    @GetMapping("/delivery-requests/awaiting-invoice")
    DeliveryRequestDtos.InvoiceQueueResponse awaitingInvoice(@RequestParam(required = false) String q,
                                                             @RequestParam(required = false) Long repId, HttpSession session) {
        return new DeliveryRequestDtos.InvoiceQueueResponse(service.invoiceQueue(q, repId, sessions.requireUser(session)));
    }

    @GetMapping("/delivery-requests/issued")
    DeliveryRequestDtos.IssuedInvoicesResponse issued(@RequestParam(required = false) String q, @RequestParam(required = false) Long repId,
                                                      @RequestParam(required = false) Integer page, HttpSession session) {
        return service.issuedInvoices(q, repId, page, sessions.requireUser(session));
    }

    @GetMapping("/delivery-requests/cancelled")
    DeliveryRequestDtos.CancelledInvoicesResponse cancelled(@RequestParam(required = false) String q, @RequestParam(required = false) Long repId,
                                                            @RequestParam(required = false) Integer page, HttpSession session) {
        return service.cancelledInvoices(q, repId, page, sessions.requireUser(session));
    }

    @GetMapping("/delivery-requests/counts")
    DeliveryRequestDtos.InvoiceCounts invoiceCounts(@RequestParam(required = false) String q, @RequestParam(required = false) Long repId,
                                                    HttpSession session) {
        return service.invoiceCounts(q, repId, sessions.requireUser(session));
    }

    @GetMapping("/delivery-requests/report")
    DeliveryRequestDtos.ReportResponse report(@RequestParam(required = false) @DateTimeFormat(iso = ISO.DATE) LocalDate from,
                                              @RequestParam(required = false) @DateTimeFormat(iso = ISO.DATE) LocalDate to,
                                              @RequestParam(required = false) String status, @RequestParam(required = false) String q,
                                              @RequestParam(required = false) Integer page, @RequestParam(required = false) Integer size,
                                              HttpSession session) {
        return service.report(from, to, status, q, page, size, sessions.requireUser(session));
    }

    /** รายงานขนส่ง as Excel (spec 0023): the same filters as /report, every row (up to the service's cap). */
    @GetMapping("/delivery-requests/report/export")
    org.springframework.http.ResponseEntity<byte[]> exportReport(
            @RequestParam(required = false) @DateTimeFormat(iso = ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = ISO.DATE) LocalDate to,
            @RequestParam(required = false) String status, @RequestParam(required = false) String q, HttpSession session) {
        var file = service.exportReport(from, to, status, q, sessions.requireUser(session));
        // The screen reads these two: a filter wider than the cap says so instead of handing over a short file unannounced.
        return org.springframework.http.ResponseEntity.ok()
            .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION,
                org.springframework.http.ContentDisposition.attachment().filename("shipping-report.xlsx").build().toString())
            .header("X-Export-Rows", String.valueOf(file.rows()))
            .header("X-Export-Truncated", String.valueOf(file.truncated()))
            .header(org.springframework.http.HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, "X-Export-Rows, X-Export-Truncated")
            .contentType(org.springframework.http.MediaType.parseMediaType(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .body(file.workbook());
    }

    /** A proof of delivery attached by mistake, swapped for the right file (spec 0023); the old one stays reachable. */
    @PostMapping("/delivery-requests/{rid}/proof/{attachmentId}/replace")
    RoundResponse replaceProof(@PathVariable long rid, @PathVariable long attachmentId, @RequestParam("file") MultipartFile file,
                               HttpSession session) {
        return new RoundResponse(service.replaceProof(rid, file, attachmentId, sessions.requireUser(session)));
    }

    /** A proof of delivery attached by mistake, taken off the round (spec 0023); the file stays, marked removed. */
    @PostMapping("/delivery-requests/{rid}/proof/{attachmentId}/remove")
    RoundResponse removeProof(@PathVariable long rid, @PathVariable long attachmentId, HttpSession session) {
        return new RoundResponse(service.removeProof(rid, attachmentId, sessions.requireUser(session)));
    }

    @GetMapping("/delivery-requests/{rid}/detail")
    DeliveryRequestDtos.DetailResponse detail(@PathVariable long rid, HttpSession session) {
        return service.detail(rid, sessions.requireUser(session));
    }

    @PostMapping("/delivery-requests/{rid}/payment-proof")
    DeliveryRequestDtos.PaymentProofResponse attachPaymentProof(@PathVariable long rid, @RequestParam("file") MultipartFile file,
                                     @RequestParam("invoiceIssuance") int invoiceIssuance, HttpSession session) {
        return service.attachPaymentProof(rid, file, invoiceIssuance, sessions.requireUser(session));
    }

    @GetMapping("/tickets/{ticketId}/delivery-requests")
    RoundsResponse list(@PathVariable long ticketId, HttpSession session) {
        return service.list(ticketId, sessions.requireUser(session));
    }

    @PostMapping("/tickets/{ticketId}/delivery-requests")
    RoundResponse createDraft(@PathVariable long ticketId, @RequestBody(required = false) CreateRequest request,
                              HttpSession session) {
        return new RoundResponse(service.createDraft(ticketId, request == null ? null : request.quotationId(),
            request == null ? null : request.customerCode(), sessions.requireUser(session)));
    }

    @PatchMapping("/delivery-requests/{rid}")
    RoundResponse update(@PathVariable long rid, @RequestBody UpdateRequest request, HttpSession session) {
        return new RoundResponse(service.update(rid, request, sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/files")
    RoundResponse addFile(@PathVariable long rid, @RequestParam("file") MultipartFile file, HttpSession session) {
        return new RoundResponse(service.addFile(rid, file, sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/send")
    RoundResponse send(@PathVariable long rid, @RequestBody(required = false) SendRequest request, HttpSession session) {
        return new RoundResponse(service.send(rid, request == null ? null : request.systemDocs(),
            request == null ? null : request.preDeposit(), request == null ? null : request.preDepositDate(),
            request == null ? null : request.customerCode(), sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/forward")
    RoundResponse forward(@PathVariable long rid, @RequestBody(required = false) DeliveryRequestDtos.ForwardRequest request,
                          HttpSession session) {
        return new RoundResponse(service.forward(rid, request == null ? null : request.plannedShipDate(), sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/tax-invoice")
    TaxInvoiceUpload attachTaxInvoice(@PathVariable long rid, @RequestParam("file") MultipartFile file, HttpSession session) {
        var actor = sessions.requireUser(session);
        // The PDF is read here, outside any transaction and row lock.
        return service.attachTaxInvoice(rid, file, actor, service.prepareTaxInvoice(file, actor));
    }

    /** The issuer picks a PDF already attached to the round as the invoice file (spec 0028, slice 2). */
    @PostMapping("/delivery-requests/{rid}/tax-invoice/from-attachment")
    TaxInvoiceUpload attachTaxInvoiceFromAttachment(@PathVariable long rid, @RequestBody AttachmentPick request, HttpSession session) {
        var actor = sessions.requireUser(session);
        return service.attachTaxInvoiceFromAttachment(rid, actor, service.prepareTaxInvoiceFromAttachment(rid, request.attachmentId(), actor));
    }

    record AttachmentPick(long attachmentId) {}

    @PostMapping("/delivery-requests/{rid}/replace-invoice-file")
    DeliveryRequestDtos.ReplacedInvoiceFile replaceInvoiceFile(@PathVariable long rid, @RequestParam("file") MultipartFile file,
                                     @RequestParam("replaces") long replaces, @RequestParam(value = "reason", required = false) String reason,
                                     HttpSession session) {
        var actor = sessions.requireUser(session);
        // Read here too: the PDF is parsed outside any transaction and row lock.
        return service.replaceInvoiceFile(rid, file, replaces, reason, actor, service.prepareReplacement(rid, file, actor));
    }

    @PostMapping("/delivery-requests/{rid}/check-invoice-file")
    DeliveryRequestDtos.CheckedInvoiceFile checkInvoiceFile(@PathVariable long rid, @RequestParam("file") MultipartFile file,
                                                            HttpSession session) {
        return service.checkInvoiceFile(rid, file, sessions.requireUser(session));
    }

    @PostMapping("/delivery-requests/{rid}/attach-invoice-file")
    RoundResponse attachInvoiceFile(@PathVariable long rid, @RequestParam("file") MultipartFile file, HttpSession session) {
        var actor = sessions.requireUser(session);
        // Read here too: the PDF is parsed outside any transaction and row lock.
        return new RoundResponse(service.attachInvoiceFile(rid, file, actor, service.checkInvoiceFile(rid, file, actor)));
    }

    @PostMapping("/delivery-requests/{rid}/confirm-invoice")
    RoundResponse confirmInvoice(@PathVariable long rid, @RequestBody ConfirmInvoiceRequest request, HttpSession session) {
        return new RoundResponse(service.confirmInvoice(rid, request, sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/void-invoice")
    RoundResponse voidInvoice(@PathVariable long rid, @RequestBody VoidInvoiceRequest request, HttpSession session) {
        return new RoundResponse(service.voidInvoice(rid, request, sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/invoice-total")
    RoundResponse editInvoiceTotal(@PathVariable long rid, @RequestBody InvoiceTotalRequest request, HttpSession session) {
        return new RoundResponse(service.editInvoiceTotal(rid, request, sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/return-to-sales")
    RoundResponse sendBackForwarded(@PathVariable long rid, @RequestBody IssuerReturnRequest request, HttpSession session) {
        return new RoundResponse(service.sendBackForwarded(rid, request, sessions.requireUser(session)));
    }

    @PostMapping("/delivery-requests/{rid}/deliveries")
    RoundResponse recordDelivery(@PathVariable long rid, @jakarta.validation.Valid @RequestBody RoundDeliveryRequest request,
                                 HttpSession session) {
        return new RoundResponse(service.recordDelivery(rid, request, sessions.requireUser(session)));
    }

    /** What an undo would take back (the dialog reads it); the manager only. */
    @GetMapping("/delivery-requests/{rid}/deliveries/latest")
    DeliveryRequestDtos.LatestDeliveryDto latestDelivery(@PathVariable long rid, HttpSession session) {
        return service.latestDelivery(rid, sessions.requireUser(session));
    }

    /** Undo the newest delivery record of the request; the manager only (request #141). */
    @PostMapping("/delivery-requests/{rid}/deliveries/undo")
    RoundResponse undoDelivery(@PathVariable long rid, HttpSession session) {
        return new RoundResponse(service.undoLatestDelivery(rid, sessions.requireUser(session)));
    }

    @PatchMapping("/delivery-requests/{rid}/planned-ship-date")
    RoundResponse setPlannedShipDate(@PathVariable long rid, @RequestBody DeliveryRequestDtos.PlannedShipDateRequest request,
                                     HttpSession session) {
        return new RoundResponse(service.setPlannedShipDate(rid, request.plannedShipDate(), sessions.requireUser(session)));
    }

    @PatchMapping("/delivery-requests/{rid}/ship-status")
    RoundResponse setShipStatus(@PathVariable long rid, @RequestBody DeliveryRequestDtos.ShipStatusRequest request, HttpSession session) {
        return new RoundResponse(service.setShipStatus(rid, request, sessions.requireUser(session)));
    }

    @PatchMapping("/delivery-requests/{rid}/pickup")
    RoundResponse setPickup(@PathVariable long rid, @RequestBody DeliveryRequestDtos.PickupRequest request, HttpSession session) {
        return new RoundResponse(service.setPickup(rid, Boolean.TRUE.equals(request.customerPickup()), sessions.requireUser(session)));
    }

    // รหัสลูกค้า (spec 0022): optional everywhere; who may pick, clear or create is DeliveryRequestService's rule.
    @GetMapping("/delivery-requests/{rid}/customer-code-options")
    DeliveryRequestDtos.CustomerCodeOptions customerCodeOptions(@PathVariable long rid, @RequestParam(required = false) String q,
                                                                HttpSession session) {
        return service.customerCodeOptions(rid, q, sessions.requireUser(session));
    }

    @PatchMapping("/delivery-requests/{rid}/customer-code")
    RoundResponse setCustomerCode(@PathVariable long rid, @RequestBody DeliveryRequestDtos.CustomerCodeRequest request,
                                  HttpSession session) {
        var actor = sessions.requireUser(session);
        return new RoundResponse(service.setCustomerCode(rid, request == null ? null : request.customerCode(), actor));
    }

    @PostMapping("/delivery-requests/{rid}/customer-codes")
    DeliveryRequestDtos.CreatedCustomerCode createCustomerCode(@PathVariable long rid,
                                                               @RequestBody DeliveryRequestDtos.CreateCustomerCodeRequest request,
                                                               HttpSession session) {
        return service.createCustomerCode(rid, request, sessions.requireUser(session));
    }

    @PostMapping("/delivery-requests/{rid}/return")
    RoundResponse sendBack(@PathVariable long rid, @RequestBody ReturnRequest request, HttpSession session) {
        return new RoundResponse(service.sendBack(rid, request, sessions.requireUser(session)));
    }
}
