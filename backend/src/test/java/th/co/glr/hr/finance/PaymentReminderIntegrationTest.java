package th.co.glr.hr.finance;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.paymentreminder.PaymentReminderJob;

/** Spec 0011: one bell on the due date and one when overdue, to the rep and account; nothing once paid. */
class PaymentReminderIntegrationTest extends FinanceDealTestBase {

    @Test
    void remindsOnceOnTheDueDay_onceWhenOverdue_andNotAfterPayment() {
        PaymentReminderJob job = new PaymentReminderJob(jdbc,
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP));
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Bangkok"));
        long deal = createS15Deal("AWAITING_FINAL_PAYMENT");
        // the account bell goes to the AC division; the base fixtures all sit in sales
        jdbc.update("INSERT INTO hr.division (source_code, name_th) VALUES ('AC', 'AC-บัญชี') ON CONFLICT DO NOTHING",
            new MapSqlParameterSource());
        jdbc.update("""
            UPDATE hr.employee SET division_id = (SELECT division_id FROM hr.division WHERE source_code = 'AC' LIMIT 1)
             WHERE employee_id = :id
            """, new MapSqlParameterSource("id", accountUser.id()));
        sql("UPDATE sales.quotation SET full_payment_term = 'ON_DELIVERY' WHERE ticket_id = :id", deal);
        sql("UPDATE sales.ticket SET fulfillment_status = 'FULLY_DELIVERED' WHERE ticket_id = :id", deal);
        jdbc.update("""
            INSERT INTO sales.delivery_record (ticket_id, source, delivered_at, delivered_by)
            VALUES (:t, 'WAREHOUSE', now(), :by)
            """, new MapSqlParameterSource("t", deal).addValue("by", salesRepId));

        job.remind(today.minusDays(1));
        assertThat(bells(deal)).isEmpty();

        job.remind(today);
        job.remind(today);
        assertThat(bells(deal)).containsExactlyInAnyOrder(
            "PAYMENT_DUE_TODAY /tickets/" + deal, "PAYMENT_DUE_TODAY /finance/deals/" + deal);

        job.remind(today.plusDays(1));
        job.remind(today.plusDays(2));
        assertThat(bells(deal)).hasSize(4);

        insertPayment(deal, "BALANCE", tickets.payableAmount(deal));
        jdbc.update("DELETE FROM hr.notification", new MapSqlParameterSource());
        job.remind(today.plusDays(1));
        assertThat(bells(deal)).isEmpty();
    }

    private List<String> bells(long deal) {
        return jdbc.queryForList("""
            SELECT DISTINCT type || ' ' || link FROM hr.notification
             WHERE type IN ('PAYMENT_DUE_TODAY', 'PAYMENT_OVERDUE') AND link IN (:rep, :account)
            """, new MapSqlParameterSource("rep", "/tickets/" + deal).addValue("account", "/finance/deals/" + deal),
            String.class);
    }
}
