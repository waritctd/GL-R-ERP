package th.co.glr.hr.common;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;

// Converts Office documents (XLS/XLSX) to PDF by shelling out to LibreOffice. The --env:UserInstallation flag
// points LibreOffice's user-profile scratch space to a temp dir so this works even when running as a service
// account with no home directory.
public final class LibreOfficePdfConverter {

    private static final List<String> SOFFICE_CANDIDATES = List.of(
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        "/opt/homebrew/bin/soffice",
        "/usr/local/bin/soffice",
        "/usr/bin/soffice"
    );

    static final String BUSY_MESSAGE = "ระบบกำลังสร้าง PDF หลายรายการ กรุณาลองใหม่อีกครั้งในอีกสักครู่";
    static final String TIMEOUT_MESSAGE = "สร้าง PDF ใช้เวลานานเกินไป กรุณาลองใหม่อีกครั้ง";

    private static final Logger log = LoggerFactory.getLogger(LibreOfficePdfConverter.class);

    // The server has 2 CPUs, shared with the database and the web requests, so one soffice runs at a time. Rendering
    // often happens inside a transaction, so a waiting caller holds a database connection: the queue is kept short.
    // Wait plus run stays under the proxies in front (Cloudflare about 100 s, nginx 120 s), so the user gets our message.
    private static final Engine SHARED = new Engine(
        1, 4, Duration.ofSeconds(15), Duration.ofSeconds(60),
        Path.of(System.getProperty("java.io.tmpdir"), "glr-lo-profile-" + ProcessHandle.current().pid()));

    // ExportBookmarks=false: otherwise LibreOffice writes the sheet name as a PDF outline plus /PageMode /UseOutlines,
    // so Acrobat opens a Bookmarks panel with one "Update" entry. JSON filter options need LibreOffice >= 7.4.
    private static final String PDF_FILTER =
        "pdf:calc_pdf_Export:{\"ExportBookmarks\":{\"type\":\"boolean\",\"value\":\"false\"}}";

    private LibreOfficePdfConverter() {}

    /** Whether a usable LibreOffice soffice binary is present. Lets tests and callers gate the PDF-conversion path
     * (which shells out to LibreOffice) the same way the repo gates Testcontainers tests on Docker availability,
     * so environments without LibreOffice skip rather than fail. */
    public static boolean isAvailable() {
        return findSoffice() != null;
    }

    /** Throws TryAgainException (503, Thai) when too many conversions are queued or one runs too long. */
    public static byte[] convert(byte[] xlsBytes) {
        String soffice = findSoffice();
        if (soffice == null) {
            throw new IllegalStateException(
                "LibreOffice not found. Install it: brew install --cask libreoffice  (macOS)" +
                " or  apt-get install -y libreoffice-calc  (Ubuntu/Docker)");
        }
        return SHARED.convert(List.of(soffice), xlsBytes);
    }

    /** The server is too busy to make this PDF now; the same request can simply be repeated. */
    public static final class TryAgainException extends ApiException {
        TryAgainException(String message) {
            super(HttpStatus.SERVICE_UNAVAILABLE, message);
        }
    }

    /** The limits around soffice. Package-private so tests can run it against a fake process. */
    static final class Engine {
        // Each running conversion takes one of these profile directories: LibreOffice cannot share a profile.
        private final BlockingQueue<Path> profiles;
        private final AtomicInteger waiting = new AtomicInteger();
        private final int maxWaiting;
        private final Duration waitTimeout;
        private final Duration runTimeout;

        Engine(int concurrency, int maxWaiting, Duration waitTimeout, Duration runTimeout, Path profileBase) {
            this.profiles = new ArrayBlockingQueue<>(concurrency, true);
            for (int i = 0; i < concurrency; i++) {
                profiles.add(Path.of(profileBase + "-" + i));
            }
            this.maxWaiting = maxWaiting;
            this.waitTimeout = waitTimeout;
            this.runTimeout = runTimeout;
        }

        byte[] convert(List<String> soffice, byte[] xlsBytes) {
            Path profile = acquire();
            try {
                return run(soffice, profile, xlsBytes);
            } finally {
                profiles.add(profile);
            }
        }

        private Path acquire() {
            try {
                Path free = profiles.poll(0, TimeUnit.MILLISECONDS);
                if (free != null) return free;
                if (waiting.incrementAndGet() <= maxWaiting) {
                    try {
                        free = profiles.poll(waitTimeout.toMillis(), TimeUnit.MILLISECONDS);
                    } finally {
                        waiting.decrementAndGet();
                    }
                } else {
                    waiting.decrementAndGet();
                }
                if (free != null) return free;
                log.warn("PDF conversion refused: LibreOffice is busy");
                throw new TryAgainException(BUSY_MESSAGE);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new TryAgainException(BUSY_MESSAGE);
            }
        }

