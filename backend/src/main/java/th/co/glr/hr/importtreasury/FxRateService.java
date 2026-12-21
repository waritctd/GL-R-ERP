package th.co.glr.hr.importtreasury;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import th.co.glr.hr.auth.ImportTreasuryPolicy;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxPoint;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRateDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRateRequest;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxRatesResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxReadResult;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FxSeries;

/**
 * Bank rates (spec 0016 T5, AC-18 to AC-20). Web reads and typed rates share one sane band: a rate more than 10 percent
 * from the last stored one of that bank and currency is not stored. Nothing here throws out of the scheduler.
 */
@Service
public class FxRateService {
    private static final Logger log = LoggerFactory.getLogger(FxRateService.class);
    private static final ZoneId BANGKOK = ZoneId.of("Asia/Bangkok");
    private static final Set<String> BANKS = Set.of("KBANK", "UOB");
    private static final Set<String> CURRENCIES = Set.of("USD", "EUR");
    private static final BigDecimal BAND = new BigDecimal("0.10");
    private static final Duration COOLDOWN = Duration.ofMinutes(10);
    private static final String DENIED = "ไม่มีสิทธิ์เข้าถึงรายการนี้";

    /** One bank's page reader. */
    public interface BankReader {
        String bank();

        List<Quote> read() throws Exception;
    }

    public record Quote(String currency, BigDecimal buyingTt, BigDecimal sellingTt, LocalDate rateDate) {
    }

    private final ImportTreasuryRepository repo;
    private final List<BankReader> readers;
    private final Clock clock;
    private final boolean enabled;
    private volatile Instant lastManualRead;

    @Autowired
    public FxRateService(ImportTreasuryRepository repo, List<BankReader> readers,
                         @Value("${app.import-treasury.fx.enabled:true}") boolean enabled) {
        this(repo, readers, Clock.system(BANGKOK), enabled);
    }

    /** Test seam: a stub reader and a fixed clock. */
    FxRateService(ImportTreasuryRepository repo, List<BankReader> readers, Clock clock, boolean enabled) {
        this.repo = repo;
        this.readers = readers;
        this.clock = clock;
        this.enabled = enabled;
    }

    @Scheduled(cron = "${app.import-treasury.fx.cron:0 0 9,12,15 * * MON-FRI}", zone = "Asia/Bangkok")
    public void run() {
        if (enabled) {
            readAll();
        }
    }

