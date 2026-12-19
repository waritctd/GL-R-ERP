package th.co.glr.hr.deliverytrip;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import th.co.glr.hr.auth.DivisionAccessPolicy;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.auth.OutboundReader;
import th.co.glr.hr.auth.WarehouseStaff;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ThaiText;
import th.co.glr.hr.deliveryrequest.DeliveryRequestDtos;
import th.co.glr.hr.deliveryrequest.DeliveryRequestService;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.DeliverResponse;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.DeliverResult;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.Home;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.RoundItem;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.Trip;
import th.co.glr.hr.deliverytrip.DeliveryTripDtos.TripRequest;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.RoundDeliveryRequest;

/**
 * The warehouse's delivery trips (รอบรถ). The manager (every warehouse person when nobody holds the title) plans, edits,
 * cancels and delivers them; every warehouse person reads them, delays a stop (เลื่อนส่ง) and types a job's เอกสารอื่น ๆ
 * (spec 0023). The home list is also read by {@link OutboundReader} (CEO, sales team) for the การขนส่ง page. Every change
 * that moves a round is written to the round's and the job's history and told to sales in the portal. Delivering reuses
 * the round's record-delivery rule, one transaction per round, so one blocked order never holds back the rest.
 */
@Service
public class DeliveryTripService implements DeliveryRequestService.TripStops {
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final String OPEN = "OPEN";

    private final DeliveryTripRepository trips;
    private final DeliveryRequestService deliveryRequests;
    private final EmployeeAuthRepository employees;
    private final NotificationRepository notifications;
    private final TransactionTemplate tx;

    public DeliveryTripService(DeliveryTripRepository trips, DeliveryRequestService deliveryRequests,
                               EmployeeAuthRepository employees, NotificationRepository notifications,
                               PlatformTransactionManager transactionManager) {
        this.trips = trips;
        this.deliveryRequests = deliveryRequests;
        this.employees = employees;
        this.notifications = notifications;
        this.tx = new TransactionTemplate(transactionManager);
        deliveryRequests.wireTripStops(this);
    }

    private DeliveryTripRepository.Viewer viewerOf(UserPrincipal actor) {
        return new DeliveryTripRepository.Viewer(actor.id(), deliveryRequests.readsEveryRound(actor));
    }

    private void requireOutboundReader(UserPrincipal actor) {
        // The CEO and the sales team read the outbound leg (การขนส่ง), and so does every warehouse person (spec 0023 p8).
        if (!OutboundReader.is(actor, employees)) {
            requireWarehouse(actor);
        }
    }

    public Home home(UserPrincipal actor) {
        requireOutboundReader(actor);
        var viewer = viewerOf(actor);
        LocalDate today = LocalDate.now(BANGKOK);
        LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        List<RoundItem> open = trips.unplanned(viewer).stream().map(this::withBuyer).toList();
        return new Home(today,
            // spec 0028: a round marked invoiced outside lists with the checks until the warehouse has checked it, never as plannable
            open.stream().filter(r -> DeliveryRequestDtos.SENT.equals(r.status()) || r.awaitingCheck()).toList(),
            open.stream().filter(r -> DeliveryRequestDtos.FORWARDED.equals(r.status()) && !r.awaitingCheck()).toList(),
            open.stream().filter(r -> DeliveryRequestDtos.INVOICED.equals(r.status()) && !r.awaitingCheck()
                && !r.customerPickup()).toList(),
            open.stream().filter(r -> DeliveryRequestDtos.INVOICED.equals(r.status()) && !r.awaitingCheck()
                && r.customerPickup()).toList(),
            trips.trips(monday, monday.plusDays(6), viewer).stream().map(this::withBuyers).toList(), trips.recentRoutes());
    }

