package th.co.glr.hr.activity;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/** message_pattern and stack_frames leave the office (ops/onprem/ship-events.sh), so they must never hold a value. */
class DatabaseLogAppenderTest {

    private static final String SECRET = "salary 54321";

    private final AppEventBuffer buffer = new AppEventBuffer();
    private final Logger logger = loggerWritingTo(buffer);

    @Test
    void keepsTheTemplateAndTheFramesButNoValuesAndNoExceptionMessages() {
        Exception cause = new IllegalArgumentException("cause " + SECRET);
        logger.error("Could not pay {}", SECRET, new IllegalStateException("outer " + SECRET, cause));

        AppEvent event = onlyEvent();
        assertThat(event.message()).isEqualTo("Could not pay " + SECRET);
        assertThat(event.messagePattern()).isEqualTo("Could not pay {}");
        assertThat(event.stackFrames())
            .startsWith(getClass().getName() + ".keepsTheTemplate")
            .contains("\nCaused by: java.lang.IllegalArgumentException\n" + getClass().getName())
            .doesNotContain(SECRET)
            .hasSizeLessThanOrEqualTo(6_001);
    }

    /** Spring and Tomcat build the whole text before they log it, exception message included, so their "template" is
     * not one. Reflection stands in for them: the call does not come from a class of ours. */
    @Test
    void keepsNoTemplateWhenTheLogCallIsNotInOurOwnCode() throws ReflectiveOperationException {
        Logger.class.getMethod("warn", String.class).invoke(logger, "Resolved [rejected value: " + SECRET + "]");

        AppEvent event = onlyEvent();
        assertThat(event.message()).contains(SECRET);
        assertThat(event.messagePattern()).isNull();
    }

    /** The other half of the rule above: our own templates are trusted, so each one must be a plain string literal. */
    @Test
    void everyWarnAndErrorInOurCodeLogsALiteralTemplate() throws IOException {
        Pattern call = Pattern.compile("\\b\\w*(?:log|logger)\\s*\\.\\s*(?:warn|error)\\s*\\(", Pattern.CASE_INSENSITIVE);
        Pattern literal = Pattern.compile("\\s*(?:\"(?:[^\"\\\\]|\\\\.)*+\"\\s*(?:\\+\\s*)?)++(?=[,)])");
        List<String> bad = new ArrayList<>();
        int calls = 0;
        try (Stream<Path> files = Files.walk(Path.of("src/main/java"))) {
            for (Path file : files.filter(path -> path.toString().endsWith(".java")).toList()) {
                String source = Files.readString(file);
                Matcher found = call.matcher(source);
                while (found.find()) {
                    calls++;
                    if (!literal.matcher(source).region(found.end(), source.length()).lookingAt()) {
                        bad.add(file.getFileName() + ":" + (source.substring(0, found.start()).lines().count()));
                    }
                }
            }
        }
        assertThat(calls).isPositive();
        assertThat(bad).as("log calls that build their text instead of using {}").isEmpty();
    }

    private AppEvent onlyEvent() {
        List<AppEvent> events = new ArrayList<>();
        buffer.drainTo(events, 10);
        assertThat(events).hasSize(1);
        return events.getFirst();
    }

    private static Logger loggerWritingTo(AppEventBuffer buffer) {
        LoggerContext context = new LoggerContext();
        DatabaseLogAppender appender = new DatabaseLogAppender(buffer);
        appender.setContext(context);
        appender.start();
        Logger logger = context.getLogger("th.co.glr.hr.activity.SomeService");
        logger.addAppender(appender);
        return logger;
    }
}
