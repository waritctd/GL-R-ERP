package th.co.glr.hr.paymentreminder;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.ticket.TicketEventKind;
import th.co.glr.hr.ticket.TicketRepository;

/**
 * Spec 0011: bell reminders to the deal's rep and to account when a balance is due today, and once more when it is
 * overdue. In-app only, no email. Runs hourly until late evening (a delivery can make a balance due the same day);
 * a notice already written is never written again, so extra runs are harmless.
 */
@Component
public class PaymentReminderJob {
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d/M/");

    private final NamedParameterJdbcTemplate jdbc;
    private final NotificationRepository notifications;

    public PaymentReminderJob(NamedParameterJdbcTemplate jdbc, NotificationRepository notifications) {
        this.jdbc = jdbc;
        this.notifications = notifications;
    }

    @Scheduled(cron = "${app.payment-reminder.cron:0 30 8-23 * * *}", zone = "Asia/Bangkok")
    @Transactional
    public void run() {
        remind(LocalDate.now(BANGKOK));
    }

    public void remind(LocalDate today) {
        // Same due date and money rules as the overdue list (TicketRepository.paymentOverduePredicate).
        String sql = """
            SELECT d.ticket_id, d.code, d.created_by, d.due
              FROM (SELECT t.ticket_id, t.code, t.created_by, %s AS due
                      FROM sales.ticket t
                     WHERE NOT %s
                       AND t.fulfillment_status = 'FULLY_DELIVERED'
                       AND t.payment_status IS DISTINCT FROM 'DEPOSIT_NOTICE_ISSUED') d
             WHERE d.due <= :today
               AND (%s) - (%s) > 0
            """.formatted(TicketRepository.paymentDueDateScalarSql("t.ticket_id"), TicketRepository.DEAD_DEAL_SQL,
            TicketRepository.payableAmountSelect("d.ticket_id"), TicketRepository.paidAmountSelect("d.ticket_id"));
        jdbc.query(sql, Map.of("today", today), rs -> {
            LocalDate due = rs.getObject("due", LocalDate.class);
            boolean overdue = due.isBefore(today);
            String type = overdue ? TicketEventKind.PAYMENT_OVERDUE : TicketEventKind.PAYMENT_DUE_TODAY;
            // The message carries the due date, so a new due date reminds again.
            String message = rs.getString("code") + (overdue ? " เกินกำหนดชำระแล้ว (ครบกำหนด " : " ครบกำหนดชำระวันนี้ (")
                + due.format(DAY_MONTH) + (due.getYear() + 543) + ")";
            long ticketId = rs.getLong("ticket_id");
            long rep = rs.getLong("created_by");
            if (!sent(type, "/tickets/" + ticketId, message)) {
                notifications.notifyEmployeeBellOnly(rep, type, message, "/tickets/" + ticketId);
            }
            if (!sent(type, "/finance/deals/" + ticketId, message)) {
                notifications.notifyByRoleBellOnly("account", type, message, "/finance/deals/" + ticketId);
            }
        });
    }

    private boolean sent(String type, String link, String message) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM hr.notification WHERE type = :type AND link = :link AND message = :message)",
            Map.of("type", type, "link", link, "message", message), Boolean.class));
    }
}
