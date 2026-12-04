package th.co.glr.hr.creditnote;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.math.BigDecimal;
import java.time.ZoneId;
import java.util.Base64;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.web.util.HtmlUtils;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.ChromiumPdfPrinter;
import th.co.glr.hr.common.PdfDocumentWriter;
import th.co.glr.hr.common.ThaiText;

/**
 * ใบลดหนี้ as one A4 HTML page printed by headless Chromium (which shapes Thai correctly): reference invoice, lines,
 * original / corrected value, difference, VAT, reason, signatures.
 */
final class CreditNotePdfRenderer {
    private CreditNotePdfRenderer() {}

    static byte[] render(CreditNoteDto note) {
        if (!ChromiumPdfPrinter.isAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "ระบบสร้าง PDF ยังไม่พร้อม กรุณาลองใหม่");
        }
        return ChromiumPdfPrinter.print(html(note));
    }

    static String html(CreditNoteDto note) {
        StringBuilder rows = new StringBuilder();
        for (CreditNoteDto.CreditLine line : note.lines()) {
            rows.append("<tr><td>").append(esc(line.description())).append("</td><td class=n>")
                .append(line.quantity().stripTrailingZeros().toPlainString()).append(' ').append(esc(line.unit()))
                .append("</td><td class=n>").append(line.unitPrice().stripTrailingZeros().scale() > 2
                    ? line.unitPrice().stripTrailingZeros().toPlainString() : ThaiText.money(line.unitPrice()))
                .append("</td><td class=n>").append(ThaiText.money(line.amount())).append("</td></tr>");
        }
        StringBuilder totals = new StringBuilder();
        if (note.invoiceAmount() != null) {
            total(totals, "มูลค่าตามเอกสารเดิม", note.invoiceAmount());
            total(totals, "มูลค่าที่ถูกต้อง", note.invoiceAmount().subtract(note.totalAmount()));
        }
        total(totals, "ผลต่าง (ก่อนภาษี)", note.netAmount());
        total(totals, "ภาษีมูลค่าเพิ่ม", note.vatAmount());
        total(totals, "<b>รวมยอดลดหนี้</b>", note.totalAmount());
        String reason = switch (note.reasonCode()) {
            case "SHORT" -> "สินค้าขาด";
            case "DAMAGED" -> "สินค้าเสียหาย";
            default -> "อื่น ๆ";
        };
        return "<!doctype html><html lang=th><head><meta charset=utf-8><style>"
            + font(PdfDocumentWriter.FONT_REGULAR, 400) + font(PdfDocumentWriter.FONT_BOLD, 700)
            + "@page{size:A4;margin:18mm}body{font-family:CN,sans-serif;font-size:11pt;margin:0}"
            + "h1{text-align:center;font-size:18pt}table{width:100%;border-collapse:collapse;margin-top:12px}"
            + "th,td{padding:4px 0;text-align:left;vertical-align:top}thead tr{border-block:1px solid #000}"
            + "tbody{border-bottom:1px solid #000}.n{text-align:right;white-space:nowrap;padding-left:12px}"
            + ".sign{display:flex;justify-content:space-between;margin-top:60px}</style></head><body>"
            + "<b>บริษัท จี แอล แอนด์ อาร์ แทปส์ แอนด์ ไทลส์ จำกัด</b><h1>ใบลดหนี้ (CREDIT NOTE)</h1>"
            + ("CANCELLED".equals(note.status()) ? "<h1>ยกเลิกแล้ว</h1>" : "")
            + "<div>เลขที่ " + esc(note.docNumber()) + " &emsp; วันที่ "
            + ThaiText.date(note.createdAt().atZone(ZoneId.of("Asia/Bangkok")).toLocalDate())
            + " &emsp; งาน " + esc(note.ticketCode()) + "</div><div>ลูกค้า: " + esc(note.customerName())
            + (note.customerTaxId() == null ? "" : " &emsp; เลขประจำตัวผู้เสียภาษี " + esc(note.customerTaxId()))
            + "</div><div>" + esc(note.customerAddress()) + "</div><div>อ้างถึงใบแจ้งหนี้ / ใบกำกับภาษีเลขที่ "
            + esc(note.invoiceNumber()) + "</div><table><thead><tr><th>รายการ</th><th class=n>จำนวน</th>"
            + "<th class=n>ราคา/หน่วย</th><th class=n>จำนวนเงิน</th></tr></thead><tbody>" + rows + "</tbody></table>"
            + "<table>" + totals + "</table><p>สาเหตุการลดหนี้: " + reason + " — " + esc(note.reasonText()) + "</p>"
            + "<div class=sign><span>ผู้จัดทำ " + esc(note.createdByName())
            + "</span><span>ผู้รับเอกสาร ..............................</span></div></body></html>";
    }

    private static void total(StringBuilder out, String label, BigDecimal value) {
        out.append("<tr><td class=n style='width:100%'>").append(label).append("</td><td class=n>")
            .append(ThaiText.money(value)).append("</td></tr>");
    }

    private static String font(String resource, int weight) {
        try (InputStream in = new ClassPathResource(resource).getInputStream()) {
            return "@font-face{font-family:CN;font-weight:" + weight + ";src:url(data:font/ttf;base64,"
                + Base64.getEncoder().encodeToString(in.readAllBytes()) + ")}";
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String esc(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value, "UTF-8");
    }
}
