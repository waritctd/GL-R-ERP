package th.co.glr.hr.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.TimeZone;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.autoconfigure.AutoConfigurations;
import org.springframework.boot.test.context.runner.WebApplicationContextRunner;
import org.springframework.boot.validation.autoconfigure.ValidationAutoConfiguration;
import org.springframework.boot.webmvc.autoconfigure.WebMvcAutoConfiguration;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.validation.BeanPropertyBindingResult;
import org.springframework.validation.Validator;
import th.co.glr.hr.config.ValidationConfig;
import th.co.glr.hr.deposit.DepositNoticeRepository;
import th.co.glr.hr.ticket.TicketRepository;

/** The server runs in UTC; business "now" is Bangkok's. */
class BangkokNowTest {
    /** 01:30 on 1 January 2027 in Bangkok, still 2026 in UTC. */
    private static final Clock NEW_YEAR = Clock.fixed(Instant.parse("2026-12-31T18:30:00Z"), ZoneOffset.UTC);

    private final NamedParameterJdbcTemplate jdbc = mock(NamedParameterJdbcTemplate.class);
    private TimeZone previous;

    @BeforeEach
    void serverInUtc() {
        previous = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
    }

    @AfterEach
    void restoreZone() {
        TimeZone.setDefault(previous);
    }

    @Test
    void documentNumberTakesTheBangkokYear() {
        TicketRepository tickets = new TicketRepository(jdbc);
        ReflectionTestUtils.setField(tickets, "clock", NEW_YEAR);
        when(jdbc.queryForObject(anyString(), anyMap(), eq(Long.class))).thenReturn(7L);

        assertThat(tickets.nextTicketCode()).isEqualTo("DL-2027-0007");
    }

    @Test
    void depositNoticeIsDatedAndNumberedOnTheBangkokDay() {
        DepositNoticeRepository notices = new DepositNoticeRepository(jdbc);
        ReflectionTestUtils.setField(notices, "clock", NEW_YEAR);
        when(jdbc.queryForObject(anyString(), anyMap(), eq(Integer.class))).thenReturn(1);
        ArgumentCaptor<MapSqlParameterSource> params = ArgumentCaptor.forClass(MapSqlParameterSource.class);
        when(jdbc.update(anyString(), any(MapSqlParameterSource.class))).thenReturn(1);

        assertThat(notices.issue(1L, 2L, "actor", null)).contains("GLRD70001");

        verify(jdbc).update(anyString(), params.capture());
        assertThat(params.getValue().getValue("today")).isEqualTo(LocalDate.of(2027, 1, 1));
    }

    /** Validates through {@code mvcValidator}, the validator Spring MVC applies to {@code @Valid} request bodies. */
    @Test
    void pastOrPresentIsJudgedOnTheBangkokCalendar() {
        new WebApplicationContextRunner()
            .withConfiguration(AutoConfigurations.of(ValidationAutoConfiguration.class, WebMvcAutoConfiguration.class))
            .withUserConfiguration(ValidationConfig.class)
            .run(context -> {
                ZoneProbeForm form = new ZoneProbeForm("x");
                context.getBean("mvcValidator", Validator.class)
                    .validate(form, new BeanPropertyBindingResult(form, "form"));

                assertThat(ZoneProbe.seen).isEqualTo(ZoneId.of("Asia/Bangkok"));
            });
    }

    record ZoneProbeForm(@ZoneProbed String value) {}

    @Retention(RetentionPolicy.RUNTIME)
    @Target(ElementType.FIELD)
    @Constraint(validatedBy = ZoneProbe.class)
    @interface ZoneProbed {
        String message() default "";
        Class<?>[] groups() default {};
        Class<? extends Payload>[] payload() default {};
    }

    /** Records the zone of the clock that {@code @Past} and friends would read. */
    public static class ZoneProbe implements ConstraintValidator<ZoneProbed, String> {
        static ZoneId seen;

        @Override
        public boolean isValid(String value, ConstraintValidatorContext context) {
            seen = context.getClockProvider().getClock().getZone();
            return true;
        }
    }
}
