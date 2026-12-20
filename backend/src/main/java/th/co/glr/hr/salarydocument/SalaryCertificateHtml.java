package th.co.glr.hr.salarydocument;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.format.TextStyle;
import java.util.Base64;
import java.util.Locale;
import java.util.Random;
import org.springframework.core.io.ClassPathResource;
import org.springframework.web.util.HtmlUtils;
import th.co.glr.hr.common.ThaiText;

/** The A4 salary certificate as a self contained HTML page for headless Chromium (PDFBox cannot stack Thai
 * vowels and tone marks). The Thai wording is GL&R's original letter; do not reword it. */
public final class SalaryCertificateHtml {
    private static final String[] THAI_MONTHS = {
        "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
        "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
    };
    private static final String[] ONES = {
        "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
        "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"
    };
    private static final String[] TENS = {
        "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"
    };

    private SalaryCertificateHtml() {}

    public static String render(SalaryCertificateData data, SalarySignatory signatory, byte[] logo) {
        boolean en = "en".equals(data.lang());
        String signature = signatory.signature()
            .map(bytes -> "<img class=\"sig\" alt=\"\" src=\"" + png(bytes) + "\">")
            .orElse("<div class=\"nosig\"></div>");
        String logoImage = logo.length == 0 ? "" : "<img alt=\"\" src=\"" + png(logo) + "\">";
        return "<!doctype html><html lang=\"" + (en ? "en" : "th") + "\"><head><meta charset=\"utf-8\"><style>"
            + fontFace(400, "fonts/Sarabun-Regular.ttf") + fontFace(700, "fonts/Sarabun-Bold.ttf")
            + "@page{size:A4;margin:0}body{margin:0;font-family:Sarabun,sans-serif;color:#111}"
            + ".page{width:210mm;height:296mm;box-sizing:border-box;padding:40px 52px;"
            + "font-size:16px;line-height:1.8;overflow:hidden}"
            + ".head{display:flex;gap:16px;align-items:center;color:#2e7ca8}.head img{width:112px}"
            + ".co{font-size:20px;font-weight:700;line-height:1.3;border-bottom:1px solid #2e7ca8;padding-bottom:3px}"
            + ".addr{font-size:10.5px;line-height:1.6;color:#4b5a66;white-space:nowrap}"
            + "h1{margin:180px 0 16px;text-align:center;font-size:18px;font-weight:700}"
            + ".body{padding:0 64px 0 72px}.body p{margin:0 0 18px;text-indent:48px}"
            + ".signer{margin:32px 0 0 358px;width:250px;text-align:center;line-height:1.5}"
            + ".sig{display:block;width:210px;height:64px;object-fit:contain;margin:0 auto 8px}"
            + ".nosig{height:72px}"
            + ".stamp{display:block;width:176px;height:176px;margin:-6px 40px 0 auto;opacity:.82;"
            + "transform:rotate(-9deg)}"
            + "</style></head><body><div class=\"page\">"
            + "<div class=\"head\">" + logoImage
            + "<div><div class=\"co\">G.L.&amp;R Taps and Tiles Co.,Ltd</div>"
            + "<div class=\"addr\">201 Sukhumvit 63, Sukhumvit Rd., Klongtonnua, Wattana, Bangkok 10110 Tel : "
            + "0-2711-5995 Fax : 0-2715-0738 e-mail : info@glr.co.th</div>"
            + "<div class=\"addr\">201 สุขุมวิท 63 ถ.สุขุมวิท แขวงคลองตันเหนือ เขตวัฒนา กรุงเทพฯ 10110 "
            + "โทร. 0-2711-5995, 02-715-0743-4 โทรสาร 0-2715-0738</div></div></div>"
            + "<h1>" + (en ? "CERTIFICATE" : "หนังสือรับรอง") + "</h1>"
            + "<div class=\"body\"><p>" + esc(en ? english(data) : thai(data)) + "</p><p>" + esc(issued(data)) + "</p></div>"
            + "<div class=\"signer\">" + signature
            + "<div>" + esc(signatory.name(data.lang())) + "</div><div>" + esc(signatory.title(data.lang()))
            + "</div></div>"
            + stamp(logo)
            + "</div></body></html>";
    }

    /** The company mark drawn as a rubber stamp: two rings, the company name in both languages around them, the
     * logo in the middle, and small gaps in the ink. */
    private static String stamp(byte[] logo) {
        StringBuilder worn = new StringBuilder();
        Random random = new Random(7);
        for (int i = 0; i < 260; i++) {
            worn.append(String.format(Locale.US, "<circle cx=\"%.1f\" cy=\"%.1f\" r=\"%.2f\"/>",
                random.nextDouble() * 200, random.nextDouble() * 200, 0.3 + random.nextDouble() * 0.9));
        }
        String centre = logo.length == 0 ? ""
            : "<image href=\"" + png(logo) + "\" x=\"58\" y=\"58\" width=\"84\" height=\"84\"/>";
        return "<svg class=\"stamp\" viewBox=\"0 0 200 200\">"
            + "<defs><path id=\"top\" d=\"M 24.2 113.4 A 77 77 0 1 1 175.8 113.4\"/>"
            + "<path id=\"bottom\" d=\"M 13 100 A 87 87 0 0 0 187 100\"/>"
            + "<mask id=\"worn\"><rect width=\"200\" height=\"200\" fill=\"#fff\"/><g fill=\"#000\">" + worn
            + "</g></mask></defs><g mask=\"url(#worn)\">"
            + "<g fill=\"none\" stroke=\"#1f5f99\"><circle cx=\"100\" cy=\"100\" r=\"96\" stroke-width=\"4\"/>"
            + "<circle cx=\"100\" cy=\"100\" r=\"67\" stroke-width=\"1.8\"/></g>"
            + "<g fill=\"#1f5f99\" font-weight=\"700\" text-anchor=\"middle\">"
            + "<text font-size=\"11.8\"><textPath href=\"#top\" startOffset=\"50%\">"
            + "บริษัท จี แอล แอนด์ อาร์ แทปส์ แอนด์ ไทลส์ จำกัด</textPath></text>"
            + "<text font-size=\"11.5\"><textPath href=\"#bottom\" startOffset=\"50%\">"
            + "G.L.&amp;R. TAPS AND TILES CO.,LTD.</textPath></text>"
            + "<text x=\"23\" y=\"133\" font-size=\"13\">★</text><text x=\"177\" y=\"133\" font-size=\"13\">★</text></g>"
            + centre + "</g></svg>";
    }

