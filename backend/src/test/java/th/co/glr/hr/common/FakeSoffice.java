package th.co.glr.hr.common;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

/** Stands in for soffice in LibreOfficePdfConverterTest: a real process, started the way soffice is. The input file
 * says what to do. "%PDF..." is copied to the output. "HANG <file>" starts a child, writes its pid to that file and
 * sleeps, as a stuck soffice does with its output still open. "WAIT <file>" creates that file, then waits for it to be
 * deleted before failing. */
public final class FakeSoffice {

    public static void main(String[] args) throws Exception {
        if (args[0].equals("sleep")) {
            Thread.sleep(600_000);
            return;
        }
        List<String> arguments = List.of(args);
        Path input = Path.of(args[args.length - 1]);
        Path outDir = Path.of(arguments.get(arguments.indexOf("--outdir") + 1));
        String profile = arguments.stream().filter(a -> a.startsWith("-env:UserInstallation=")).findFirst()
            .orElseThrow().substring("-env:UserInstallation=".length());

        // Two runs on one profile at the same time is exactly what LibreOffice cannot do.
        Path profileDir = Files.createDirectories(Path.of(java.net.URI.create(profile)));
        Path lock = Files.createFile(profileDir.resolve("in-use"));

        byte[] bytes = Files.readAllBytes(input);
        String text = new String(bytes, StandardCharsets.ISO_8859_1);
        if (text.startsWith("HANG ")) {
            Process child = new ProcessBuilder(ProcessHandle.current().info().command().orElseThrow(),
                "-cp", System.getProperty("java.class.path"), FakeSoffice.class.getName(), "sleep")
                .inheritIO().start();
            Files.writeString(Path.of(text.substring(5)), Long.toString(child.pid()));
            Thread.sleep(600_000);
        }
        if (text.startsWith("WAIT ")) {
            Path marker = Files.createFile(Path.of(text.substring(5)));
            while (Files.exists(marker)) Thread.sleep(50);
            Files.delete(lock);
            System.exit(3);
        }
        Thread.sleep(200);
        String name = input.getFileName().toString();
        Files.write(outDir.resolve(name.substring(0, name.lastIndexOf('.')) + ".pdf"), bytes);
        Files.delete(lock);
    }
}
