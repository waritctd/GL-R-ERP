package th.co.glr.hr.common;

import java.io.IOException;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;

/** Page import that keeps what a page inherits from its page tree. */
public final class PdfPages {
    private PdfPages() {
    }

    /**
     * {@link PDDocument#importPage} copies only the page's own dictionary. A PDF may keep its fonts, images, page
     * size and rotation on the page tree instead (Spire.PDF does, feedback #83); without them the copied page prints
     * its text in a fallback font and loses its images. The getters below resolve that inheritance.
     */
    public static PDPage importPage(PDDocument into, PDPage page) throws IOException {
        PDPage imported = into.importPage(page);
        imported.setResources(page.getResources());
        imported.setMediaBox(page.getMediaBox());
        imported.setCropBox(page.getCropBox());
        imported.setRotation(page.getRotation());
        return imported;
    }
}
