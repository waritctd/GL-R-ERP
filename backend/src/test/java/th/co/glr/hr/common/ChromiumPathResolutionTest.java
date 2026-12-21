package th.co.glr.hr.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The image's Chromium path is a deploy-time fact, and getting it wrong is silent until a PDF is requested.
 * These need no browser and always run. */
class ChromiumPathResolutionTest {

    /** The shape of Ubuntu's chromium-browser transitional package. */
    private static final String SHIM = """
        #!/bin/sh
        if ! [ -x /snap/bin/chromium ]; then
            echo "Command '$0' requires the chromium snap to be installed." >&2
            exit 1
        fi
        exec /snap/bin/chromium "$@"
        """;

    @TempDir
    Path dir;

    private String file(String name, String content) throws IOException {
        return Files.writeString(dir.resolve(name), content).toString();
    }

    private String resolve(String envPath, String... candidates) {
        return ChromiumPdfPrinter.resolveChromiumPath(envPath, List.of(candidates), dir.resolve("no-snap").toFile());
    }

    @Test
    void dockerfileChromiumPathIsOneOfTheCandidates() throws IOException {
        String envLine = Files.readAllLines(Path.of("Dockerfile")).stream()
            .filter(line -> line.startsWith("ENV CHROMIUM_PATH="))
            .findFirst()
            .orElseThrow(() -> new AssertionError("Dockerfile no longer sets CHROMIUM_PATH"));
        assertThat(ChromiumPdfPrinter.SYSTEM_CHROMIUM_CANDIDATES)
            .as("Dockerfile's CHROMIUM_PATH must be a path the resolver also knows about")
            .contains(envLine.substring("ENV CHROMIUM_PATH=".length()).trim());
    }

    @Test
    void skipsASnapShimAndTakesTheNextRealBrowser() throws IOException {
        String shim = file("chromium-browser", SHIM);
        // Google Chrome's own launcher is a shell script too, and must not be mistaken for the shim.
        String chrome = file("google-chrome-stable", "#!/bin/bash\nexec -a \"$0\" \"$HERE/chrome\" \"$@\"\n");

        assertThat(resolve(shim, shim, chrome)).isEqualTo(new File(chrome).getAbsolutePath());
    }

    @Test
    void resolvesNothingWhenOnlyShimsExist() throws IOException {
        String shim = file("chromium-browser", SHIM);

        assertThat(resolve(null, shim)).isNull();
    }

    @Test
    void keepsTheShimWhenTheSnapItLaunchesIsInstalled() throws IOException {
        String shim = file("chromium-browser", SHIM);
        File snap = new File(file("snap-chromium", ""));

        assertThat(ChromiumPdfPrinter.resolveChromiumPath(null, List.of(shim), snap))
            .isEqualTo(new File(shim).getAbsolutePath());
    }
}