    /**
     * ส่งของออก as one list (request #141): {@code view} ALL (default), QUEUE or DELIVERED, searched by {@code q}, cut by the day
     * range {@code from}/{@code to}, sorted by {@code sort} (date, customer, doc, status; newest first by default) and paged. The
     * counts are over the whole filtered set, not the page. No money anywhere.
     */
    public DeliveryTripDtos.Outbound outbound(String view, String q, LocalDate from, LocalDate to, String sort, String dir,
                                              Integer page, Integer size, UserPrincipal actor) {
        requireOutboundReader(actor);
        String group = switch (view == null || view.isBlank() ? "ALL" : view) {
            case "ALL" -> null;
            case "QUEUE" -> "QUEUE";
            case "DELIVERED" -> "DELIVERED";
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกมุมมองของรายการส่งของออก");
        };
        if (sort != null && !sort.isBlank() && !List.of("date", "customer", "doc", "status").contains(sort)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เรียงตามคอลัมน์นี้ไม่ได้");
        }
        var viewer = viewerOf(actor);
        int pageSize = size == null ? 50 : Math.max(1, Math.min(size, DeliveryTripDtos.OUTBOUND_MAX_SIZE));
        int pageNo = page == null ? 0 : Math.max(0, page);
        boolean desc = !"asc".equalsIgnoreCase(dir);
        var n = trips.deskCounts(q, from, to, viewer);
        int queue = n.getOrDefault("QUEUE", 0), delivered = n.getOrDefault("DELIVERED", 0), cancelled = n.getOrDefault("CANCELLED", 0);
        // A cancelled request is in neither group: it shows under ALL only, so all can be more than queue plus delivered.
        int total = group == null ? queue + delivered + cancelled : "QUEUE".equals(group) ? queue : delivered;
        var found = trips.desk(group, q, from, to, sort, desc, pageSize, pageNo * pageSize, viewer);
        return new DeliveryTripDtos.Outbound(LocalDate.now(BANGKOK), new DeliveryTripDtos.Counts(queue + delivered + cancelled, queue, delivered),
            pageNo, pageSize, total, found.stream().map(row -> {
                var i = row.item();
                // The buyer of an INVOICED round is the invoice's own name (the SQL has it); an earlier one is looked up.
                String name = DeliveryRequestDtos.INVOICED.equals(i.round().status()) ? row.buyer() : null;
                var round = withBuyer(i.round(), name != null ? name : deliveryRequests.buyerNameOfRound(i.round().roundId()), null);
                return new DeliveryTripDtos.OutboundItem(round, i.group(), i.day(), i.tripId(), i.tripDate(), i.tripSlot(),
                    i.tripVehicleType(), i.statusGroup(),
                    // Recorded or delivered but never given a status: the row is in ส่งแล้ว, so it does not say ยังไม่ระบุสถานะ.
                    "DELIVERED".equals(i.group()) && round.shipStatus() == null ? "ส่งมอบสินค้าเรียบร้อย" : i.statusLabel(), i.recordedSource(), i.recordedByName(), i.recordedOn(), i.hasRecord(), i.correctionReason(),
                    i.quotationNumber());
            }).toList());
    }

    /** The desk's filtered rows as the report's Excel workbook (same twelve columns), at most the report's cap. */
    public DeliveryRequestService.ReportFile exportOutbound(String view, String q, LocalDate from, LocalDate to, UserPrincipal actor) {
        requireOutboundReader(actor);
        String group = "QUEUE".equals(view) || "DELIVERED".equals(view) ? view : null;
        List<Long> ids = trips.deskIds(group, q, from, to, DeliveryRequestService.EXPORT_MAX_ROWS + 1, viewerOf(actor));
        return deliveryRequests.exportRounds(ids, actor);
    }

    /** The trips tab (spec 0023 p6): THIS_WEEK (default), NEXT_WEEK or ALL, optionally searched; bounded, newest first for ALL. */
    public DeliveryTripDtos.Schedule list(String range, String q, UserPrincipal actor) {
        requireOutboundReader(actor);
        LocalDate today = LocalDate.now(BANGKOK);
        LocalDate monday = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        String which = range == null || range.isBlank() ? "THIS_WEEK" : range;
        List<Trip> found = switch (which) {
            case "THIS_WEEK" -> trips.schedule(true, monday, monday.plusDays(6), q, DeliveryTripDtos.SCHEDULE_LIMIT + 1, viewerOf(actor));
            case "NEXT_WEEK" -> trips.schedule(false, monday.plusDays(7), monday.plusDays(13), q, DeliveryTripDtos.SCHEDULE_LIMIT + 1, viewerOf(actor));
            case "ALL" -> trips.schedule(false, null, null, q, DeliveryTripDtos.SCHEDULE_LIMIT + 1, viewerOf(actor));
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกช่วงเวลาของรอบการจัดส่ง");
        };
        boolean cut = found.size() > DeliveryTripDtos.SCHEDULE_LIMIT;
        return new DeliveryTripDtos.Schedule(today,
            (cut ? found.subList(0, DeliveryTripDtos.SCHEDULE_LIMIT) : found).stream().map(this::withBuyers).toList(), cut);
    }

    /** Whom the delivery form says will be told for a typed คนขับ (the manager's form shows it under the field). */
    public DeliveryTripDtos.DriverMatch driverMatch(String typed, UserPrincipal actor) {
        requirePlanner(actor);
        Long id = matchDriver(typed).orElse(null);
        return new DeliveryTripDtos.DriverMatch(id == null ? null : trips.driverCandidates().stream()
            .filter(c -> c.employeeId() == id).map(DeliveryTripRepository.DriverCandidate::displayName).findFirst().orElse(null));
    }

    @Transactional
    public Trip create(TripRequest request, UserPrincipal actor) {
        requirePlanner(actor);
        Fields f = fields(request, null);
        List<Long> ids = roundIds(request);
        if (ids.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกออเดอร์อย่างน้อย 1 รายการ");
        }
        long id = trips.insertTrip(f.date(), f.route(), f.slot(), f.vehicle(), f.note(), f.vehicleType(), f.driver(), actor.id());
        ids.forEach(rid -> add(id, rid));
        Trip trip = require(id);
        Long driver = driverOf(trip.driver(), actor);
        ids.forEach(rid -> deliveryRequests.recordTripEvent(rid, "TRIP_PLANNED", "จัดเข้ารอบรถ " + label(trip), actor));
        ids.forEach(rid -> tell(rid, trip, "กำหนดวันส่งสินค้าแล้ว", planText(trip), actor, driver));
        tellDriver(driver, trip, "มีงานส่งสินค้าให้คุณขับ", planText(trip), ids, actor, trip.id());
        return withBuyers(trip);
    }

