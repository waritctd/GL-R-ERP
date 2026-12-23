package th.co.glr.hr.pricing;

import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;

@RestController
@RequestMapping("/api/fx-rates")
public class FxRateController {
    private static final Set<String> CEO_ROLES = Set.of("ceo");

    /**
     * Read gate: the owner-ruled audience is {@code ceo}, {@code import}, {@code sales} and {@code
     * sales_manager}. NOT opened to every authenticated session: the owner's words were "should
     * only be to sale", and this set is the whole of the rulings.
     *
     * <p>{@code sales} reads it because a rep who picks a catalog item needs the FX rate to convert
     * its price to THB, and every catalog row is EUR or USD — there are no THB rows at all — so
     * gating the rate to the costing audience would block the one role it exists for. {@code
     * sales_manager} reads it because the deal page converts SM's foreign-currency prices to THB.
     * The widening is justified by what an FX rate DISCLOSES, not by any one feature that asks for
     * it: a rate only converts a number already visible to this caller. Re-narrowing it is an
     * owner decision, not a tidy-up.
     *
     * <p>{@code /api/catalog/prices} is open to any authenticated user, and an FX rate on its own
     * reveals nothing about landed cost or margin. It does NOT relax {@link PriceCalcConfigController}, whose {@code marginPct},
     * {@code importDutyPct} and landed-cost components stay gated to {@code RAW_COSTING_ROLES}
     * exactly as before; this rate alone cannot reconstruct that policy. Writes stay CEO-only.
     *
     * <p>{@code marginPct} (ส่วนเผื่อ) IS costing policy, so {@link #list} blanks it for sales: only
     * {@link #MARGIN_READ_ROLES}, who already read whole costings, see it.
     *
     * <p>If a test pinning this set fails, someone has re-narrowed or re-widened the gate: reopen
     * the ruling with the owner rather than editing the test to match the code.
     */
    private static final Set<String> READ_ROLES = Set.of("ceo", "import", "sales", "sales_manager");

    /** Same audience as {@code PricingCostingService.RAW_COSTING_ROLES}, whose costing rows carry the margin too. */
    private static final Set<String> MARGIN_READ_ROLES = Set.of("ceo", "import");

    private final FxRateRepository fxRates;
    private final SessionContext sessions;
    private final BotFxFetchService botFx;

    public FxRateController(FxRateRepository fxRates, SessionContext sessions, BotFxFetchService botFx) {
        this.fxRates  = fxRates;
        this.sessions = sessions;
        this.botFx    = botFx;
    }

    /** Read is gated to {@link #READ_ROLES} — see that field for the ruling and its scope. */
    @GetMapping
    Map<String, List<FxRateDto>> list(HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        requireReadRole(user);
        List<FxRateDto> rates = fxRates.findAll();
        return Map.of("fxRates", MARGIN_READ_ROLES.contains(user.role())
            ? rates : rates.stream().map(FxRateDto::withoutMargin).toList());
    }

    @PutMapping("/{currency}")
    Map<String, FxRateDto> upsert(
        @PathVariable String currency,
        @Valid @RequestBody UpsertFxRateRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        requireCeoRole(user);
        FxRateDto result = fxRates.upsert(
            currency.toUpperCase(),
            request.rateToThb(),
            request.effectiveDate(),
            user.id());
        return Map.of("fxRate", result);
    }

    /** Sets the ส่วนเผื่อ added to a currency's BOT rate for landed cost. CEO-only. */
    @PutMapping("/{currency}/margin")
    Map<String, FxRateDto> updateMargin(
        @PathVariable String currency,
        @Valid @RequestBody UpdateFxMarginRequest request,
        HttpSession session
    ) {
        UserPrincipal user = sessions.requireUser(session);
        requireCeoRole(user);
        String code = currency.toUpperCase();
        if ("THB".equals(code)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "เงินบาทไม่ต้องตั้งส่วนเผื่อ");
        }
        return Map.of("fxRate", fxRates.updateMargin(code, request.marginPct(), user.id())
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ยังไม่มีอัตราแลกเปลี่ยนสำหรับสกุลเงิน " + code)));
    }

    /** Trigger the BOT FX fetch on demand instead of waiting for the 18:00 schedule. CEO-only, the same gate as
     * #upsert — this WRITES rates (via BotFxFetchService.fetchNow). */
    @PostMapping("/fetch-now")
    Map<String, BotFxFetchService.FxFetchResult> fetchNow(HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        requireCeoRole(user);
        return Map.of("result", botFx.fetchNow());
    }

    private void requireCeoRole(UserPrincipal user) {
        if (!CEO_ROLES.contains(user.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะ CEO เท่านั้น");
        }
    }

    private void requireReadRole(UserPrincipal user) {
        if (!READ_ROLES.contains(user.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะ CEO ฝ่ายจัดซื้อต่างประเทศ และฝ่ายขายเท่านั้น");
        }
    }
}
