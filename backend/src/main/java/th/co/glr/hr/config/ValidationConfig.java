package th.co.glr.hr.config;

import java.time.Clock;
import java.time.ZoneId;
import org.springframework.boot.validation.autoconfigure.ValidationConfigurationCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** `@Past`, `@PastOrPresent` and friends judge "today" on the Bangkok calendar, not the server's UTC one. */
@Configuration
public class ValidationConfig {

    @Bean
    ValidationConfigurationCustomizer bangkokValidationClock() {
        Clock clock = Clock.system(ZoneId.of("Asia/Bangkok"));
        return configuration -> configuration.clockProvider(() -> clock);
    }
}
