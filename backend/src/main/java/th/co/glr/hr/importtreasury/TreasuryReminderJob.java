package th.co.glr.hr.importtreasury;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.List;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.notification.NotificationRepository;

/**
 * Spec 0016 AC-17: every morning, the import team hears once about each unpaid supplier invoice due in 3 days.
 * The dedupe row is keyed by (kind, id, due date), so a run repeated the same day sends nothing and a due date moved
 * later reminds again. One transaction: a failure leaves no claimed row without its notice.
 */
@Component
public class TreasuryReminderJob {
    public static final String SUPPLIER_INVOICE_DUE = "SUPPLIER_INVOICE_DUE";
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final DateTimeFormatter DAY_MONTH = DateTimeFormatter.ofPattern("d/M/");
    private static final String LINK = "/import-treasury?tab=payments";

    private final ImportTreasuryRepository repo;
    private final NotificationRepository notifications;

    public TreasuryReminderJob(ImportTreasuryRepository repo, NotificationRepository notifications) {
        this.repo = repo;
        this.notifications = notifications;
    }

    @Scheduled(cron = "${app.import-treasury.reminder.cron:0 30 7 * * *}", zone = "Asia/Bangkok")
    @Transactional
    public void run() {
        remind(LocalDate.now(BANGKOK));
    }

    @Transactional
    public void remind(LocalDate today) {
        List<Long> team = repo.importEmployeeIds();
        if (team.isEmpty()) {
            return;
        }
        // Due today up to 3 days out, so an invoice typed in late, or a skipped run, is still reminded once.
        for (var inv : repo.invoicesDueBetween(today, today.plusDays(3))) {
            if (repo.claimReminder("SUPPLIER_INVOICE", String.valueOf(inv.id()), inv.dueDate())) {
                String message = "โรงงาน " + inv.factoryName() + " ใบแจ้งหนี้ " + inv.invoiceNo() + " จำนวน "
                    + String.format("%,.2f", inv.amount()) + " " + inv.currency() + " ครบกำหนดจ่ายวันที่ "
                    + inv.dueDate().format(DAY_MONTH) + (inv.dueDate().getYear() + 543);
                // One bell per import person, one role email: every import mail lands in the same shared box.
                notifications.notifyByRoleAtLink("import", SUPPLIER_INVOICE_DUE, message, LINK);
            }
        }
    }
}
