package th.co.glr.hr;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;
import org.springframework.boot.security.autoconfigure.UserDetailsServiceAutoConfiguration;
import org.springframework.scheduling.annotation.EnableAsync;

// @EnableScheduling lives in SchedulingConfig (@Profile("!test")) so scheduled workers do not run in
// @SpringBootTest contexts and race integration tests sharing the same database.
// Sign-in is our own (SessionContext). Without the exclude, Spring makes up a user nobody can use and writes its
// password to the log as a warning at every start, which hr.app_event would keep and show.
@SpringBootApplication(exclude = UserDetailsServiceAutoConfiguration.class)
@ConfigurationPropertiesScan
@EnableAsync
public class HrBackendApplication {
    public static void main(String[] args) {
        SpringApplication.run(HrBackendApplication.class, args);
    }
}