    private static String issued(SalaryCertificateData data) {
        if ("en".equals(data.lang())) {
            return "Issued on " + data.issuedOn().getDayOfMonth() + " "
                + data.issuedOn().getMonth().getDisplayName(TextStyle.FULL, Locale.ENGLISH) + " "
                + data.issuedOn().getYear();
        }
        return "ออกให้ ณ วันที่ " + data.issuedOn().getDayOfMonth() + " "
            + THAI_MONTHS[data.issuedOn().getMonthValue() - 1] + " พ.ศ. " + (data.issuedOn().getYear() + 543);
    }

    private static String thai(SalaryCertificateData data) {
        String amount = money(data.salary()) + " บาท (" + ThaiText.bahtText(data.salary()) + ")";
        String salary = data.latest()
            ? " ปัจจุบันได้รับเงินเดือนๆละ " + amount
            : " ในเดือน " + THAI_MONTHS[data.month().getMonthValue() - 1] + " " + (data.month().getYear() + 543)
                + " ได้รับเงินเดือน " + amount;
        return "หนังสือรับรองฉบับนี้ออกให้ไว้เพื่อแสดงว่า " + data.fullName() + " เป็น" + data.position()
            + " ของ บริษัท จี แอล แอนด์ อาร์ แทปส์ แอนด์ ไทลส์ จำกัด"
            + (data.hireDate() == null ? "" : " เริ่มปฏิบัติงานตั้งแต่วันที่ " + data.hireDate().getDayOfMonth() + " "
                + THAI_MONTHS[data.hireDate().getMonthValue() - 1] + " พ.ศ. " + (data.hireDate().getYear() + 543))
            + salary
            + (data.commission() ? " ยังไม่รวมค่าคอมมิชชั่นจากการขาย" : "");
    }

    private static String english(SalaryCertificateData data) {
        String amount = "THB " + money(data.salary()) + " (" + bahtWords(data.salary()) + ")";
        String article = "AEIOUaeiou".indexOf(data.position().charAt(0)) >= 0 ? "an " : "a ";
        String salary = data.latest()
            ? "currently receiving a monthly salary of " + amount
            : "and received a salary of " + amount + " for "
                + data.month().getMonth().getDisplayName(TextStyle.FULL, Locale.ENGLISH) + " " + data.month().getYear();
        return "This is to certify that " + data.fullName() + " is " + article + data.position()
            + " of G.L.&R. Taps and Tiles Co., Ltd., "
            + (data.hireDate() == null ? "" : "employed since " + data.hireDate().getDayOfMonth() + " "
                + data.hireDate().getMonth().getDisplayName(TextStyle.FULL, Locale.ENGLISH) + " "
                + data.hireDate().getYear() + ", ")
            + salary
            + (data.commission() ? ", excluding sales commission" : "") + ".";
    }

    private static String money(BigDecimal value) {
        return String.format(Locale.US, "%,.2f", value.setScale(2, RoundingMode.HALF_UP));
    }

    private static String bahtWords(BigDecimal value) {
        BigDecimal scaled = value.setScale(2, RoundingMode.HALF_UP);
        long baht = scaled.longValue();
        int satang = scaled.remainder(BigDecimal.ONE).movePointRight(2).intValue();
        return words(baht) + " Baht" + (satang == 0 ? " Only" : " and " + words(satang) + " Satang");
    }

    private static String words(long number) {
        if (number == 0) {
            return "Zero";
        }
        if (number >= 1_000_000) {
            return words(number / 1_000_000) + " Million" + rest(number % 1_000_000);
        }
        if (number >= 1_000) {
            return words(number / 1_000) + " Thousand" + rest(number % 1_000);
        }
        if (number >= 100) {
            return ONES[(int) (number / 100)] + " Hundred" + rest(number % 100);
        }
        if (number >= 20) {
            return TENS[(int) (number / 10)] + (number % 10 == 0 ? "" : "-" + ONES[(int) (number % 10)]);
        }
        return ONES[(int) number];
    }

    private static String rest(long number) {
        return number == 0 ? "" : " " + words(number);
    }

    private static String esc(String value) {
        return HtmlUtils.htmlEscape(value, "UTF-8");
    }

    private static String png(byte[] bytes) {
        return "data:image/png;base64," + Base64.getEncoder().encodeToString(bytes);
    }

    private static String fontFace(int weight, String resource) {
        try (InputStream in = new ClassPathResource(resource).getInputStream()) {
            return "@font-face{font-family:'Sarabun';font-weight:" + weight + ";src:url(data:font/ttf;base64,"
                + Base64.getEncoder().encodeToString(in.readAllBytes()) + ") format('truetype')}";
        } catch (IOException e) {
            throw new IllegalStateException("Missing font " + resource, e);
        }
    }
}
