package th.co.glr.hr.deliveryrequest;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSDictionary;
import org.apache.pdfbox.cos.COSInteger;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSStream;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.font.PDFontFactory;
import org.junit.jupiter.api.Test;
import th.co.glr.hr.deliveryrequest.TaxInvoiceBuyerReader.Buyer;

/** Every name, code and tax id here is made up. */
public class TaxInvoiceBuyerReaderTest {
    private static final String SELLER = "บริษัท ผู้ขายสมมติ จำกัด (สำนักงานใหญ่)";
    private static final String SELLER_TAX = "เลขประจำตัวผู้เสียภาษี 0999999999999";
    private static final String COMPANY = "บริษัท ตัวอย่างก่อสร้าง จำกัด";

    @Test
    void companyWithHeadOfficeSkipsTheSellersOwnTaxId() throws IOException {
        Buyer buyer = read(SELLER, SELLER_TAX, "ใบกำกับภาษี", "ลูกค้า AB-0001", COMPANY, "99 ถนนสมมติ กรุงเทพฯ 10000",
            "เลขประจำตัวผู้เสียภาษี 0105500000001 สำนักงานใหญ่", "รวมทั้งสิ้น 1,070.00");

        assertThat(buyer).isEqualTo(new Buyer(COMPANY, "0105500000001", "สำนักงานใหญ่"));
    }

    @Test
    void numberedBranchAndSeparatedTaxIdDigits() throws IOException {
        Buyer buyer = read("ลูกค้า AB-0002", COMPANY, "99 ถนนสมมติ",
            "เลขประจำตัวผู้เสียภาษี 0-1055-00000-00-1 สาขาที่ 00002");

        assertThat(buyer).isEqualTo(new Buyer(COMPANY, "0105500000001", "สาขาที่ 00002"));
    }

    @Test
    void individualHasNoBranch() throws IOException {
        Buyer buyer = read(SELLER, SELLER_TAX, "ลูกค้า C0003", "คุณสมชาย ทดสอบ", "1 หมู่ 2 ตำบลสมมติ",
            "เลขประจำตัวผู้เสียภาษี 3100000000001");

        assertThat(buyer).isEqualTo(new Buyer("คุณสมชาย ทดสอบ", "3100000000001", null));
    }

    @Test
    void emptyTaxIdLabelGivesANameOnly() throws IOException {
        Buyer buyer = read("ลูกค้า C0004", "คุณสมหญิง ทดสอบ", "1 หมู่ 2", "เลขประจำตัวผู้เสียภาษี", SELLER_TAX);

        assertThat(buyer).isEqualTo(new Buyer("คุณสมหญิง ทดสอบ", null, null));
    }

    @Test
    void labelsAndNameWithoutToneMarksAreStillReadAndMatch() throws IOException {
        // ลูกค้า, ผู้, ใหญ่ and the name lose their marks, as an Express text layer does
        Buyer buyer = read("ลูกคา C0005", "บริษัท รุงเรืองกอสราง จำกัด", "เลขประจำตัวผูเสียภาษี 0105500000002 สำนักงานใหญ");

        assertThat(buyer.taxId()).isEqualTo("0105500000002");
        assertThat(buyer.branch()).isEqualTo("สำนักงานใหญ่");
        assertThat(buyer.matches("บริษัท รุ่งเรืองก่อสร้าง จำกัด", null)).isTrue();
    }

    @Test
    void noBuyerBlockIsEmpty() throws IOException {
        Buyer buyer = read(SELLER, SELLER_TAX, "ลูกค้าได้รับสินค้าครบถ้วนแล้ว", "ลูกค้า 1. โปรดตรวจสอบสินค้า",
            "รวมทั้งสิ้น 1,070.00");

        assertThat(buyer.isEmpty()).isTrue();
    }

    @Test
    void scannedPdfWithoutATextLayerIsEmpty() throws IOException {
        assertThat(read().isEmpty()).isTrue();
    }

    @Test
    void junkBytesAndNullAreEmpty() {
        assertThat(TaxInvoiceBuyerReader.read("not a pdf".getBytes(StandardCharsets.UTF_8)).isEmpty()).isTrue();
        assertThat(TaxInvoiceBuyerReader.read(null).isEmpty()).isTrue();
    }

