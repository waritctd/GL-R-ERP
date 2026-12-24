package th.co.glr.hr.common.sheet;

import java.text.BreakIterator;
import java.util.Locale;
import java.util.function.Predicate;
import java.util.function.ToDoubleFunction;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellStyle;
import org.apache.poi.ss.usermodel.Font;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * A customer address on a form that has one row for it and a free row below (request #153). LibreOffice cuts an unwrapped
 * line at the next filled cell, so an address wider than its row continues on the row below.
 */
public final class AddressLines {
    private static final Logger log = LoggerFactory.getLogger(AddressLines.class);
    private static final double WIDTH_MARGIN = 1.05; // Thai text prints a little wider than AWT measures it
    private static final double ESTIMATED_CHAR_EM = 0.42; // average advance in the forms' narrow Thai fonts

    private AddressLines() {}

    /**
     * Writes {@code address} at ({@code row}, {@code col}), free up to {@code lastCol}, and what does not fit on the row
     * below, free up to {@code nextLastCol}. Breaks at a space when it can, else between Thai words; the font never
     * changes, so the form keeps its look. A typed newline is where the first line ends. An address longer than two rows
     * hold loses only its tail.
     */
    public static void write(Sheet sh, int row, int col, int lastCol, int nextLastCol, String address) {
        write(sh, row, col, lastCol, nextLastCol, address, WIDTH_MARGIN);
    }

    /** As above, for a document whose viewer draws the columns narrower than LibreOffice does: {@code margin} is how much
     * wider than measured the text is taken to be. */
    public static void write(Sheet sh, int row, int col, int lastCol, int nextLastCol, String address, double margin) {
        String text = address == null ? "" : address.strip();
        Cell first = cell(sh, row, col);
        Font font = sh.getWorkbook().getFontAt(first.getCellStyle().getFontIndexAsInt());
        FontResolver.Resolved face = FontResolver.resolve(font.getFontName());
        // Arial has no Thai: LibreOffice prints those letters in another font, so measure with a (wide) Thai one
        if (!FontResolver.canDisplay(face, text.replaceAll("\\s", ""))) face = FontResolver.resolve("Tahoma");
        double width = widthPt(sh, col, lastCol);
        double nextWidth = widthPt(sh, col, nextLastCol);
        ToDoubleFunction<String> measure = measure(face, font.getFontHeightInPoints(), font.getBold(), font.getFontName());
        // Thai vowel and tone marks take no width; a font without them would count each as a full character
        ToDoubleFunction<String> printed = line -> line.isEmpty() ? 0 : measure.applyAsDouble(line.replaceAll("\\p{Mn}", "")) * margin;
        String[] lines = split(text, line -> printed.applyAsDouble(line) <= width, line -> printed.applyAsDouble(line) <= nextWidth);
        first.setCellValue(lines[0]);
        if (lines[1].isEmpty()) return;

        Cell next = cell(sh, row + 1, col);
        CellStyle nextStyle = sh.getWorkbook().createCellStyle();
        nextStyle.cloneStyleFrom(first.getCellStyle());
        nextStyle.setBorderBottom(next.getCellStyle().getBorderBottom());
        next.setCellStyle(nextStyle);
        next.setCellValue(lines[1]);
    }

    /** The font's own widths, or an estimate from its size on a host without it (the licensed form fonts). */
    private static ToDoubleFunction<String> measure(FontResolver.Resolved face, int size, boolean bold, String fontName) {
        if (FontResolver.stringWidthPt(face, "x", size, bold).isPresent()) {
            return line -> FontResolver.stringWidthPt(face, line, size, bold).orElse(0);
        }
        log.warn("Address wrap: font '{}' cannot be measured; splitting by an estimated width", fontName);
        return line -> line.length() * size * ESTIMATED_CHAR_EM;
    }

    private static String[] split(String text, Predicate<String> fits, Predicate<String> fitsNext) {
        String[] typed = atNewline(text);
        if (fits.test(typed[0]) && fitsNext.test(typed[1])) return typed;
        String flat = text.replaceAll("\\s+", " ");
        BreakIterator thai = BreakIterator.getLineInstance(Locale.forLanguageTag("th"));
        thai.setText(flat);
        String[] longestHead = null; // line 1 as full as it gets, a space before a Thai word break
        for (boolean spacesOnly : new boolean[] {true, false}) {
            for (int at = thai.last(); at > 0; at = thai.previous()) {
                if (spacesOnly && at < flat.length() && flat.charAt(at - 1) != ' ') continue;
                String head = flat.substring(0, at).strip();
                if (!fits.test(head)) continue;
                String rest = flat.substring(at).strip();
                if (fitsNext.test(rest)) return new String[] {head, rest};
                if (longestHead == null) longestHead = new String[] {head, rest};
                break; // an earlier break only makes the second line longer
            }
        }
        log.warn("Address wrap: the address is longer than two rows hold");
        if (longestHead != null) return longestHead;
        int at = flat.length() - 1; // one unbroken run: cut between characters, never before a vowel or tone mark
        while (at > 0 && (Character.getType(flat.charAt(at)) == Character.NON_SPACING_MARK || !fits.test(flat.substring(0, at)))) at--;
        return at == 0 ? new String[] {flat, ""} : new String[] {flat.substring(0, at), flat.substring(at)};
    }

    private static String[] atNewline(String text) {
        String[] parts = text.split("\\R", 2);
        return new String[] {parts[0].strip(), parts.length < 2 ? "" : parts[1].replaceAll("\\s+", " ").strip()};
    }

    private static double widthPt(Sheet sh, int col, int lastCol) {
        int charTwips = LibreOfficeMetrics.charWidthTwips(sh.getWorkbook());
        int twips = -2 * LibreOfficeMetrics.TEXT_INSET_TWIPS;
        for (int c = col; c <= lastCol; c++) twips += LibreOfficeMetrics.columnTwips(sh.getColumnWidth(c), charTwips);
        return twips / 20.0;
    }

    private static Cell cell(Sheet sh, int r, int c) {
        Row row = sh.getRow(r) == null ? sh.createRow(r) : sh.getRow(r);
        return row.getCell(c) == null ? row.createCell(c) : row.getCell(c);
    }
}
