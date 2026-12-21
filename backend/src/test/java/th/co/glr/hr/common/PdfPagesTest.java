package th.co.glr.hr.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.PDResources;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

class PdfPagesTest {

    // Feedback #83: a PDF that keeps its font, page size and rotation on the page tree (as Spire.PDF writes them)
    // must merge with them, not print in a fallback font.
    @Test
    void importedPageKeepsWhatItInheritsFromThePageTree() throws Exception {
        byte[] source = sourceWithInheritedAttributes();
        try (PDDocument src = Loader.loadPDF(source); PDDocument out = new PDDocument()) {
            PdfPages.importPage(out, src.getPage(0));
            ByteArrayOutputStream saved = new ByteArrayOutputStream();
            out.save(saved);
            try (PDDocument merged = Loader.loadPDF(saved.toByteArray())) {
                PDPage page = merged.getPage(0);
                assertThat(page.getResources()).isNotNull();
                assertThat(page.getResources().getFontNames()).hasSize(1);
                assertThat(page.getMediaBox().getWidth()).isEqualTo(PDRectangle.A5.getWidth());
                assertThat(page.getRotation()).isEqualTo(90);
                assertThat(new PDFTextStripper().getText(merged)).contains("ใบแจ้งยอด ตัวอย่าง");
            }
        }
    }

    private static byte[] sourceWithInheritedAttributes() throws Exception {
        try (PDDocument doc = new PDDocument()) {
            PDPage page = new PDPage(PDRectangle.A5);
            doc.addPage(page);
            PDType0Font font;
            try (InputStream in = new ClassPathResource(PdfDocumentWriter.FONT_REGULAR).getInputStream()) {
                font = PDType0Font.load(doc, in);
            }
            PDResources resources = new PDResources();
            resources.add(font);
            try (PDPageContentStream cs = new PDPageContentStream(doc, page)) {
                cs.beginText();
                cs.setFont(font, 14);
                cs.newLineAtOffset(40, 300);
                cs.showText("ใบแจ้งยอด ตัวอย่าง");
                cs.endText();
            }
            // Move what the page owns up to the page tree, the way some generators write it.
            var tree = doc.getPages().getCOSObject();
            tree.setItem(COSName.RESOURCES, resources.getCOSObject());
            tree.setItem(COSName.MEDIA_BOX, PDRectangle.A5.getCOSArray());
            tree.setInt(COSName.ROTATE, 90);
            page.getCOSObject().removeItem(COSName.RESOURCES);
            page.getCOSObject().removeItem(COSName.MEDIA_BOX);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            doc.save(out);
            return out.toByteArray();
        }
    }
}
