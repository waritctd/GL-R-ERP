package th.co.glr.hr.deliverytrip;

import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.DelayRequest;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.DeliverResponse;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.Home;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.Trip;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest;

@RestController
@RequestMapping("/api/delivery-trips")
public class DeliveryTripController {
    private final DeliveryTripService service;
    private final SessionContext sessions;

    public DeliveryTripController(DeliveryTripService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/home")
    Home home(HttpSession session) {
        return service.home(sessions.requireUser(session));
    }

    /** ส่งของออก as one list, a page at a time (request #141): view ALL, QUEUE or DELIVERED, searched, cut by day, sorted. */
    @GetMapping("/outbound")
    DeliveryTripDtos.Outbound outbound(@RequestParam(required = false) String view, @RequestParam(required = false) String q,
                                       @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
                                       @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
                                       @RequestParam(required = false) String sort, @RequestParam(required = false) String dir,
                                       @RequestParam(required = false) Integer page, @RequestParam(required = false) Integer size,
                                       HttpSession session) {
        return service.outbound(view, q, from, to, sort, dir, page, size, sessions.requireUser(session));
    }

    /** The filtered rows of ส่งของออก as the report's Excel workbook. */
    @GetMapping("/outbound/export")
    org.springframework.http.ResponseEntity<byte[]> exportOutbound(@RequestParam(required = false) String view,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to, HttpSession session) {
        var file = service.exportOutbound(view, q, from, to, sessions.requireUser(session));
        return org.springframework.http.ResponseEntity.ok()
            .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION,
                org.springframework.http.ContentDisposition.attachment().filename("outbound-delivery.xlsx").build().toString())
            .header("X-Export-Rows", String.valueOf(file.rows()))
            .header("X-Export-Truncated", String.valueOf(file.truncated()))
            .header(org.springframework.http.HttpHeaders.ACCESS_CONTROL_EXPOSE_HEADERS, "X-Export-Rows, X-Export-Truncated")
            .contentType(org.springframework.http.MediaType.parseMediaType(
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
            .body(file.workbook());
    }

    /** The trips tab (spec 0023 p6): THIS_WEEK, NEXT_WEEK or ALL, optionally searched, cut at a few hundred trips. */
    @GetMapping("/list")
    DeliveryTripDtos.Schedule list(@RequestParam(required = false) String range, @RequestParam(required = false) String q,
                                   HttpSession session) {
        return service.list(range, q, sessions.requireUser(session));
    }

    /** Whom a typed คนขับ counts as: the employee who will be told, or nobody (an outsourced driver). The manager's form. */
    @GetMapping("/driver-match")
    DeliveryTripDtos.DriverMatch driverMatch(@RequestParam(required = false) String name, HttpSession session) {
        return service.driverMatch(name, sessions.requireUser(session));
    }

    @PostMapping
    Trip create(@RequestBody TripRequest request, HttpSession session) {
        return service.create(request, sessions.requireUser(session));
    }

    /** บันทึกข้อมูลการจัดส่ง (spec 0023): one round onto the trip of its date, slot and vehicle type. */
    @PostMapping("/schedule")
    Trip schedule(@RequestBody DeliveryTripDtos.ScheduleRequest request, HttpSession session) {
        return service.schedule(request, sessions.requireUser(session));
    }

    /** เอกสารอื่น ๆ of one job on one trip (spec 0023). */
    @PatchMapping("/{id}/tickets/{ticketId}/other-docs")
    Trip setOtherDocs(@PathVariable long id, @PathVariable long ticketId, @RequestBody DeliveryTripDtos.OtherDocsRequest request,
                      HttpSession session) {
        return service.setOtherDocs(id, ticketId, request, sessions.requireUser(session));
    }

    @PatchMapping("/{id}")
    Trip update(@PathVariable long id, @RequestBody TripRequest request, HttpSession session) {
        return service.update(id, request, sessions.requireUser(session));
    }

    @PostMapping("/{id}/rounds/{rid}/delay")
    Trip delay(@PathVariable long id, @PathVariable long rid, @RequestBody DelayRequest request, HttpSession session) {
        return service.delay(id, rid, !Boolean.FALSE.equals(request.delayed()), sessions.requireUser(session));
    }

    @PostMapping("/{id}/cancel")
    Trip cancel(@PathVariable long id, HttpSession session) {
        return service.cancel(id, sessions.requireUser(session));
    }

    @PostMapping("/{id}/deliver")
    DeliverResponse deliver(@PathVariable long id, HttpSession session) {
        return service.deliver(id, sessions.requireUser(session));
    }
}