    /** Fields and the full list of planned rounds; delayed rows are left as they are unless listed again. A trip may not be
     * emptied here: it is cancelled with ยกเลิกรอบรถนี้ (one that already delivered something closes instead). */
    @Transactional
    public Trip update(long id, TripRequest request, UserPrincipal actor) {
        requirePlanner(actor);
        Trip before = requireOpen(id);
        Fields f = fields(request, before.deliveryDate());
        List<Long> planned = planned(before);
        List<Long> ids = request.roundIds() == null ? planned : roundIds(request);
        if (ids.isEmpty() && !trips.hasDelivered(id)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "รอบรถต้องมีออเดอร์อย่างน้อย 1 รายการ ถ้าไม่ส่งรอบนี้แล้วให้กด ยกเลิกรอบรถนี้");
        }
        trips.updateTrip(id, f.date(), f.route(), f.slot(), f.vehicle(), f.note(), f.vehicleType(), f.driver());
        List<Long> added = ids.stream().filter(rid -> !planned.contains(rid)).toList();
        List<Long> removed = planned.stream().filter(rid -> !ids.contains(rid)).toList();
        List<Long> kept = ids.stream().filter(planned::contains).toList();
        added.forEach(rid -> add(id, rid));
        removed.forEach(rid -> trips.setState(id, rid, "REMOVED"));
        deliveryRequests.settleTrip(id);
        Trip after = require(id);
        String changed = changes(before, after);
        added.forEach(rid -> deliveryRequests.recordTripEvent(rid, "TRIP_PLANNED", "จัดเข้ารอบรถ " + label(after), actor));
        removed.forEach(rid -> deliveryRequests.recordTripEvent(rid, "TRIP_EDITED", "นำออกจากรอบรถ " + label(before), actor));
        if (changed != null) {
            kept.forEach(rid -> deliveryRequests.recordTripEvent(rid, "TRIP_EDITED", "แก้ไขรอบรถ " + label(before) + " · " + changed, actor));
        }
        // The driver hears once about the whole action; the sales owners of its stops hear about their own.
        Long was = matchDriver(before.driver()).orElse(null);
        Long now = matchDriver(after.driver()).orElse(null);
        Long driver = driverOf(after.driver(), actor);
        added.forEach(rid -> tell(rid, after, "กำหนดวันส่งสินค้าแล้ว", planText(after), actor, driver));
        removed.forEach(rid -> tell(rid, after, "รอจัดรอบรถใหม่", "นำออกจากรอบรถ " + label(before), actor, driver));
        if (changed != null) {
            // Spec 0023 p7: any change to a trip reaches the sales owner of every order still on it.
            tellTogether(kept, after, "แก้ไขรอบรถ", changed + " · " + planText(after), actor, driver);
        }
        if (was != null && !was.equals(now) && was != actor.id()) {
            tellDriver(was, before, "เปลี่ยนคนขับ รอบรถนี้ไม่ใช่งานของคุณแล้ว", "คนขับเปลี่ยนเป็น " + (after.driver() == null ? "ไม่ระบุ" : after.driver())
                + " · " + planText(before), planned, actor, id);
        }
        if (driver != null) {
            if (!driver.equals(was)) {
                // A new driver gets the whole trip.
                tellDriver(driver, after, "มีงานส่งสินค้าให้คุณขับ", planText(after), planned(after), actor, id);
            } else if (changed != null || !added.isEmpty() || !removed.isEmpty()) {
                String what = Stream.of(changed, added.isEmpty() ? null : "เพิ่ม " + added.size() + " ออเดอร์",
                    removed.isEmpty() ? null : "นำออก " + removed.size() + " ออเดอร์").filter(java.util.Objects::nonNull).collect(Collectors.joining(" · "));
                tellDriver(driver, after, "รอบรถที่คุณขับมีการแก้ไข", what + " · " + planText(after), planned(after), actor, id);
            }
        }
        return withBuyers(after);
    }

    /** เลื่อนส่ง, and its undo. Any warehouse person (spec 0023 p8): the stop leaves the trip and waits for a new one. */
    @Transactional
    public Trip delay(long id, long roundId, boolean delayed, UserPrincipal actor) {
        requireWarehouse(actor);
        Trip trip = requireOpen(id);
        RoundItem row = trip.rounds().stream().filter(r -> r.roundId() == roundId).findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบออเดอร์นี้ในรอบรถ"));
        Long driver = driverOf(trip.driver(), actor);
        if (delayed && "PLANNED".equals(row.state())) {
            trips.setState(id, roundId, "DELAYED");
            deliveryRequests.recordTripEvent(roundId, "TRIP_DELAYED", "เลื่อนส่งจากรอบรถ " + label(trip) + " รอจัดรอบรถใหม่", actor);
            tell(roundId, trip, "เลื่อนส่งสินค้า", "เลื่อนจากรอบรถ " + label(trip) + " รอจัดรอบรถใหม่", actor, driver);
            tellDriver(driver, trip, "เลื่อนส่งสินค้าในรอบรถที่คุณขับ", "เลื่อนส่ง รอจัดรอบรถใหม่ · " + planText(trip), List.of(roundId), actor, id);
        } else if (!delayed && "DELAYED".equals(row.state())) {
            add(id, roundId);
            deliveryRequests.recordTripEvent(roundId, "TRIP_PLANNED", "กลับเข้ารอบรถ " + label(trip), actor);
            tell(roundId, trip, "กำหนดวันส่งสินค้าแล้ว", planText(trip), actor, driver);
            tellDriver(driver, trip, "มีงานส่งสินค้าให้คุณขับ", "กลับเข้ารอบรถ · " + planText(trip), List.of(roundId), actor, id);
        }
        return withBuyers(require(id));
    }

    @Transactional
    public Trip cancel(long id, UserPrincipal actor) {
        requirePlanner(actor);
        Trip trip = requireOpen(id);
        if (trip.rounds().stream().anyMatch(r -> "DELIVERED".equals(r.state()))) {
            throw new ApiException(HttpStatus.CONFLICT, "รอบรถนี้มีออเดอร์ที่ส่งแล้ว จึงยกเลิกไม่ได้");
        }
        List<Long> planned = planned(trip);
        planned.forEach(rid -> trips.setState(id, rid, "REMOVED"));
        trips.setStatus(id, "CANCELLED");
        Long driver = driverOf(trip.driver(), actor);
        planned.forEach(rid -> deliveryRequests.recordTripEvent(rid, "TRIP_CANCELLED", "ยกเลิกรอบรถ " + label(trip) + " รอจัดรอบรถใหม่", actor));
        planned.forEach(rid -> tell(rid, trip, "ยกเลิกรอบรถ", "ยกเลิกรอบรถ " + label(trip) + " รอจัดรอบรถใหม่", actor, driver));
        tellDriver(driver, trip, "ยกเลิกรอบรถที่คุณขับ", "ยกเลิกรอบรถ " + label(trip) + " · " + planText(trip), planned, actor, null);
        return withBuyers(require(id));
    }

    /**
     * บันทึกข้อมูลการจัดส่ง (spec 0023 p4-6): the manager chose ตามรอบรถ for one INVOICED round and filled the delivery form.
     * The round's status becomes BY_ROUND and the form's contact, phone, place and map link are saved on it, then it joins the
     * open trip of the same date, slot and vehicle type (whose driver is unset or the same; the one already carrying the typed
     * driver first), else a new trip. A round planned on another open trip moves; a trip left without a planned stop closes. A
     * delayed row of the same round on an older trip is retired and its เอกสารอื่น ๆ carried over. Every trip involved is
     * locked first, lowest id first and before the deal (the order {@link #deliver} uses), then re-read to see it is still
     * open and still the match. Sales (owner, keyer, requester) and the driver, when the typed name is exactly one employee
     * ({@link #matchDriver}), hear about it in the portal; an unmatched driver is outsourced and nobody else is told.
     */
    @Transactional
    public Trip schedule(DeliveryTripDtos.ScheduleRequest request, UserPrincipal actor) {
        requirePlanner(actor);
        if (request == null || request.roundId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกคำขอส่งของ");
        }
        if (request.deliveryDate() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุวันที่จัดส่ง");
        }
        if (request.deliveryDate().isBefore(LocalDate.now(BANGKOK))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่ส่งต้องไม่เป็นวันในอดีต");
        }
        String slot = text(request.timeSlot(), 20, "ช่วงเวลา");
        if (slot == null || !DeliveryTripDtos.SLOTS.contains(slot)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกช่วงเวลา เช้า หรือ บ่าย");
        }
        String vehicleType = vehicleType(request.vehicleType());
        if (vehicleType == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกประเภทรถ");
        }
        String driver = text(request.driver(), 120, "คนขับ");
        long roundId = request.roundId();

        Long current;
        Long target;
        List<Long> delayedOn;
        for (int attempt = 0; ; attempt++) {
            current = trips.openTripOf(roundId).orElse(null);
            target = trips.matchingOpenTrip(request.deliveryDate(), slot, vehicleType, driver).orElse(null);
            delayedOn = trips.delayedTripsOf(roundId);
            Stream.concat(Stream.of(current, target), delayedOn.stream()).filter(java.util.Objects::nonNull).distinct().sorted()
                .forEach(trips::lockTrip);
            // Waiting for a lock can outlast a change: look again, and go round again if the picture moved.
            if (java.util.Objects.equals(current, trips.openTripOf(roundId).orElse(null))
                && java.util.Objects.equals(target, trips.matchingOpenTrip(request.deliveryDate(), slot, vehicleType, driver).orElse(null))
                && delayedOn.equals(trips.delayedTripsOf(roundId))) {
                break;
            }
            if (attempt >= 3) {
                throw new ApiException(HttpStatus.CONFLICT, "รอบรถมีการเปลี่ยนแปลง กรุณาลองบันทึกอีกครั้ง");
            }
        }
        deliveryRequests.markByRound(roundId, actor);
        deliveryRequests.correctDelivery(roundId, request.contactName(), request.contactPhone(), request.deliveryAddress(),
            request.deliveryMapUrl(), actor);

        String docs = null;
        Trip left = null; // the trip it moved off, for the driver there
        if (current != null && !current.equals(target)) {
            left = require(current);
            docs = trips.otherDocsOf(current, roundId);
            trips.setState(current, roundId, "REMOVED");
            deliveryRequests.recordTripEvent(roundId, "TRIP_EDITED", "ย้ายออกจากรอบรถ " + label(left), actor);
            deliveryRequests.settleTrip(current);
        }
        for (Long old : delayedOn) {
            if (!old.equals(target)) {
                docs = docs != null ? docs : trips.otherDocsOf(old, roundId);
                trips.setState(old, roundId, "REMOVED");
                deliveryRequests.settleTrip(old);
            }
        }
        long id;
        Trip before = null;
        if (target == null) {
            id = trips.insertTrip(request.deliveryDate(), null, slot, null, null, vehicleType, driver, actor.id());
        } else {
            id = target;
            before = require(id);
        }
        boolean filled = before != null && driver != null && before.driver() == null;
        if (filled) {
            trips.setDriver(id, driver);
        }
        boolean already = current != null && current.equals(target);
        if (!already) {
            add(id, roundId);
        }
        trips.carryOtherDocs(id, roundId, docs);
        Trip trip = require(id);
        Long driverId = driverOf(trip.driver(), actor);
        if (!already) {
            deliveryRequests.recordTripEvent(roundId, "TRIP_PLANNED", "จัดเข้ารอบรถ " + label(trip), actor);
            tell(roundId, trip, "กำหนดวันส่งสินค้าแล้ว", planText(trip) + placeOf(roundId), actor, driverId);
        }
        if (filled) {
            // Everyone already on the trip learns who drives it, as an edit would tell them.
            List<Long> others = planned(trip).stream().filter(rid -> rid != roundId).toList();
            Trip wasTrip = before;
            String changed = changes(wasTrip, trip);
            others.forEach(rid -> deliveryRequests.recordTripEvent(rid, "TRIP_EDITED", "แก้ไขรอบรถ " + label(wasTrip) + " · " + changed, actor));
            tellTogether(others, trip, "แก้ไขรอบรถ", changed + " · " + planText(trip), actor, driverId);
        }
        if (left != null) {
            Long leftDriver = driverOf(left.driver(), actor);
            if (leftDriver != null && !leftDriver.equals(driverId)) {
                tellDriver(leftDriver, left, "นำออกจากรอบรถที่คุณขับ", "ย้ายไปรอบรถอื่น · " + planText(left), List.of(roundId), actor, null);
            }
        }
        if (driverId != null && (filled || !already)) {
            tellDriver(driverId, trip, "มีงานส่งสินค้าให้คุณขับ", planText(trip), filled ? planned(trip) : List.of(roundId), actor, id);
        }
        return withBuyers(trip);
    }

    /** เอกสารอื่น ๆ for one job on one trip (spec 0023 p6). Any warehouse person; blank clears. A cancelled trip is history. */
    @Transactional
    public Trip setOtherDocs(long tripId, long ticketId, DeliveryTripDtos.OtherDocsRequest request, UserPrincipal actor) {
        requireWarehouse(actor);
        trips.lockTrip(tripId);
        Trip trip = require(tripId);
        if ("CANCELLED".equals(trip.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "รอบรถนี้ยกเลิกแล้ว");
        }
        String docs = text(request == null ? null : request.otherDocs(), 500, "เอกสารอื่น ๆ");
        if (trips.setOtherDocs(tripId, ticketId, docs) == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้ในรอบรถ");
        }
        return withBuyers(require(tripId));
    }

    /** A round left its open trips for a pickup or a cancel (set from ส่งของออก or the job): its driver is told and a trip left
     * without a planned stop closes. The caller is inside the round's transaction. */
    @Override
    public void stopLeft(long roundId, List<Long> tripIds, String why, UserPrincipal actor) {
        for (Long tripId : tripIds) {
            trips.lockTrip(tripId);
            Trip trip = require(tripId);
            if (OPEN.equals(trip.status())) {
                deliveryRequests.recordTripEvent(roundId, "TRIP_EDITED", "นำออกจากรอบรถ " + label(trip) + " · " + why, actor);
                tellDriver(driverOf(trip.driver(), actor), trip, "นำออกจากรอบรถที่คุณขับ", why + " · " + planText(trip), List.of(roundId), actor, null);
                deliveryRequests.settleTrip(tripId);
            }
        }
    }

    /** ส่งของแล้ว. Deliberately NOT one transaction: each round commits or fails on its own, under the trip's lock and a
     * fresh read, so a concurrent delay, removal or cancel is never overwritten. Safe to press again. */
    public DeliverResponse deliver(long id, UserPrincipal actor) {
        requirePlanner(actor);
        Trip trip = tx.execute(s -> requireOpen(id));
        List<DeliverResult> results = new ArrayList<>();
        for (Long roundId : planned(trip)) {
            try {
                DeliverResult result = tx.execute(s -> deliverOne(id, roundId, actor));
                if (result != null) {
                    results.add(result);
                }
            } catch (ApiException refused) {
                results.add(new DeliverResult(roundId, false, refused.getMessage()));
            }
        }
        tx.executeWithoutResult(s -> {
            trips.lockTrip(id);
            deliveryRequests.settleTrip(id);
        });
        return new DeliverResponse(withBuyers(require(id)), results);
    }

    /** Null when the round is no longer planned on this open trip (someone else changed it since the press). */
    private DeliverResult deliverOne(long tripId, long roundId, UserPrincipal actor) {
        trips.lockTrip(tripId);
        Trip trip = require(tripId);
        RoundItem r = trip.rounds().stream().filter(x -> x.roundId() == roundId).findFirst().orElse(null);
        if (!OPEN.equals(trip.status()) || r == null || !"PLANNED".equals(r.state())) {
            return null;
        }
        if (!DeliveryRequestDtos.INVOICED.equals(r.status())) {
            return new DeliverResult(roundId, false, "ใบกำกับภาษีของคำขอนี้ถูกยกเลิก");
        }
        if (r.remaining().signum() > 0) {
            LocalDate today = LocalDate.now(BANGKOK);
            LocalDate deliveredOn = trip.deliveryDate().isBefore(today) ? trip.deliveryDate() : today;
            deliveryRequests.recordDelivery(roundId,
                new RoundDeliveryRequest(null, true, deliveredOn, null, null, null), actor);
        }
        deliveryRequests.markDeliveredByTrip(roundId, actor);
        trips.setState(tripId, roundId, "DELIVERED");
        return new DeliverResult(roundId, true, null);
    }

    // ponytail: one buyer lookup per listed round; batch it if the open-round list ever grows past a few dozen.
    private RoundItem withBuyer(RoundItem r) {
        return withBuyer(r, deliveryRequests.buyerNameOfRound(r.roundId()), deliveryRequests.laterQty(r.ticketId()));
    }

    private static RoundItem withBuyer(RoundItem r, String buyer, java.math.BigDecimal laterQty) {
        return new RoundItem(r.roundId(), r.ticketId(), r.roundNo(), r.status(), r.displayCode(),
            buyer, r.projectName(), r.ownerName(), r.note(), r.sentAt(),
            r.forwardedAt(), r.remaining(), r.delayed(), r.state(), r.requestedDate(), r.customerPickup(), laterQty,
            r.deliveryAddress(), r.deliveryMapUrl(), r.deliveryContacts(), r.invoiceNumber(), r.plannedShipDate(),
            r.shipStatus(), r.shipRemark(), r.otherDocs(), r.canOpen(), r.invoiceFileUnconfirmed(), r.awaitingCheck());
    }

    private Trip withBuyers(Trip t) {
        return new Trip(t.id(), t.deliveryDate(), t.route(), t.timeSlot(), t.vehicle(), t.note(), t.status(),
            t.vehicleType(), t.driver(), t.rounds().stream().map(this::withBuyer).toList());
    }

    private void add(long tripId, long roundId) {
        if (trips.isPickup(roundId)) {
            throw new ApiException(HttpStatus.CONFLICT, "ออเดอร์นี้ลูกค้ามารับเอง ไม่ต้องจัดรอบรถ");
        }
        if (!trips.plannable(roundId)) {
            throw new ApiException(HttpStatus.CONFLICT, "มีออเดอร์ที่ยังจัดรอบรถไม่ได้ กรุณาโหลดหน้าใหม่");
        }
        if (trips.plannedElsewhere(tripId, roundId)) {
            throw new ApiException(HttpStatus.CONFLICT, "มีออเดอร์ที่อยู่ในรอบรถอื่นแล้ว กรุณาโหลดหน้าใหม่");
        }
        if (require(tripId).deliveryDate().isBefore(LocalDate.now(BANGKOK))) {
            throw new ApiException(HttpStatus.CONFLICT, "รอบรถนี้เลยวันส่งแล้ว กรุณาแก้วันที่ส่งก่อนเพิ่มออเดอร์");
        }
        try {
            trips.plan(tripId, roundId);
        } catch (DuplicateKeyException raced) {
            throw new ApiException(HttpStatus.CONFLICT, "มีออเดอร์ที่อยู่ในรอบรถอื่นแล้ว กรุณาโหลดหน้าใหม่");
        }
    }

    private void tell(long roundId, Trip trip, String title, String detail, UserPrincipal actor, Long skip) {
        tellTogether(List.of(roundId), trip, title, detail, actor, skip);
    }

    /** One notice per person, naming each of their orders among {@code roundIds}; it opens the first of them. Never the actor,
     * and never {@code skip} (the trip's driver, who gets their own notice for the same action). */
    private void tellTogether(List<Long> roundIds, Trip trip, String title, String detail, UserPrincipal actor, Long skip) {
        Map<Long, List<Long>> roundsOf = new LinkedHashMap<>();
        Map<Long, String> names = new HashMap<>();
        for (Long roundId : roundIds) {
            var to = trips.recipients(roundId);
            names.put(roundId, to.displayCode() + " · " + deliveryRequests.buyerNameOfRound(roundId));
            Set<Long> people = new LinkedHashSet<>();
            for (Long id : new Long[] {to.ownerId(), to.keyerId(), to.requesterId()}) {
                if (id != null && id != actor.id() && !id.equals(skip)) {
                    people.add(id);
                }
            }
            people.forEach(id -> roundsOf.computeIfAbsent(id, k -> new ArrayList<>()).add(roundId));
        }
        roundsOf.forEach((person, theirs) -> {
            long first = theirs.get(0);
            long ticketId = trip.rounds().stream().filter(r -> r.roundId() == first).map(RoundItem::ticketId).findFirst()
                .orElseGet(() -> trips.ticketIdOf(first));
            String orders = theirs.stream().map(names::get).collect(Collectors.joining(", "));
            notifications.notifyEmployeeAtLinkTitled(person, "DELIVERY_TRIP", title, orders + " · " + detail,
                "/tickets/" + ticketId + "?tab=ship");
        });
    }

    /** The employee a trip's typed driver is, or null (outsourced, or the actor themselves). */
    private Long driverOf(String typed, UserPrincipal actor) {
        Long id = matchDriver(typed).orElse(null);
        return id == null || id == actor.id() ? null : id;
    }

    /** A notice to the trip's driver: one per action, naming every stop of it with its place and contact (so it is complete
     * even where the driver may not open the trip). {@code tripLinkId}: the trip to open when the driver may read the trips
     * tab, null for the tab alone (a cancelled trip is no longer listed). Nobody is told when {@code driver} is null. */
    private void tellDriver(Long driver, Trip trip, String title, String detail, List<Long> roundIds, UserPrincipal actor, Long tripLinkId) {
        if (driver == null || driver == actor.id() || roundIds.isEmpty()) {
            return;
        }
        String stops = roundIds.stream().map(rid -> trips.recipients(rid).displayCode() + " · " + deliveryRequests.buyerNameOfRound(rid)
            + placeOf(rid)).collect(Collectors.joining(" | "));
        // Bell and mail (owner ruling), the mail only to the driver's own address: never a shared box or their manager. The notifications page shows the message alone, so the title leads it on its own
        // line (the mail repeats it as its subject).
        notifications.notifyEmployeeAtLinkTitledOwnMail(driver, "DELIVERY_TRIP", title, title + "\n" + stops + " · " + detail, driverLink(driver, tripLinkId));
    }

    /** Where the driver can open the trips tab: the warehouse at /fulfilment, the sales team at /my-orders; nobody else is
     * known to be allowed in, so they get none (the notice itself says it all). */
    private String driverLink(long driver, Long tripId) {
        var record = employees.findByEmployeeId(driver).orElse(null);
        String role = record == null ? null : DivisionAccessPolicy.roleFor(record);
        String page = WarehouseStaff.ROLE.equals(role) ? "/fulfilment" : "sales".equals(role) ? "/my-orders" : null;
        return page == null ? null : page + "?leg=trips" + (tripId == null ? "" : "&trip=" + tripId);
    }

    /**
     * The employee a typed คนขับ means (an owner ruling: usually a Sales Support person; a name nobody holds is outsourced).
     * Whitespace and case are ignored and a leading "คุณ" dropped. A full name, Thai or English, matches any active employee;
     * failing that, a nickname or first name matches only a Sales Support employee. Exactly one match wins (two employees with
     * one full name: the one Sales Support person among them); anything else is nobody, so a customer's address is never sent
     * to a namesake who only shares a nickname.
     */
    java.util.Optional<Long> matchDriver(String typed) {
        String want = personName(typed);
        if (want.isEmpty()) {
            return java.util.Optional.empty();
        }
        List<DeliveryTripRepository.DriverCandidate> all = trips.driverCandidates();
        List<DeliveryTripRepository.DriverCandidate> full = all.stream()
            .filter(c -> want.equals(personName(c.thaiName())) || want.equals(personName(c.englishName()))).toList();
        if (full.size() == 1) {
            return java.util.Optional.of(full.get(0).employeeId());
        }
        if (full.size() > 1) {
            List<DeliveryTripRepository.DriverCandidate> support = full.stream().filter(DeliveryTripRepository.DriverCandidate::salesSupport).toList();
            return support.size() == 1 ? java.util.Optional.of(support.get(0).employeeId()) : java.util.Optional.empty();
        }
        List<DeliveryTripRepository.DriverCandidate> short_ = all.stream().filter(DeliveryTripRepository.DriverCandidate::salesSupport)
            .filter(c -> Stream.of(c.nickname(), c.thaiFirst(), c.englishFirst()).anyMatch(n -> want.equals(personName(n)))).toList();
        return short_.size() == 1 ? java.util.Optional.of(short_.get(0).employeeId()) : java.util.Optional.empty();
    }

    private static String personName(String raw) {
        if (raw == null) {
            return "";
        }
        String s = raw.strip().replaceAll("\\s+", " ").toLowerCase(java.util.Locale.ROOT);
        return s.startsWith("คุณ") ? s.substring(3).strip() : s;
    }

    private String placeOf(long roundId) {
        String place = deliveryRequests.placeAndContact(roundId);
        return place == null || place.isEmpty() ? "" : " · " + place;
    }

    /** What sales reads first: date, slot, vehicle, driver, then the older free fields. */
    private static String planText(Trip t) {
        return "จะส่ง " + String.join(" · ", java.util.stream.Stream.of(ThaiText.date(t.deliveryDate()), t.timeSlot(),
            t.vehicleType(), t.driver() == null ? null : "คนขับ " + t.driver(), t.route(), t.vehicle(), t.note())
            .filter(v -> v != null && !v.isBlank()).toList());
    }

    /** A trip as one short name in history: its date, slot and vehicle type (or route for the older trips). */
    private static String label(Trip t) {
        return String.join(" ", java.util.stream.Stream.of(ThaiText.date(t.deliveryDate()), t.timeSlot(),
            t.vehicleType() != null ? t.vehicleType() : t.route()).filter(v -> v != null && !v.isBlank()).toList());
    }

    /** "วันที่ A → B · รถ C → D", or null when nothing a driver or sales would notice changed. */
    private static String changes(Trip a, Trip b) {
        List<String> out = new ArrayList<>();
        diff(out, "วันที่", ThaiText.date(a.deliveryDate()), ThaiText.date(b.deliveryDate()));
        diff(out, "ช่วงเวลา", a.timeSlot(), b.timeSlot());
        diff(out, "ประเภทรถ", a.vehicleType(), b.vehicleType());
        diff(out, "คนขับ", a.driver(), b.driver());
        diff(out, "สายส่ง", a.route(), b.route());
        diff(out, "รถและคนขับ", a.vehicle(), b.vehicle());
        diff(out, "หมายเหตุ", a.note(), b.note());
        return out.isEmpty() ? null : String.join(" · ", out);
    }

    private static void diff(List<String> out, String what, String before, String after) {
        if (!java.util.Objects.equals(before, after)) {
            out.add(what + " " + (before == null ? "ไม่ระบุ" : before) + " → " + (after == null ? "ไม่ระบุ" : after));
        }
    }

    private record Fields(LocalDate date, String route, String slot, String vehicle, String note, String vehicleType,
                          String driver) {}

    private static Fields fields(TripRequest r, LocalDate current) {
        if (r == null || r.deliveryDate() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุวันที่ส่ง");
        }
        if (!r.deliveryDate().equals(current) && r.deliveryDate().isBefore(LocalDate.now(BANGKOK))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่ส่งต้องไม่เป็นวันในอดีต");
        }
        // สายส่ง is optional since spec 0023 (the delivery form has none); ประเภทรถ is one of seven when given.
        return new Fields(r.deliveryDate(), text(r.route(), 120, "สายส่ง"), text(r.timeSlot(), 120, "ช่วงเวลา"),
            text(r.vehicle(), 120, "รถและคนขับ"), text(r.note(), 500, "หมายเหตุ"), vehicleType(r.vehicleType()),
            text(r.driver(), 120, "คนขับ"));
    }

    private static String vehicleType(String raw) {
        String v = raw == null || raw.isBlank() ? null : raw.strip();
        if (v != null && !DeliveryTripDtos.VEHICLE_TYPES.contains(v)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เลือกประเภทรถจากรายการ");
        }
        return v;
    }

    private static String text(String value, int max, String label) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.length() > max) {
            throw new ApiException(HttpStatus.BAD_REQUEST, label + "ยาวเกิน " + max + " ตัวอักษร");
        }
        return trimmed;
    }

    private static List<Long> roundIds(TripRequest r) {
        return r.roundIds() == null ? List.of() : r.roundIds().stream().filter(java.util.Objects::nonNull).distinct().toList();
    }

    private static List<Long> planned(Trip t) {
        return t.rounds().stream().filter(r -> "PLANNED".equals(r.state())).map(RoundItem::roundId).toList();
    }

    private Trip require(long id) {
        return trips.findTrip(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรอบรถนี้"));
    }

    private Trip requireOpen(long id) {
        trips.lockTrip(id);
        Trip t = require(id);
        if (!OPEN.equals(t.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "รอบรถนี้ปิดแล้ว");
        }
        return t;
    }

    private static void requireWarehouse(UserPrincipal actor) {
        if (!WarehouseStaff.is(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private void requirePlanner(UserPrincipal actor) {
        if (!WarehouseStaff.isPlanner(actor, employees)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }
}