        private byte[] run(List<String> soffice, Path profile, byte[] xlsBytes) {
            Path tmpXls = null;
            Path pdfPath = null;
            Path output = null;
            Process proc = null;
            try {
                tmpXls = Files.createTempFile("glr-doc-", ".xls");
                Files.write(tmpXls, xlsBytes);
                // A file, not a pipe: reading a pipe to its end blocks for as long as a hung process holds it open.
                output = Files.createTempFile("glr-lo-", ".log");

                Path outDir = tmpXls.getParent();
                List<String> command = new ArrayList<>(soffice);
                command.addAll(List.of(
                    "--headless",
                    "--nofirststartwizard",
                    "--norestore",
                    "-env:UserInstallation=" + profile.toUri(),
                    "--convert-to", PDF_FILTER,
                    "--outdir", outDir.toAbsolutePath().toString(),
                    tmpXls.toAbsolutePath().toString()));
                String xlsName = tmpXls.getFileName().toString();
                pdfPath = outDir.resolve(xlsName.substring(0, xlsName.lastIndexOf('.')) + ".pdf");

                proc = new ProcessBuilder(command)
                    .redirectErrorStream(true)
                    .redirectOutput(output.toFile())
                    .start();
                if (!proc.waitFor(runTimeout.toMillis(), TimeUnit.MILLISECONDS)) {
                    log.error("LibreOffice timed out after {} s and was killed", runTimeout.toSeconds());
                    throw new TryAgainException(TIMEOUT_MESSAGE);
                }
                if (proc.exitValue() != 0) {
                    throw new RuntimeException(
                        "LibreOffice exited " + proc.exitValue() + ": " + readOutput(output));
                }

                // LibreOffice exits 0 even when it could not load the source at all — it prints "Error: source file
                // could not be loaded" and returns success. The exit-code check above therefore passes, and without this
                // guard the next line fails with a bare NoSuchFileException that reads like a disk problem.
                if (!Files.exists(pdfPath)) {
                    throw new IllegalStateException(
                        "LibreOffice exited 0 but produced no PDF at " + pdfPath + ". It almost"
                            + " always means the spreadsheet import filter is missing — install the"
                            + " Calc subset, not just the core: apt-get install -y libreoffice-calc."
                            + " soffice said: " + readOutput(output));
                }
                return PdfThaiTextLayerRepair.repair(Files.readAllBytes(pdfPath));
            } catch (RuntimeException e) {
                throw e;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new TryAgainException(BUSY_MESSAGE);
            } catch (Exception e) {
                throw new RuntimeException("XLS→PDF conversion failed: " + e.getMessage(), e);
            } finally {
                if (proc != null && proc.isAlive()) {
                    // Timed out or interrupted. A killed LibreOffice can leave its profile locked or half written, so the
                    // next run makes a new one.
                    killTree(proc);
                    deleteRecursively(profile);
                }
                silentDelete(tmpXls);
                silentDelete(pdfPath);
                silentDelete(output);
            }
        }
    }

    /** soffice is a launcher that starts the real program as a child, so killing it alone leaves that child running. */
    private static void killTree(Process proc) {
        // Listed before the parent dies: afterwards they are no longer its descendants.
        List<ProcessHandle> children = proc.descendants().toList();
        proc.destroyForcibly();
        children.forEach(ProcessHandle::destroyForcibly);
        for (ProcessHandle handle : Stream.concat(Stream.of(proc.toHandle()), children.stream()).toList()) {
            try {
                handle.onExit().get(5, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            } catch (Exception e) {
                log.warn("A LibreOffice process did not exit after being killed: {}", handle.pid());
            }
        }
    }

    private static String readOutput(Path output) throws IOException {
        // Lenient decoding: soffice writes in the platform's encoding, and a bad byte must not hide the error.
        return new String(Files.readAllBytes(output)).trim();
    }

    private static void deleteRecursively(Path dir) {
        try (Stream<Path> paths = Files.walk(dir)) {
            paths.sorted(Comparator.reverseOrder()).forEach(LibreOfficePdfConverter::silentDelete);
        } catch (IOException ignored) {
            // nothing there, or it vanished while being listed
        }
    }

    private static String findSoffice() {
        for (String candidate : SOFFICE_CANDIDATES) {
            if (new File(candidate).isFile()) return candidate;
        }
        // Fall back to PATH lookup
        try {
            Process which = new ProcessBuilder("which", "soffice")
                .redirectErrorStream(true).start();
            String path = new String(which.getInputStream().readAllBytes()).trim();
            which.waitFor();
            if (!path.isEmpty() && new File(path).isFile()) return path;
        } catch (Exception ignored) {}
        return null;
    }

    private static void silentDelete(Path p) {
        if (p != null) {
            try { Files.deleteIfExists(p); } catch (Exception ignored) {}
        }
    }
}
