package th.co.glr.hr.timing;

import jakarta.annotation.PreDestroy;
import java.util.TreeMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Adds finished requests up in memory and writes the totals once a minute, on one background thread. A request
 * only pays for an offer onto a bounded queue, and the database sees one write a minute however busy the portal
 * is. Not a {@code @Scheduled} job, because each run of those adds a row to hr.app_event. */
@Component
public class RequestTimingRecorder {

    private static final Logger log = LoggerFactory.getLogger(RequestTimingRecorder.class);
    private static final int QUEUE_CAPACITY = 10_000;
    private static final long WRITE_EVERY_NANOS = TimeUnit.SECONDS.toNanos(60);
    private static final long MAX_WAIT_NANOS = TimeUnit.MILLISECONDS.toNanos(500);

    private final RequestTimingRepository repository;
    private final BlockingQueue<RequestTiming> queue = new ArrayBlockingQueue<>(QUEUE_CAPACITY);
    private final Occasional fullBuffer = new Occasional();
    private final Occasional failedWrite = new Occasional();
    private final Thread writer;
    private TreeMap<RequestTimingTotals.Key, RequestTimingTotals> totals = new TreeMap<>();
    private volatile boolean running = true;

    public RequestTimingRecorder(RequestTimingRepository repository) {
        this.repository = repository;
        this.writer = new Thread(this::run, "request-timing-writer");
        this.writer.setDaemon(true);
        this.writer.start();
    }

    /** Never blocks and never throws. When the buffer is full the timing is dropped. */
    void record(RequestTiming timing) {
        if (!queue.offer(timing) && fullBuffer.shouldLog()) {
            log.warn("Request timing buffer full; dropped {} timings so far", fullBuffer.count());
        }
    }

    private void run() {
        long nextWrite = System.nanoTime() + WRITE_EVERY_NANOS;
        while (running) {
            try {
                long wait = Math.min(MAX_WAIT_NANOS, nextWrite - System.nanoTime());
                RequestTiming timing = queue.poll(Math.max(0, wait), TimeUnit.NANOSECONDS);
                if (timing != null) {
                    add(timing);
                }
                if (System.nanoTime() - nextWrite >= 0) {
                    write();
                    nextWrite = System.nanoTime() + WRITE_EVERY_NANOS;
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private void add(RequestTiming timing) {
        totals.computeIfAbsent(
            new RequestTimingTotals.Key(timing.hourAt(), timing.method(), timing.route()),
            key -> new RequestTimingTotals()).add(timing);
    }

    /** A failed write is dropped, not retried, so a database problem cannot pile up work here. Its warnings land in
     * hr.app_event, which is why only the first and then every 1,000th is logged. */
    private void write() {
        if (totals.isEmpty()) {
            return;
        }
        TreeMap<RequestTimingTotals.Key, RequestTimingTotals> batch = totals;
        totals = new TreeMap<>();
        try {
            repository.addAll(batch);
        } catch (RuntimeException e) {
            if (failedWrite.shouldLog()) {
                log.warn("Could not write request timings; {} writes failed so far", failedWrite.count(), e);
            }
        }
    }

    /** Writes out what is still in memory, so a normal stop loses nothing. The writer is not interrupted: that could
     * cut off a write halfway. */
    @PreDestroy
    void shutdown() {
        running = false;
        try {
            writer.join(TimeUnit.SECONDS.toMillis(5));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        if (writer.isAlive()) {
            return; // stuck on the database, and it still owns the totals
        }
        for (RequestTiming timing = queue.poll(); timing != null; timing = queue.poll()) {
            add(timing);
        }
        write();
    }

    /** Says yes the first time and then every 1,000th. */
    private static final class Occasional {
        private final AtomicLong count = new AtomicLong();

        boolean shouldLog() {
            return count.incrementAndGet() % 1000 == 1;
        }

        long count() {
            return count.get();
        }
    }
}