    public List<FxReadResult> readNow(UserPrincipal actor) {
        requireWrite(actor);
        if (!enabled) {
            throw new ApiException(HttpStatus.CONFLICT, "ปิดการอ่านอัตโนมัติในระบบนี้ ให้พิมพ์เรทเอง");
        }
        Instant now = clock.instant();
        Instant previous = lastManualRead;
        if (previous != null && Duration.between(previous, now).compareTo(COOLDOWN) < 0) {
            long left = Math.max(1, COOLDOWN.minus(Duration.between(previous, now)).toSeconds());
            throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "รอสักครู่ก่อนอัปเดตอัตราแลกเปลี่ยนอีกครั้ง (ประมาณ " + left + " วินาที)");
        }
        lastManualRead = now;
        return readAll();
    }

    /** One pass over every auto bank. A failing bank is logged and skipped; the others still run. */
    List<FxReadResult> readAll() {
        List<FxReadResult> results = new ArrayList<>();
        Instant now = clock.instant();
        try {
            repo.purgeFxLog(now.minus(Duration.ofDays(30)));
        } catch (RuntimeException e) {
            log.warn("FX read log purge failed: {}", e.getMessage());
        }
        for (BankReader reader : readers) {
            String bank = reader.bank();
            String error = null;
            try {
                store(bank, reader.read(), now);
            } catch (Exception e) {
                error = e instanceof BandException || e instanceof IllegalStateException ? e.getMessage()
                    : "อ่านหน้าเว็บของธนาคารไม่สำเร็จ";
                log.warn("FX read of {} failed: {}", bank, e.toString());
            }
            try {
                repo.logFxRead(bank, now, error == null, error);
            } catch (RuntimeException e) {
                log.warn("FX read log write failed: {}", e.getMessage());
            }
            results.add(new FxReadResult(bank, error == null, error));
        }
        return results;
    }

    /** All rates pass the band before any is stored, so a bad page leaves nothing behind. */
    private void store(String bank, List<Quote> quotes, Instant now) {
        for (Quote q : quotes) {
            if (q.buyingTt().signum() <= 0 || q.buyingTt().compareTo(q.sellingTt()) > 0) {
                throw new BandException("อัตราซื้อ/ขาย " + q.currency() + " จากหน้าเว็บไม่สมเหตุสมผล");
            }
            checkBand(bank, q.currency(), q.buyingTt(), q.sellingTt(), q.rateDate());
        }
        for (Quote q : quotes) {
            repo.upsertWebFx(bank, q.currency(), q.rateDate(), scale(q.buyingTt()), scale(q.sellingTt()), now);
        }
    }

    public FxRateDto type(FxRateRequest r, UserPrincipal actor) {
        requireWrite(actor);
        if (r == null || r.bank() == null || !BANKS.contains(r.bank())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ธนาคารไม่ถูกต้อง (KBANK หรือ UOB)");
        }
        if (r.currency() == null || !CURRENCIES.contains(r.currency())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "สกุลเงินไม่ถูกต้อง (USD หรือ EUR)");
        }
        if (r.buyingTt() == null || r.sellingTt() == null || r.buyingTt().signum() <= 0 || r.sellingTt().signum() <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาระบุอัตราซื้อและอัตราขายเป็นตัวเลขมากกว่า 0");
        }
        if (r.sellingTt().compareTo(r.buyingTt()) < 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "อัตราขายต้องไม่ต่ำกว่าอัตราซื้อ");
        }
        BigDecimal buying = scale(r.buyingTt());
        BigDecimal selling = scale(r.sellingTt());
        if (buying.compareTo(new BigDecimal("999999")) > 0 || selling.compareTo(new BigDecimal("999999")) > 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ตัวเลขอัตราแลกเปลี่ยนสูงเกินไป");
        }
        LocalDate today = LocalDate.now(clock);
        try {
            checkBand(r.bank(), r.currency(), buying, selling, today.minusDays(1));
        } catch (BandException e) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, e.getMessage());
        }
        repo.upsertTypedFx(r.bank(), r.currency(), today, buying, selling, clock.instant(), actor.id());
        return repo.fx(r.bank(), r.currency(), today).orElseThrow();
    }

    public FxRatesResponse rates(int days, UserPrincipal actor) {
        requireRead(actor);
        if (days != 30 && days != 90) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ช่วงเวลาต้องเป็น 30 หรือ 90 วัน");
        }
        LocalDate today = LocalDate.now(clock);
        Map<String, FxSeries> series = new LinkedHashMap<>();
        for (String bank : List.of("KBANK", "UOB")) {
            for (String currency : List.of("USD", "EUR")) {
                series.put(bank + currency, new FxSeries(bank, currency, new ArrayList<>()));
            }
        }
        for (var p : repo.fxSeries(today.minusDays(days - 1L))) {
            series.get(p.bank() + p.currency()).points().add(new FxPoint(p.date(), p.sellingTt()));
        }
        Map<String, ImportTreasuryDtos.FxFailure> failures = new LinkedHashMap<>();
        failures.put("KBANK", null);
        failures.put("UOB", null);
        failures.putAll(repo.lastFxFailures());
        return new FxRatesResponse(repo.fxLatestUpTo(today), List.copyOf(series.values()), failures, readers.stream().map(BankReader::bank).toList());
    }

    /** Sane range first (buying and selling each 10 to 100 baht), then 10 percent of the newest row in the 7 days before. */
    private void checkBand(String bank, String currency, BigDecimal buying, BigDecimal selling, LocalDate upTo) {
        if (!inRange(buying) || !inRange(selling)) {
            throw new BandException("อัตรา " + currency + " ต้องอยู่ระหว่าง 10 ถึง 100 บาท กรุณาตรวจตัวเลข");
        }
        var last = repo.lastFxUpTo(bank, currency, upTo.minusDays(7), upTo);
        if (last.isPresent() && (outside(selling, last.get().sellingTt()) || outside(buying, last.get().buyingTt()))) {
            throw new BandException("อัตรา " + currency + " ต่างจากอัตราล่าสุด (" + last.get().rateDate() + ") เกิน 10% กรุณาตรวจตัวเลข");
        }
    }

    private static boolean inRange(BigDecimal v) {
        return v.compareTo(BigDecimal.TEN) >= 0 && v.compareTo(new BigDecimal("100")) <= 0;
    }

    private static boolean outside(BigDecimal value, BigDecimal reference) {
        return value.subtract(reference).abs().compareTo(reference.multiply(BAND)) > 0;
    }

    private static BigDecimal scale(BigDecimal v) {
        return v.setScale(6, RoundingMode.HALF_UP);
    }

    private static void requireRead(UserPrincipal actor) {
        if (!ImportTreasuryPolicy.canRead(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, DENIED);
        }
    }

    private static void requireWrite(UserPrincipal actor) {
        if (!ImportTreasuryPolicy.canWrite(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, DENIED);
        }
    }

    /** A rate refused by the sane band; the message is shown to the user. */
    private static class BandException extends RuntimeException {
        BandException(String message) {
            super(message);
        }
    }
}
