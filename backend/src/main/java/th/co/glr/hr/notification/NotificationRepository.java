package th.co.glr.hr.notification;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class NotificationRepository {
    private final NamedParameterJdbcTemplate jdbc;
    /** Sales-pipeline notifications are emailed as well as shown in-app, and these four notify* methods are the
     * only route every one of them takes — see SalesNotificationMailer for why the dispatch hangs off the
     * repository rather than the nine sales services. */
    private final SalesNotificationMailer salesMailer;

    public NotificationRepository(NamedParameterJdbcTemplate jdbc, SalesNotificationMailer salesMailer) {
        this.jdbc = jdbc;
        this.salesMailer = salesMailer;
    }

    public List<NotificationDto> findByEmployeeId(long employeeId) {
        return jdbc.query("""
            SELECT n.notification_id, n.employee_id,
                   n.type, n.title, n.message, n.link, n.is_read, n.created_at
              FROM hr.notification n
             WHERE n.employee_id = :employeeId
             ORDER BY n.created_at DESC
             LIMIT 50
            """,
            Map.of("employeeId", employeeId),
            (rs, rowNum) -> mapHrNotification(rs));
    }

    public Optional<NotificationDto> findById(long id) {
        try {
            NotificationDto notification = jdbc.queryForObject("""
                SELECT n.notification_id, n.employee_id,
                       n.type, n.title, n.message, n.link, n.is_read, n.created_at
                  FROM hr.notification n
                 WHERE n.notification_id = :id
                """,
                Map.of("id", id),
                (rs, rowNum) -> mapHrNotification(rs));
            return Optional.ofNullable(notification);
        } catch (EmptyResultDataAccessException exception) {
            return Optional.empty();
        }
    }

    public long insert(long employeeId, String type, String title, String message, String link) {
        Number id = jdbc.queryForObject("""
            INSERT INTO hr.notification (employee_id, type, title, message, link)
            VALUES (:employeeId, :type, :title, :message, :link)
            RETURNING notification_id
            """,
            new MapSqlParameterSource()
                .addValue("employeeId", employeeId)
                .addValue("type", type)
                .addValue("title", title)
                .addValue("message", message)
                .addValue("link", link),
            Number.class);
        return id.longValue();
    }

    public int markRead(long notificationId, long employeeId) {
        return jdbc.update("""
            UPDATE hr.notification SET is_read = TRUE
             WHERE notification_id = :id AND employee_id = :employeeId
            """, Map.of("id", notificationId, "employeeId", employeeId));
    }

    /**
     * Resolves both the email address and display name in one query, so a rich notification email
     * (greeting by name, portal link) doesn't need a second round-trip. Returns the recipient
     * whenever the employee row exists - {@code email} may be {@code null} when the employee has no
     * address on file (an empty-string address is normalised to {@code null} by
     * {@code NULLIF(BTRIM(...), '')} below, same as a true SQL NULL). Returns empty only when there
     * is no employee with that id.
     *
     * <p>The address is deliberately NOT the gate here: {@code app.mail.override-to} must be able to
     * rescue an addressless employee by redirecting the notification to a test inbox, and only
     * {@link NotificationEmailService} - the sole owner of that config - knows whether an override
     * is configured. Gating on the address here would make the override unreachable for exactly the
     * employees it exists to rescue, so that decision lives entirely in {@link
     * NotificationEmailService#send}; this method's job is only to say whether the employee exists.
     * {@code name} on its own may still be {@code null} (no first name on file); callers already
     * fall back to a generic greeting for that.
     *
     * <p><b>{@code name} is first name only.</b> {@link EmailRecipient#name()} flows through {@code
     * NotificationService#notify}/{@code #sendEmailAfterCommit} into {@code
     * NotificationEmailService#send(..., recipientName, ...)}, where {@code recipientName} is used
     * ONLY to build the {@code textBody}/{@code htmlBody} greeting line ("เรียน คุณ&lt;name&gt;,");
     * nothing else reads it. A Thai greeting addresses someone by first name after "คุณ" (a title,
     * not "Mr./Ms." -- "คุณสมชาย", not "คุณสมชาย ใจดี"), so the full name reads as stiff/translated.
     */
    public Optional<EmailRecipient> findEmployeeRecipient(long employeeId) {
        try {
            EmailRecipient recipient = jdbc.queryForObject("""
                SELECT NULLIF(BTRIM(email), '') AS email,
                       NULLIF(BTRIM(first_name_th), '') AS name
                  FROM hr.employee
                 WHERE employee_id = :employeeId
                """, Map.of("employeeId", employeeId),
                (rs, rowNum) -> new EmailRecipient(rs.getString("email"), rs.getString("name")));
            return Optional.ofNullable(recipient);
        } catch (EmptyResultDataAccessException exception) {
            return Optional.empty();
        }
    }

    // Ticket-event types are short machine codes (e.g. "PRICE_PROPOSED"); hr.notification.title is NOT NULL and
    // human-facing, so map each to a short Thai label. Unmapped types (new ticket event kinds added later) fall
    // back to a generic title rather than failing the insert.
    private static final Map<String, String> TICKET_EVENT_TITLES = Map.ofEntries(
        Map.entry("SUBMITTED", "มีคำขอราคาใหม่"),
        Map.entry("PRICE_PROPOSED", "รอการอนุมัติราคา"),
        Map.entry("APPROVED", "ราคาได้รับการอนุมัติ"),
        Map.entry("REJECTED", "ราคาถูกตีกลับ"),
        Map.entry("REVISION_REQUESTED", "ขอแก้ไขเอกสาร"),
        Map.entry("EDITED", "แก้ไขเอกสารที่ออกเลขแล้ว"),
        Map.entry("DEPOSIT_NOTICE_CANCELLED", "ยกเลิกใบแจ้งมัดจำแล้ว — ไม่ต้องติดตามเงิน"),
        // PricingRequestService.submit()/pickup() — added distinct from the legacy "SUBMITTED" entry above (which
        // collides with TicketEventKind.SUBMITTED) so a pricing-request notification is no longer indistinguishable
        // from a ticket-submitted one.
        Map.entry("PRICING_REQUEST_SUBMITTED", "มีคำขอราคาใหม่"),
        Map.entry("PRICING_REQUEST_REVISED", "คำขอราคามีรอบแก้ไขใหม่"),
        Map.entry("PICKED_UP", "คำขอราคาถูกรับเรื่องแล้ว"),
        Map.entry("FACTORY_EMAIL_READY", "ร่างอีเมลโรงงานพร้อมตรวจ"),
        Map.entry("FACTORY_EMAIL_SENT", "ส่งคำขอโรงงานแล้ว"),
        // "ติดต่อโรงงานแล้ว" replaces the send step.
        Map.entry("FACTORY_CONTACTED", "ติดต่อโรงงานแล้ว"),
        Map.entry("LEAD_TIME_CHANGE_REQUESTED", "ขอเปลี่ยนระยะเวลานำเข้า รอฝ่ายขายอนุมัติ"),
        Map.entry("LEAD_TIME_CHANGE_APPROVED", "อนุมัติการเปลี่ยนระยะเวลานำเข้าแล้ว"),
        Map.entry("LEAD_TIME_CHANGE_REJECTED", "ไม่อนุมัติการเปลี่ยนระยะเวลานำเข้า"),
        Map.entry("LEAD_TIME_CHANGE_WITHDRAWN", "ถอนคำขอเปลี่ยนระยะเวลานำเข้าแล้ว"),
        Map.entry("FACTORY_RESPONSE_RECEIVED", "ได้รับราคาโรงงานแล้ว"),
        Map.entry("FACTORY_NEGOTIATION_STARTED", "เริ่มเจรจากับโรงงาน"),
        Map.entry("FACTORY_RESPONSE_READY_FOR_COSTING", "ราคาโรงงานพร้อมคำนวณต้นทุน"),
        Map.entry("FACTORY_RESPONSE_REVISED", "ราคาโรงงานมีฉบับแก้ไข"),
        Map.entry("FACTORY_NOT_AVAILABLE", "โรงงานไม่สามารถเสนอราคาได้"),
        Map.entry("PRICING_COSTING_STARTED", "เริ่มร่างต้นทุน"),
        Map.entry("PRICING_COSTING_CALCULATED", "คำนวณต้นทุนแล้ว"),
        Map.entry("PRICING_COSTING_SUBMITTED", "รอ CEO ตั้งราคา"),
        Map.entry("PRICING_DECISION_STARTED", "CEO เริ่มพิจารณาราคาขาย"),
        Map.entry("PRICING_DECISION_APPROVED", "ราคาขายได้รับการอนุมัติแล้ว"),
        Map.entry("PRICING_DECISION_RETURNED", "CEO ตีกลับให้แก้ไขต้นทุน"),
        Map.entry("CUSTOMER_QUOTATION_ISSUED", "ออกใบเสนอราคาลูกค้าแล้ว"),
        Map.entry("CUSTOMER_QUOTATION_CANCELLED", "ใบเสนอราคาลูกค้าถูกยกเลิก"),
        // Customer decision and commercial revisions.
        Map.entry("CUSTOMER_QUOTATION_ACCEPTED", "ลูกค้ายอมรับใบเสนอราคาแล้ว"),
        Map.entry("CUSTOMER_QUOTATION_REJECTED", "ลูกค้าปฏิเสธใบเสนอราคา"),
        Map.entry("CUSTOMER_QUOTATION_REVISION_REQUESTED", "ลูกค้าขอแก้ไขใบเสนอราคา"),
        Map.entry("CUSTOMER_QUOTATION_EXPIRED", "ใบเสนอราคาลูกค้าหมดอายุ"),
        // CEO discount-approval workflow, Phase 2 (V155).
        Map.entry("DISCOUNT_APPROVAL_REQUESTED", "รอ CEO อนุมัติส่วนลด"),
        Map.entry("DISCOUNT_APPROVED", "CEO อนุมัติส่วนลดแล้ว"),
        Map.entry("DISCOUNT_REJECTED", "CEO ปฏิเสธส่วนลด"),
        // Deposit, payment, and order confirmation.
        Map.entry("PAYMENT_DUE_TODAY", "ครบกำหนดชำระวันนี้"),
        Map.entry("PAYMENT_OVERDUE", "เกินกำหนดชำระ"),
        Map.entry("SUPPLIER_INVOICE_DUE", "ใบแจ้งหนี้โรงงานใกล้ครบกำหนดจ่าย"),
        Map.entry("ORDER_CONFIRMED", "ลูกค้ายืนยันคำสั่งซื้อแล้ว"),
        Map.entry("DEPOSIT_NOTICE_DRAFTED_FROM_QUOTATION", "สร้างร่างใบแจ้งยอดเงินรับมัดจำแล้ว"),
        // DepositNoticeService.issue notifies the account role. TicketEventKind.DEPOSIT_NOTICE_ISSUED
        // is also used for the ticket-history event log entry (tickets.addEvent) -- an unrelated
        // table that shares only the string.
        Map.entry("DEPOSIT_NOTICE_ISSUED", "ออกใบแจ้งมัดจำแล้ว — รอยืนยันรับชำระ"),
        // TicketService.reserveStock — a rep declaring stock coverage on their OWN deal. Without an entry here it
        // would fall through to the generic "อัปเดตสถานะคำขอราคา", which reads as routine pipeline noise; the whole
        // point of this notification is that it is not.
        Map.entry("STOCK_RESERVED", "พนักงานขายประกาศสินค้าจากสต็อกเอง"),
        // DeliveryRequestService#send: the sales rep asks the warehouse to check the round's documents.
        Map.entry("DELIVERY_REQUEST_SENT", "ตรวจเอกสารขอออกใบกำกับ"),
        // DeliveryRequestService#forward / #sendBack: the warehouse's two outcomes.
        Map.entry("DELIVERY_REQUEST_FORWARDED", "ออกใบกำกับภาษี คำขอนี้รอคุณ"),
        Map.entry("DELIVERY_REQUEST_RETURNED", "คลังส่งเอกสารกลับ แก้ไขแล้วส่งอีกครั้ง"),
        Map.entry("DELIVERY_REQUEST_RETURNED_BY_ISSUER", "ฝ่ายบัญชีส่งกลับ แก้ไขแล้วส่งอีกครั้ง"),
        // DealQuotationService#undoOrderConfirmation: the sales side withdrew the order, so a round the warehouse may be
        // reviewing was deleted.
        Map.entry("DELIVERY_REQUEST_REMOVED", "ฝ่ายขายยกเลิกคำขอส่งของ"),
        // DeliveryRequestService#confirmInvoice: the round's tax invoice is attached and its money recorded.
        Map.entry("TAX_INVOICE_CONFIRMED", "ออกใบกำกับภาษีแล้ว ส่งของได้"),
        // TicketService#recordDeliveryInternal: goods recorded against a round by someone other than the deal's owner.
        Map.entry("DELIVERY_RECORDED", "บันทึกการส่งของแล้ว"),
        Map.entry("DELIVERY_STATUS_CHANGED", "สถานะการส่งของเปลี่ยนแล้ว"),
        Map.entry("DELIVERY_CANCELLED", "คลังยกเลิกคำขอส่งของ"),
        Map.entry("DELIVERY_DOC_CORRECTED", "แก้ไขเอกสารคำขอส่งของแล้ว"),
        Map.entry("TAX_INVOICE_VOIDED", "ยกเลิกใบกำกับภาษี คำขอนี้รอออกใบกำกับใหม่"),
        // profile/ProfileRequestService#create — the HR-facing submit notification only.
        // The employee-facing approve/reject notification does NOT read this map: routing it through
        // notifyEmployeeOfProfileRequest -> notifyEmployeeAt -> SalesNotificationMailRouter would
        // redirect AC/PCIM-division employees to a shared mailbox instead of their own address
        // (correct for the sales domain; wrong for a personal HR notice). ProfileRequestService#update
        // calls NotificationService#notify directly with its own title constants -- see its
        // constructor Javadoc.
        Map.entry("PROFILE_REQUEST_SUBMITTED", "มีคำขอแก้ไขข้อมูลพนักงานรออนุมัติ"),
        // payroll/declaration/TaxAllowanceDeclarationService — ล.ย.01 reaches HR's queue.
        // The employee-facing APPROVED/REJECTED/EXPIRED events for this same feature
        // do NOT go through this map: they carry an explicit title straight into
        // NotificationService#notify, the same call shape leave/overtime/welfare/attendance-
        // correction use, not the ticket-scoped fan-out this map serves.
        Map.entry("TAX_ALLOWANCE_SUBMITTED", "มีแบบ ล.ย.01 รอ HR ตรวจสอบ"),
        // Direct deal quotation (V165) -- see TicketEventKind's DEAL_QUOTATION_*
        // constants for why these are notification `type`s only, not ticket_event kinds.
        Map.entry("DEAL_QUOTATION_SUBMITTED", "ใบเสนอราคารออนุมัติ"),
        Map.entry("DEAL_QUOTATION_APPROVED", "ใบเสนอราคาได้รับอนุมัติแล้ว"),
        Map.entry("DEAL_QUOTATION_REJECTED", "ใบเสนอราคาไม่ได้รับอนุมัติ"),
        // See TicketEventKind.DEAL_QUOTATION_REVISION_SUBMITTED.
        Map.entry("DEAL_QUOTATION_REVISION_SUBMITTED", "ใบเสนอราคาฉบับแก้ไขรออนุมัติ"),
        // Hand-off notifications (see TicketEventKind): who must act next on each pipeline hand-off.
        Map.entry("IMPORT_MESSAGE", "ข้อความจากฝ่ายขายถึงฝ่ายนำเข้า"),
        Map.entry("IMPORT_CODE_REQUESTED", "เซลล์ขอรหัสสินค้า — รอใส่รหัส"),
        Map.entry("IMPORT_CODE_FILLED", "ฝ่ายนำเข้าใส่รหัสสินค้าให้แล้ว"),
        Map.entry("IMPORT_REQUEST_ISSUED", "ใบขอซื้อ (IR) ใหม่ — รอสั่งซื้อกับโรงงาน"),
        Map.entry("IMPORT_REQUEST_REVISED", "ใบขอซื้อ (IR) ฉบับแก้ไข — กรุณาตรวจสอบ"),
        Map.entry("DEPOSIT_PAYMENT_CONFIRMED", "ฝ่ายบัญชียืนยันรับเงินมัดจำแล้ว"),
        Map.entry("IMPORT_STARTED", "เริ่มสั่งซื้อกับโรงงานแล้ว"),
        Map.entry("IMPORT_GOODS_RECEIVED_ALL", "สินค้าเข้าคลังครบแล้ว — พร้อมนัดส่งลูกค้า"),
        Map.entry("LINE_NOT_DELIVERED", "มีรายการที่ไม่ได้รับของ — ส่งมอบไม่ได้"),
        Map.entry("IMPORT_LOT_RECEIVED", "สินค้าล็อตหนึ่งถึงโกดังแล้ว"),
        Map.entry("IMPORT_ORDER_WITHDRAWN", "ผู้สั่งยกเลิกคำขอสั่งของ"),
        Map.entry("DELIVERY_COMPLETED", "ส่งสินค้าครบแล้ว — รอฝ่ายบัญชีดำเนินการ"),
        Map.entry("REMAINING_INVOICE_ISSUED", "ออกใบแจ้งหนี้ (ยอดคงเหลือ) แล้ว — รอยืนยันรับชำระ"),
        Map.entry("CLOSE_READY_FOR_CEO", "งานพร้อมปิด — รอ CEO ตรวจสอบ"),
        Map.entry("DEAL_PRE_PORTAL", "งานที่เดินมาก่อนใช้ระบบ — รับมัดจำแล้วนอกระบบ"),
        Map.entry("ORDER_CONFIRMED_NO_DEPOSIT", "ยืนยันคำสั่งซื้อแล้ว — งานนี้ไม่เก็บมัดจำ"),
        Map.entry("DEPOSIT_WAIVER_REQUESTED", "ขอไม่เก็บมัดจำ — รออนุมัติ"),
        Map.entry("DEPOSIT_WAIVER_APPROVED", "อนุมัติไม่เก็บมัดจำแล้ว"),
        Map.entry("DEPOSIT_WAIVER_REJECTED", "ไม่อนุมัติคำขอไม่เก็บมัดจำ"),
        Map.entry("IR_BEFORE_DEPOSIT_REQUESTED", "ขอสั่งของก่อนรับมัดจำ — รอ CEO อนุมัติ"),
        Map.entry("IR_BEFORE_DEPOSIT_APPROVED", "CEO อนุมัติให้สั่งก่อนรับมัดจำแล้ว"),
        Map.entry("IR_BEFORE_DEPOSIT_REJECTED", "CEO ไม่อนุมัติให้สั่งก่อนรับมัดจำ"),
        Map.entry("STAGE_CORRECTION_REQUESTED", "ขอปรับสถานะงาน — รออนุมัติ"),
        Map.entry("STAGE_CORRECTION_APPROVED", "อนุมัติปรับสถานะงานแล้ว"),
        Map.entry("STAGE_CORRECTION_REJECTED", "ไม่อนุมัติคำขอปรับสถานะงาน"),
        Map.entry("NO_ORDER_NEEDED", "สินค้าถึงแล้ว ไม่ต้องสั่งซื้อ"),
        // Payment and deal-lifecycle notifications (see TicketEventKind).
        Map.entry("PAYMENT_RECEIVED", "ฝ่ายบัญชีรับชำระเงินเพิ่มแล้ว"),
        Map.entry("PAYMENT_FULLY_PAID", "ลูกค้าชำระเงินครบแล้ว"),
        Map.entry("CREDIT_NOTE_ISSUED", "ออกใบลดหนี้แล้ว"),
        Map.entry("DEAL_CLOSED", "งานปิดเรียบร้อยแล้ว"),
        Map.entry("DEAL_OWNER_CHANGED", "คุณได้เป็นเจ้าของงาน"),
        Map.entry("CLOSE_CONFIRMATION_REVOKED", "ถอนการยืนยันพร้อมปิดงานแล้ว"),
        Map.entry("DEAL_LOST", "งานถูกบันทึกว่าเสียงาน"),
        Map.entry("DEAL_CANCELLED", "งานถูกยกเลิก"),
        Map.entry("DEAL_CANCEL_UNDONE", "งานที่ยกเลิกถูกเปิดกลับมาอีกครั้ง"),
        Map.entry("PAYMENT_REVERSED", "มีการยกเลิกการรับเงิน"),
        Map.entry("DEAL_ON_HOLD", "งานถูกพักไว้ชั่วคราว"),
        Map.entry("DEAL_DORMANT", "งานถูกพักไว้ระยะยาว"),
        Map.entry("DEAL_RESUMED", "งานกลับมาดำเนินการต่อแล้ว"),
        Map.entry("DEAL_REOPENED", "งานที่บันทึกว่าเสียงานถูกเปิดกลับมาอีกครั้ง"),
        Map.entry("DEAL_QUOTATION_CANCELLED", "ใบเสนอราคาถูกยกเลิก — ไม่ต้องอนุมัติแล้ว"),
        Map.entry("DEAL_QUOTATION_DECIDED", "มีผู้พิจารณาใบเสนอราคาแล้ว — ไม่ต้องดำเนินการ"),
        Map.entry("PRICING_REQUEST_CANCELLED", "คำขอราคาถูกยกเลิก"),
        Map.entry("PRICING_REQUEST_RESTORED", "คำขอราคากลับมาแล้ว")
    );

    public void notifyEmployee(long employeeId, long ticketId, String type, String message) {
        notifyEmployeeAt(employeeId, type, message, "/tickets/" + ticketId);
    }

    public void notifyEmployeeForPricingRequest(long employeeId, long pricingRequestId, String type, String message) {
        notifyEmployeeAt(employeeId, type, message, "/pricing-requests/" + pricingRequestId);
    }

    /** Quotation v2 (direct deal quotation): #notifyEmployee/#notifyByRole both hard- code their own link shape
     * (/tickets/{id}), which is wrong for a notification about a document that lives at its own URL
     * (/quotations/{id}). */
    public void notifyEmployeeAtLink(long employeeId, String type, String message, String link) {
        notifyEmployeeAt(employeeId, type, message, link);
    }

    /** The warehouse's document check: a bell per manager, and a mail addressed to the post with the configured cc. */
    public void notifyDocumentCheck(List<Long> managerIds, String type, String message, String link) {
        if (managerIds.isEmpty()) {
            return;
        }
        managerIds.forEach(id -> insertEmployeeNotification(id, type, message, link));
        salesMailer.emailDocumentCheck(managerIds, ticketEventTitle(type), message, link);
    }

    /**
     * A new job in the warehouse manager's queue (request #141): one bell with {@code bellTitle} and one mail with {@code mailSubject}
     * per manager, whoever caused it. The configured cc rides along only when {@code withCc} (the document check keeps it).
     */
    public void notifyWarehouseAlert(List<Long> managerIds, String type, String bellTitle, String mailSubject, String message,
                                     String link, boolean withCc) {
        if (managerIds.isEmpty()) {
            return;
        }
        managerIds.forEach(id -> insertEmployeeNotification(id, type, bellTitle, message, link));
        salesMailer.emailWarehouseAlert(managerIds, mailSubject, message, link, withCc);
    }

    /** Every active employee holding the ISSUE_TAX_INVOICE grant (read live, any role but import). */
    public List<Long> taxInvoiceIssuerIds() {
        return jdbc.queryForList("SELECT e.employee_id FROM hr.employee e LEFT JOIN hr.division d ON d.division_id = e.division_id"
            + " WHERE e.is_active AND " + th.co.glr.hr.auth.EmployeeGrants.holds("e", th.co.glr.hr.auth.Capability.ISSUE_TAX_INVOICE) + " AND " + th.co.glr.hr.auth.EmployeeAuthRepository.NOT_IMPORT_DIVISION,
            Map.of(), Long.class);
    }

    /** Tells each of {@code issuerIds} (from {@link #taxInvoiceIssuerIds}, the actor already left out). */
    public void notifyTaxInvoiceIssuers(List<Long> issuerIds, String type, String message, String link) {
        issuerIds.forEach(id -> notifyEmployeeAt(id, type, message, link));
    }

    /**
     * Every active Sales Support person: holds MANAGE_ALL_SALES_DOCUMENTS and works in the sales or sales_manager role, the only
     * roles the grant counts for ({@code EmployeeAuthRepository#canManageAllSalesDocuments}). Mirrors {@code
     * DivisionAccessPolicy#roleFor}: ฝ่ายขาย, or another division with the CREATE_QUOTATION grant; never an executive.
     */
    private List<Long> salesSupportIds() {
        return jdbc.queryForList("""
            SELECT employee_id FROM (
              SELECT e.employee_id, %s AS quotes, COALESCE(p.name_th, '') AS post,
                     LOWER(TRIM(COALESCE(NULLIF(TRIM(d.source_code), ''), split_part(COALESCE(d.name_th, ''), '-', 1)))) AS division
                FROM hr.employee e
                LEFT JOIN hr.division d ON d.division_id = e.division_id
                LEFT JOIN hr.position p ON p.position_id = e.position_id
               WHERE e.is_active AND %s) s
             WHERE (division = 'sa' OR (quotes AND division NOT IN ('md', 'hr', 'pcim', 'ac')))
               AND regexp_replace(post, '\\s+', '', 'g') NOT LIKE '%%กรรมการ%%'
             ORDER BY employee_id
            """.formatted(th.co.glr.hr.auth.EmployeeGrants.holds("e", th.co.glr.hr.auth.Capability.CREATE_QUOTATION),
                th.co.glr.hr.auth.EmployeeGrants.holds("e", th.co.glr.hr.auth.Capability.MANAGE_ALL_SALES_DOCUMENTS)),
            Map.of(), Long.class);
    }

    /**
     * Tells every Sales Support person except {@code excludeEmployeeIds} (who did it, or already heard another way): a bell with
     * {@code bell}, and with {@code mail} set also an email to their own address. {@code title} null keeps the type's fixed one.
     */
    public void notifySalesSupport(String type, String title, String bell, String mail, String link, List<Long> excludeEmployeeIds) {
        String heading = title == null ? ticketEventTitle(type) : title;
        salesSupportIds().stream().filter(id -> !excludeEmployeeIds.contains(id)).forEach(id -> {
            insertEmployeeNotification(id, type, heading, bell, link);
            if (mail != null) {
                salesMailer.emailForEmployeeOwnAddress(id, heading, mail, link);
            }
        });
    }

    /** Quotation v2 counterpart to {@link #notifyEmployeeAtLink}, for {@link #notifyByRole}. */
    public void notifyByRoleAtLink(String role, String type, String message, String link) {
        notifyByRoleInternal(role, type, message, link);
    }

    /**
     * {@link #notifyByRoleAtLink(String, String, String, String)} that skips every id in {@code excludeEmployeeIds}:
     * the person who did the thing (and anyone who already hears about it another way) is not notified again. The
     * role mailbox is only mailed when somebody else received a row.
     */
    public void notifyByRoleAtLink(String role, String type, String message, String link, long... excludeEmployeeIds) {
        notifyByRoleInternal(role, type, message, link,
            Arrays.stream(excludeEmployeeIds).boxed().toList());
    }

    /** #notifyByRoleForPricingRequest that skips excludeEmployeeId: the person who did the thing (e.g. the CEO
     * marking a factory contacted) is not told about their own action. Other members of the role still are. The
     * role mailbox is only mailed when somebody else received a row. */
    public void notifyByRoleForPricingRequestExcluding(String role, long pricingRequestId, String type,
                                                       String message, long excludeEmployeeId) {
        notifyByRoleInternal(role, type, message, "/pricing-requests/" + pricingRequestId,
            List.of(excludeEmployeeId));
    }

    /** An in-app bell only: no email (a lot reaching the warehouse is a heads-up, not a mail). */
    public void notifyEmployeeBellOnly(long employeeId, String type, String message, String link) {
        insertEmployeeNotification(employeeId, type, message, link);
    }

    /** As {@link #notifyEmployeeAtLink} with a title of its own instead of the type's fixed one (the fixed title may say more than this notice does). */
    public void notifyEmployeeAtLinkTitled(long employeeId, String type, String title, String message, String link) {
        insertEmployeeNotification(employeeId, type, title, message, link);
        salesMailer.emailForEmployee(employeeId, title, message, link);
    }

    /** As {@link #notifyEmployeeAtLinkTitled}, but the mail goes only to the employee's own address (never a shared box or their manager). */
    public void notifyEmployeeAtLinkTitledOwnMail(long employeeId, String type, String title, String message, String link) {
        insertEmployeeNotification(employeeId, type, title, message, link);
        salesMailer.emailForEmployeeOwnAddress(employeeId, title, message, link);
    }

    private void notifyEmployeeAt(long employeeId, String type, String message, String link) {
        String title = insertEmployeeNotification(employeeId, type, message, link);
        // The Thai TITLE, never `type`. Passing the same string the in-app row stores also means the bell and the
        // inbox can never disagree about what happened.
        salesMailer.emailForEmployee(employeeId, title, message, link);
    }

    private String insertEmployeeNotification(long employeeId, String type, String message, String link) {
        return insertEmployeeNotification(employeeId, type, ticketEventTitle(type), message, link);
    }

    private String insertEmployeeNotification(long employeeId, String type, String title, String message, String link) {
        jdbc.update("""
            INSERT INTO hr.notification (employee_id, type, title, message, link)
            VALUES (:employeeId, :type, :title, :message, :link)
            """,
            new MapSqlParameterSource()
                .addValue("employeeId", employeeId)
                .addValue("type", type)
                .addValue("title", title)
                .addValue("message", message)
                .addValue("link", link));
        return title;
    }

    /**
     * Notify all employees whose division maps to the given sales role ({@code import}/{@code
     * hr}/{@code account}/{@code sales}/{@code sales_manager}), or -- for {@code ceo} -- who
     * match {@link CeoApproverRule#SQL_PREDICATE}, which is a POSITION test (กรรมการผู้จัดการ)
     * and ignores division entirely, unlike the plain division mapping the other roles use.
     * {@code ceo} here is deliberately NARROWER than the {@code ceo} role and is <b>not</b> a
     * mirror of {@code DivisionAccessPolicy#roleFor} -- see {@link CeoApproverRule} for the owner
     * ruling and the empty-set consequence. {@code hr} and {@code account} DO mirror {@code
     * DivisionAccessPolicy#roleFor}'s exact-match division semantics (see each case's own comment
     * below for why, and why that differs from {@code import}/{@code sales}'s prefix match).
     *
     * <p>{@code sales_manager} is different again: it resolves to the ฝ่ายขาย members whose
     * position marks them a ผู้จัดการ, so it is a strict subset of {@code sales} and the two are
     * not interchangeable -- {@code sales} alone would also fan out to the rep who triggered the
     * event, not just their supervisor.
     *
     * <p>The {@code hr.division} join is a {@code LEFT JOIN} so a {@code ceo} match with no
     * division is not silently dropped -- the predicate does not read {@code d} at all.
     * {@code import}/{@code sales}/{@code sales_manager} are unaffected: each of those
     * predicates tests {@code d.source_code}, which is SQL {@code NULL} (never true) when {@code
     * d} fails to match, exactly as an absent INNER JOIN row would have excluded that employee.
     * {@code hr.position} is likewise a {@code LEFT
     * JOIN}: only {@code sales_manager} reads it, and an employee with a null {@code position_id}
     * must stay reachable by the other, position-agnostic branches.
     *
     * <p>An unrecognised role resolves to nobody and inserts (and mails) nothing -- a silent
     * no-op -- so a typo'd role name notifies no one rather than everyone.
     */
    public void notifyByRole(String role, long ticketId, String type, String message) {
        notifyByRoleInternal(role, type, message, "/tickets/" + ticketId);
    }

    public void notifyByRoleForPricingRequest(String role, long pricingRequestId, String type, String message) {
        notifyByRoleInternal(role, type, message, "/pricing-requests/" + pricingRequestId);
    }

    /** ProfileRequestService#create, notifying HR that a new request is waiting on them. */
    public void notifyHrOfProfileRequest(String type, String message) {
        notifyHrAt(type, message, "/requests");
    }

    /**
     * General HR-fan-out entry point, generalized from {@link #notifyHrOfProfileRequest}
     * so a second HR-queue feature (ล.ย.01 submissions, which link to {@code /tax-allowance-review}
     * rather than {@code /requests}) does not need a second copy of the {@code "hr"} division
     * predicate. Both callers now share exactly one {@code notifyByRoleInternal("hr", ...)} path —
     * see that method's Javadoc for the predicate itself (mirrors {@code
     * DivisionAccessPolicy#roleFor}'s hr branch, not a naive prefix match).
     */
    public void notifyHrAt(String type, String message, String link) {
        notifyByRoleInternal("hr", type, message, link);
    }

    /** The role's in-app bells only: no email to the people or the role mailbox. */
    public void notifyByRoleBellOnly(String role, String type, String message, String link) {
        notifyByRoleInternal(role, type, message, link, List.of(), false);
    }

    private void notifyByRoleInternal(String role, String type, String message, String link) {
        notifyByRoleInternal(role, type, message, link, List.of());
    }

    private void notifyByRoleInternal(String role, String type, String message, String link,
                                      List<Long> excludeEmployeeIds) {
        notifyByRoleInternal(role, type, message, link, excludeEmployeeIds, true);
    }

    private void notifyByRoleInternal(String role, String type, String message, String link,
                                      List<Long> excludeEmployeeIds, boolean mail) {
        String divisionFilter = switch (role) {
            case "import" -> "d.source_code ILIKE 'PCIM%'";
            // Mirrors DivisionAccessPolicy#roleFor's hr branch ("hr".equals(divisionCode(employee))),
            // NOT a naive `d.source_code ILIKE 'HR%'`, which is wrong in two ways: it is a prefix
            // match where roleFor requires an EXACT "hr", and it has no fallback to the name_th
            // prefix for the real rows where source_code is NULL. Same predicate as the other SQL
            // mirrors of this branch, PendingApproverSql#SINGLE_ACTIVE_HR_NAME_SQL and
            // EmployeeRepository#findHrEmployeeIds, with aliases adjusted to this method's own
            // `d`/`p` joins. The NOT LIKE '%กรรมการ%' guard reproduces roleFor's
            // precedence: isExecutive is checked BEFORE "hr".equals(code), so an HR-division employee
            // who is also an executive resolves to "ceo" in Java and must not be notified here too.
            case "hr" -> """
                LOWER(TRIM(COALESCE(NULLIF(TRIM(d.source_code), ''), split_part(COALESCE(d.name_th, ''), '-', 1)))) = 'hr'
                AND regexp_replace(COALESCE(p.name_th, ''), '\\s+', '', 'g') NOT LIKE '%กรรมการ%'
                """;
            case "ceo"    -> CeoApproverRule.SQL_PREDICATE;
            // Gives DepositNoticeService.issue a real "account" recipient (a role with no arm here
            // would hit the early `return` below and notify nobody in either channel). Mirrors
            // DivisionAccessPolicy#roleFor's account branch
            // ("ac".equals(divisionCode(employee))) exactly, same shape as the "hr" case just above:
            // an EXACT match against source_code (falling back to the name_th prefix), not a naive
            // `ILIKE 'AC%'`, plus the same NOT LIKE '%กรรมการ%' guard so an AC-division employee who
            // is also an executive resolves to "ceo" in Java and is not double-notified here.
            case "account" -> """
                LOWER(TRIM(COALESCE(NULLIF(TRIM(d.source_code), ''), split_part(COALESCE(d.name_th, ''), '-', 1)))) = 'ac'
                AND regexp_replace(COALESCE(p.name_th, ''), '\\s+', '', 'g') NOT LIKE '%กรรมการ%'
                """;
            case "sales"  -> "d.source_code ILIKE 'SA%'";
            // The one recipient here that is NOT a whole ฝ่าย. Deliberately identical to
            // CommissionRepository#findSalesManagerApproverEmployeeIds — the same people who already sign a rep's
            // commission off are the ones who supervise a rep's commission INPUTS (TicketService.reserveStock).
            case "sales_manager" -> "d.source_code ILIKE 'SA%' AND p.name_th LIKE '%ผู้จัดการ%'";
            default -> null;
        };
        // An unrecognised role writes nothing and mails nothing — the two channels stay in step even on the do-nothing
        // path.
        if (divisionFilter == null) return;

        String title = ticketEventTitle(type);
        // RETURNING, so the mail router is handed the employees that ACTUALLY received a row rather than a second
        // query's guess at them.
        List<Long> notified = jdbc.queryForList("""
            INSERT INTO hr.notification (employee_id, type, title, message, link)
            SELECT e.employee_id, :type, :title, :message, :link
              FROM hr.employee e
              LEFT JOIN hr.division d ON d.division_id = e.division_id
              LEFT JOIN hr.position p ON p.position_id = e.position_id
             WHERE (%s) AND e.is_active = TRUE
               AND e.employee_id NOT IN (:excludeEmployeeIds)
            RETURNING employee_id
            """.formatted(divisionFilter),
            new MapSqlParameterSource()
                .addValue("type", type)
                .addValue("title", title)
                .addValue("message", message)
                .addValue("link", link)
                // NOT IN needs a non-empty list; -1 is never an employee id.
                .addValue("excludeEmployeeIds", excludeEmployeeIds.isEmpty() ? List.of(-1L) : excludeEmployeeIds),
            Long.class);
        // The mailbox is skipped only when the exclusion is what emptied the fan-out: an excluded id is an active
        // member of the role. An exclusion matching nobody leaves the mailbox mailed, like the no-exclusion path.
        if (mail && (!notified.isEmpty() || excludeEmployeeIds.isEmpty()
                || !excludedIdIsActiveRoleMember(divisionFilter, excludeEmployeeIds))) {
            salesMailer.emailForRole(role, notified, title, message, link);
        }
    }

    private boolean excludedIdIsActiveRoleMember(String divisionFilter, List<Long> excludeEmployeeIds) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
            SELECT EXISTS (
              SELECT 1 FROM hr.employee e
                LEFT JOIN hr.division d ON d.division_id = e.division_id
                LEFT JOIN hr.position p ON p.position_id = e.position_id
               WHERE (%s) AND e.is_active = TRUE AND e.employee_id IN (:ids))
            """.formatted(divisionFilter), Map.of("ids", excludeEmployeeIds), Boolean.class));
    }

    private String ticketEventTitle(String type) {
        return TICKET_EVENT_TITLES.getOrDefault(type, "อัปเดตสถานะคำขอราคา");
    }

    private NotificationDto mapHrNotification(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new NotificationDto(
            rs.getLong("notification_id"),
            rs.getLong("employee_id"),
            null,
            null,
            rs.getString("type"),
            rs.getString("title"),
            rs.getString("message"),
            rs.getString("link"),
            rs.getBoolean("is_read"),
            rs.getTimestamp("created_at").toInstant()
        );
    }
}
