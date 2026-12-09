package th.co.glr.hr.importtreasury;

import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Reads the public UOB rate board (spec 0016 T5). The only class that knows the page: if UOB changes it, this parse
 * fails loudly, nothing is stored, and import types the rate. KBank has no reader on purpose (its page refuses non
 * browser clients and the spec rules out getting around that).
 */
@Component
public class UobFxReader implements FxRateService.BankReader {
    private static final Pattern ROW = Pattern.compile("<p class=\"fx-code\">\\s*(USD|EUR)\\s*</p>(.*?)</tr>", Pattern.DOTALL);
    private static final Pattern CELL = Pattern.compile("<td class=\"[^\"]*text-end[^\"]*\">\\s*([0-9][0-9,]*\\.?[0-9]*)\\s*</td>");
    private static final Pattern DATE = Pattern.compile("rateDateIso:\\s*'(\\d{4}-\\d{2}-\\d{2})'");

    private final String url;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();

    public UobFxReader(@Value("${app.import-treasury.fx.uob-url:https://ereport.uob.co.th/UOBWebFrontService/Exchange/FxRateEnNew.jsp?flags=LastFx}") String url) {
        this.url = url;
    }

    @Override
    public String bank() {
        return "UOB";
    }

    @Override
    public List<FxRateService.Quote> read() throws IOException, InterruptedException {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(15))
            .header("User-Agent", "GLR-ERP-rate-reader").GET().build();
        HttpResponse<byte[]> res = http.send(req, HttpResponse.BodyHandlers.ofByteArray());
        if (res.statusCode() != 200) {
            throw new IllegalStateException("UOB ตอบกลับ HTTP " + res.statusCode());
        }
        // The page is TIS-620; the numbers are ASCII, so a single byte charset reads them intact.
        return parse(new String(res.body(), StandardCharsets.ISO_8859_1));
    }

    static List<FxRateService.Quote> parse(String html) {
        Matcher d = DATE.matcher(html);
        if (!d.find()) {
            throw new IllegalStateException("ไม่พบวันที่ของอัตราในหน้า UOB");
        }
        LocalDate date = LocalDate.parse(d.group(1));
        List<FxRateService.Quote> out = new ArrayList<>();
        Matcher row = ROW.matcher(html);
        while (row.find()) {
            String code = row.group(1);
            if (out.stream().anyMatch(q -> q.currency().equals(code))) {
                continue; // the first row of a code is the main one
            }
            List<BigDecimal> n = new ArrayList<>();
            Matcher c = CELL.matcher(row.group(2));
            while (c.find() && n.size() < 3) {
                n.add(new BigDecimal(c.group(1).replace(",", "")));
            }
            if (n.size() < 3) {
                throw new IllegalStateException("อ่านอัตรา " + code + " จากหน้า UOB ไม่ครบ");
            }
            out.add(new FxRateService.Quote(code, n.get(1), n.get(2), date));
        }
        for (String code : List.of("USD", "EUR")) {
            if (out.stream().noneMatch(q -> q.currency().equals(code))) {
                throw new IllegalStateException("ไม่พบอัตรา " + code + " ในหน้า UOB");
            }
        }
        return out;
    }
}
