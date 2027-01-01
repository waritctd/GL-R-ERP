package th.co.glr.hr.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayOutputStream;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The limits around soffice, run against FakeSoffice so they hold on a machine without LibreOffice. */
class LibreOfficePdfConverterTest {

    @TempDir Path tmp;

    @Test
    void aHungConversionIsKilledWithItsChildAndTheNextOneStillRuns() throws Exception {
        var engine = engine(1, 4, Duration.ofSeconds(60), Duration.ofSeconds(10));
        Path childPid = tmp.resolve("child.pid");

        long started = System.nanoTime();
        assertThatThrownBy(() -> engine.convert(fake(), bytes("HANG " + childPid)))
            .isInstanceOf(LibreOfficePdfConverter.TryAgainException.class)
            .hasMessage(LibreOfficePdfConverter.TIMEOUT_MESSAGE);

        assertThat(Duration.ofNanos(System.nanoTime() - started)).isLessThan(Duration.ofSeconds(40));
        long pid = Long.parseLong(Files.readString(childPid));
        assertThat(ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false)).isFalse();

        byte[] pdf = pdf();
        assertThat(engine.convert(fake(), pdf)).isEqualTo(pdf);
    }

    @Test
    void severalAtOnceTakeTurnsOnTheProfile() throws Exception {
        var engine = engine(1, 8, Duration.ofSeconds(90), Duration.ofSeconds(60));
        byte[] pdf = pdf();

        // FakeSoffice fails if two runs ever share the profile directory.
        try (ExecutorService pool = Executors.newFixedThreadPool(4)) {
            List<Future<byte[]>> results = new ArrayList<>();
            for (int i = 0; i < 4; i++) {
                results.add(pool.submit(() -> engine.convert(fake(), pdf)));
            }
            for (Future<byte[]> result : results) {
                assertThat(result.get()).isEqualTo(pdf);
            }
        }
    }

    @Test
    void aFullQueueIsRefusedAtOnce() throws Exception {
        var engine = engine(1, 0, Duration.ofSeconds(90), Duration.ofSeconds(60));
        Path running = tmp.resolve("running");
        CompletableFuture<byte[]> first = CompletableFuture.supplyAsync(
            () -> engine.convert(fake(), bytes("WAIT " + running)));
        while (!Files.exists(running) && !first.isDone()) {
            Thread.sleep(50);
        }

        assertThatThrownBy(() -> engine.convert(fake(), pdf()))
            .isInstanceOf(LibreOfficePdfConverter.TryAgainException.class)
            .hasMessage(LibreOfficePdfConverter.BUSY_MESSAGE);

        Files.delete(running);
        assertThatThrownBy(first::join).hasMessageContaining("LibreOffice exited 3");
    }

    private LibreOfficePdfConverter.Engine engine(int concurrency, int maxWaiting, Duration wait, Duration run) {
        return new LibreOfficePdfConverter.Engine(concurrency, maxWaiting, wait, run, tmp.resolve("profile"));
    }

    private static List<String> fake() {
        try {
            Path classes = Path.of(FakeSoffice.class.getProtectionDomain().getCodeSource().getLocation().toURI());
            return List.of(ProcessHandle.current().info().command().orElseThrow(),
                "-cp", classes.toString(), FakeSoffice.class.getName());
        } catch (URISyntaxException e) {
            throw new IllegalStateException(e);
        }
    }

    private static byte[] bytes(String text) {
        return text.getBytes(StandardCharsets.ISO_8859_1);
    }

    private static byte[] pdf() {
        try (PDDocument document = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            document.addPage(new PDPage());
            document.save(out);
            return out.toByteArray();
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
    }
}