    @Test
    void taxIdDecidesWhenBothSidesHaveOne() {
        Buyer buyer = new Buyer(COMPANY, "0105500000001", null);

        assertThat(buyer.matches("ชื่ออื่นทั้งหมด", " 0-1055-00000-00-1 ")).isTrue();
        assertThat(buyer.matches(COMPANY, "0105500000009")).isFalse();
    }

    @Test
    void nameIsTheFallbackAndIgnoresPrefixesBranchSpacingAndCase() {
        Buyer buyer = new Buyer("บจก. ABC  ตัว​อย่าง (สำนักงานใหญ่)", null, null);

        assertThat(buyer.matches("  บริษัท abc ตัวอย่าง จำกัด ", "0105500000001")).isTrue();
        assertThat(buyer.matches("บริษัท abc ตัวอย่าง จำกัด (สาขาที่ 00001)", null)).isTrue();
        assertThat(buyer.matches("บริษัท รายอื่น จำกัด", null)).isFalse();
        // sara am split into nikhahit + sara aa, as some text layers give it
        assertThat(new Buyer("กําไร", null, null).matches("กำไร", null)).isTrue();
    }

    @Test
    void nothingToCompareNeverWarns() {
        assertThat(new Buyer(null, null, null).matches(COMPANY, "0105500000001")).isTrue();
        assertThat(new Buyer(null, "0105500000001", null).matches(COMPANY, null)).isTrue();
        assertThat(new Buyer(COMPANY, null, null).matches(null, "0105500000001")).isTrue();
    }

    /** A one page PDF with the lines as its text layer; no lines is a page with no text, like a scan. */
    private static Buyer read(String... lines) throws IOException {
        return TaxInvoiceBuyerReader.read(pdf(lines));
    }

    /**
     * No Thai font is in git, so this uses an undrawable one byte font whose /ToUnicode map names each code's character.
     * Only the text layer matters to the reader.
     */
    public static byte[] pdf(String... lines) throws IOException {
        List<Character> chars = new ArrayList<>();
        StringBuilder content = new StringBuilder();
        int y = 800;
        for (String line : lines) {
            content.append("BT /F1 10 Tf 40 ").append(y).append(" Td <");
            for (char c : line.toCharArray()) {
                if (!chars.contains(c)) {
                    chars.add(c);
                }
                content.append(String.format("%02X", chars.indexOf(c) + 1));
            }
            content.append("> Tj ET\n");
            y -= 20;
        }
        StringBuilder cmap = new StringBuilder("/CIDInit /ProcSet findresource begin 12 dict begin begincmap "
            + "/CMapName /T def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange\n");
        for (int i = 0; i < chars.size(); i++) {
            cmap.append(String.format("1 beginbfchar <%02X> <%04X> endbfchar%n", i + 1, (int) chars.get(i)));
        }
        cmap.append("endcmap CMapName currentdict /CMap defineresource pop end end");

        try (PDDocument doc = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            COSDictionary font = new COSDictionary();
            font.setItem(COSName.TYPE, COSName.FONT);
            font.setItem(COSName.SUBTYPE, COSName.TYPE1);
            font.setItem(COSName.BASE_FONT, COSName.getPDFName("Helvetica"));
            font.setInt(COSName.FIRST_CHAR, 0);
            font.setInt(COSName.LAST_CHAR, 255);
            COSArray widths = new COSArray();
            for (int i = 0; i < 256; i++) {
                widths.add(COSInteger.get(500));
            }
            font.setItem(COSName.WIDTHS, widths);
            font.setItem(COSName.TO_UNICODE, stream(doc, cmap.toString()));
            PDFont pdFont = PDFontFactory.createFont(font);
            PDPage page = new PDPage();
            PDResources resources = new PDResources();
            resources.put(COSName.getPDFName("F1"), pdFont);
            page.setResources(resources);
            page.getCOSObject().setItem(COSName.CONTENTS, stream(doc, content.toString()));
            doc.addPage(page);
            doc.save(out);
            return out.toByteArray();
        }
    }

    private static COSStream stream(PDDocument doc, String body) throws IOException {
        COSStream stream = doc.getDocument().createCOSStream();
        try (OutputStream out = stream.createOutputStream()) {
            out.write(body.getBytes(StandardCharsets.US_ASCII));
        }
        return stream;
    }
}
