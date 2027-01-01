package th.co.glr.hr.activity;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Keeps hr.app_event bounded: 90 days, and never more than the newest 100,000 server rows and 20,000 browser rows
 * (kind UI). They are counted apart, so browsers cannot push the server's own errors out. */
@Component
public class AppEventCleanupJob {

    static final int KEEP_DAYS = 90;
    static final int KEEP_ROWS = 100_000;
    static final int KEEP_UI_ROWS = 20_000;

    private final ActivityLogRepository repository;

    public AppEventCleanupJob(ActivityLogRepository repository) {
        this.repository = repository;
    }

    @Scheduled(cron = "0 50 3 * * *", zone = "Asia/Bangkok")
    public void deleteOld() {
        repository.deleteOldAppEvents(KEEP_DAYS, KEEP_ROWS, KEEP_UI_ROWS);
    }
}
