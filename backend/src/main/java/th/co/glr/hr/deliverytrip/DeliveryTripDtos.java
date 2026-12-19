package th.co.glr.hr.deliverytrip;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

/** Warehouse delivery trips (V248). No prices anywhere: the warehouse never reads money. */
public final class DeliveryTripDtos {
    private DeliveryTripDtos() {}

    /** One delivery round as the warehouse sees it in a list. {@code state} is the trip row's state, null outside a trip.
     * {@code remaining}: pieces still to deliver. {@code customerName}: the round's tax invoice name. The delivery
     * fields are the round's own (feedback #119). {@code invoiceNumber}: the issued tax invoice's IV number, null until
     * it is issued (feedback #120). {@code shipStatus}/{@code shipRemark}: the round's delivery status and its remark, the
     * same values the report and the round page show (spec 0023 p11). {@code otherDocs}: เอกสารอื่น ๆ of the job on this
     * trip, null outside a trip. {@code canOpen}: the viewer may open the request's own page (the page answers a plain
     * rep who neither owns nor keyed the job with a 403, so the list shows such a name as plain text).
     * {@code invoiceFileUnconfirmed}: a FORWARDED round whose tax invoice file is saved since its latest forward but
     * the invoice is not confirmed yet (request #135). */
    public record RoundItem(long roundId, long ticketId, int roundNo, String status, String displayCode, String customerName,
                            String projectName, String ownerName, String note, Instant sentAt, Instant forwardedAt,
                            java.math.BigDecimal remaining, boolean delayed, String state, LocalDate requestedDate,
                            boolean customerPickup, java.math.BigDecimal laterQty,
                            String deliveryAddress, String deliveryMapUrl,
                            List<th.co.glr.hr.deliveryrequest.DeliveryRequestDtos.DeliveryContact> deliveryContacts,
                            String invoiceNumber, java.time.LocalDate plannedShipDate, String shipStatus, String shipRemark,
                            String otherDocs, boolean canOpen, boolean invoiceFileUnconfirmed,
                            // spec 0028: marked invoiced outside, the warehouse check still to do (it lists with the checks, never as plannable)
                            boolean awaitingCheck) {}

    /** {@code vehicleType} and {@code driver} (V282, spec 0023) are null on the trips made before them; {@code route} may be
     * null on the trips made from the delivery form. */
    public record Trip(long id, LocalDate deliveryDate, String route, String timeSlot, String vehicle, String note,
                       String status, String vehicleType, String driver, List<RoundItem> rounds) {}

    /** ช่วงเวลา on the delivery form. */
    public static final List<String> SLOTS = List.of("เช้า", "บ่าย");

    /** ประเภทรถ (V282 chk_delivery_trip_vehicle_type), in the order the warehouse picks from. */
    public static final List<String> VEHICLE_TYPES = List.of("รถมอไซค์", "รถกระบะ (บริษัท)", "รถกระบะ (รถจ้าง)",
        "รถ 6 ล้อ (ธรรมดา)", "รถ 6 ล้อเฮี๊ยบ", "รถ 10 ล้อ (ธรรมดา)", "รถ 10 ล้อเฮี๊ยบ");

    /** {@code waiting}: invoiced, goods left to deliver, on no open trip, to be delivered. {@code pickups}: the same for
     * rounds the customer collects (ลูกค้ามารับเอง), which never take a trip. {@code trips}: every open trip plus this week's. */
    public record Home(LocalDate today, List<RoundItem> toCheck, List<RoundItem> toInvoice, List<RoundItem> waiting,
                       List<RoundItem> pickups, List<Trip> trips, List<String> routes) {}

    public record TripRequest(LocalDate deliveryDate, String route, String timeSlot, String vehicle, String note,
                              List<Long> roundIds, String vehicleType, String driver) {}

    /** บันทึกข้อมูลการจัดส่ง (spec 0023): one round onto the open trip of the same date, slot and vehicle type. The last four
     * are the form's fillable fields (p5): whom to call, their phone, the place and its map link; null keeps what the round
     * has, blank clears it. */
    public record ScheduleRequest(Long roundId, LocalDate deliveryDate, String timeSlot, String vehicleType, String driver,
                                  String contactName, String contactPhone, String deliveryAddress, String deliveryMapUrl) {
        public ScheduleRequest(Long roundId, LocalDate deliveryDate, String timeSlot, String vehicleType, String driver) {
            this(roundId, deliveryDate, timeSlot, vehicleType, driver, null, null, null, null);
        }
    }

    /** The trips tab: {@code range} THIS_WEEK (every open trip and this week's finished ones), NEXT_WEEK or ALL (every
     * finished or open trip, newest first), cut at {@link #SCHEDULE_LIMIT} trips ({@code truncated} says so). */
    public record Schedule(LocalDate today, List<Trip> trips, boolean truncated) {}

    public static final int SCHEDULE_LIMIT = 300;

    /** One row of ส่งของออก (request #141): the round plus its group (QUEUE, DELIVERED or CANCELLED), the date its row counts under, and, for a
     * queued request on an open trip, that trip. {@code statusGroup}/{@code statusLabel}: the round's status and which side it is on
     * (hers included). {@code recordedSource} (DELIVERED rows only): RECORDED (the manager's own record, with {@code recordedByName}
     * and {@code recordedOn}), IMPORTED (an imported invoice row with no item lines) or STATUS (set by a status alone).
     * {@code correctionReason}: why the documents need correcting, on a request whose status is แก้ไขเอกสาร (else null).
     * {@code quotationNumber}: the number of the quotation the request was made from (request #142). */
    public record OutboundItem(RoundItem round, String group, LocalDate day, Long tripId, LocalDate tripDate, String tripSlot,
                               String tripVehicleType, String statusGroup, String statusLabel, String recordedSource,
                               String recordedByName, LocalDate recordedOn, boolean hasRecord, String correctionReason,
                               String quotationNumber) {}

    /** The chip and card counts under the same search and dates, whatever view is shown. */
    public record Counts(int all, int queue, int delivered) {}

    /** ส่งของออก as one list, a page at a time: {@code total} rows in the chosen view, {@code counts} over the whole filtered set. */
    public record Outbound(LocalDate today, Counts counts, int page, int size, int total, List<OutboundItem> items) {}

    public static final int OUTBOUND_MAX_SIZE = 100;

    /** Who the typed คนขับ counts as: {@code name} is the employee who will be told, null for an outsourced driver. */
    public record DriverMatch(String name) {}

    /** เอกสารอื่น ๆ of one job on one trip; blank clears. */
    public record OtherDocsRequest(String otherDocs) {}

    public record DelayRequest(Boolean delayed) {}

    public record DeliverResult(long roundId, boolean delivered, String reason) {}

    public record DeliverResponse(Trip trip, List<DeliverResult> results) {}
}
