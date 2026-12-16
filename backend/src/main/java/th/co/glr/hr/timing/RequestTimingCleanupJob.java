package th.co.glr.hr.timing;

import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Keeps 90 days of request timings. */
@Component
public class RequestTimingCleanupJob {

    static final int KEEP_DAYS = 90;

    private final RequestTimingRepository repository;

    public RequestTimingCleanupJob(RequestTimingRepository repository) {
        this.repository = repository;
    }

    @Scheduled(cron = "0 45 3 * * *", zone = "Asia/Bangkok")
    public void deleteOld() {
        repository.deleteOlderThanDays(KEEP_DAYS);
    }
}
