package th.co.glr.hr.deliveryrequest;

import java.io.IOException;
import java.io.Writer;
import java.util.Locale;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Callable;
import java.util.concurrent.Future;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.MemoryUsageSetting;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;

/**
 * Reads the buyer off a tax invoice PDF's text layer, so attaching or replacing one can warn when it names someone other
 * than the round's customer (spec 0014, AC-9). The buyer block starts at the line {@code ลูกค้า <code>} and ends at the
 * first {@code เลขประจำตัวผู้เสียภาษี} after it: the next line is the name and the 13 digits on the label line are the tax
 * id. The seller's own tax id is printed above the block and is never read. Labels are found even when the text layer
 * dropped Thai tone marks. A scan, an unreadable file or a layout without that block reads as empty, never an exception.
 * The file is untrusted, so it is read with the same limits as {@link TaxInvoicePdfReader}.
 */
public final class TaxInvoiceBuyerReader {
    /** How far past the {@code ลูกค้า} line the tax id label may be; the name and address take only a few lines. */
    private static final int BLOCK_LINES = 10;

    private static final ThreadPoolExecutor POOL = new ThreadPoolExecutor(1, 2, 30, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(4), r -> { Thread t = new Thread(r, "tax-invoice-buyer"); t.setDaemon(true); return t; },
        new ThreadPoolExecutor.AbortPolicy());

    /** U+0E47..U+0E4C: the tone marks and the two other marks stacked in the same place; plus zero width characters. */
    private static final Pattern IGNORED = Pattern.compile("[\\u0E47-\\u0E4C\\u200B-\\u200D\\u2060\\uFEFF\\u00AD]");
    private static final Pattern SPACE = Pattern.compile("[\\s\\p{Z}]+");
    // The patterns below run on folded text, so their Thai is written without tone marks.
    private static final Pattern CUSTOMER_LINE = Pattern.compile("^[\\s\\p{Z}]*ลูกคา[\\s\\p{Z}:]+\\S*\\d");
    private static final String TAX_LABEL = "เลขประจำตัวผูเสียภาษี";
    private static final Pattern TAX_ID = Pattern.compile("(?<!\\d)\\d(?:[ -]?\\d){12}(?!\\d)");
    private static final Pattern HEAD_OFFICE = Pattern.compile("สำนักงานใหญ");
    private static final Pattern NUMBERED_BRANCH = Pattern.compile("สาขา(?:ที)?(\\d{3,5})(?!\\d)");
    private static final Pattern BRACKETED_BRANCH = Pattern.compile("\\((?:สำนักงานใหญ|สาขา)[^)]*\\)");
    private static final Pattern NAME_NOISE = Pattern.compile("บริษัท|จำกัด|บจก\\.|คุณ");

    private TaxInvoiceBuyerReader() {}

    /**
     * The buyer as printed; any part may be null. {@code branch} is {@code สำนักงานใหญ่}, {@code สาขาที่ NNNNN} or null,
     * and is for display only: {@link #matches} does not compare it.
     */
    public record Buyer(String name, String taxId, String branch) {
        static final Buyer NOTHING = new Buyer(null, null, null);

        public boolean isEmpty() {
            return name == null && taxId == null && branch == null;
        }

        /**
         * False only when the PDF's buyer is positively different, so {@code !matches} is the warning. When both sides have
         * a tax id, its digits alone decide. Otherwise the names are compared, ignoring case, spacing, zero width
         * characters, Thai tone marks, {@code คุณ}, {@code บริษัท}, {@code จำกัด}, {@code บจก.} and a bracketed branch.
         * With nothing to compare on either side the answer is true.
         */
        public boolean matches(String expectedName, String expectedTaxId) {
            String ownTax = digits(taxId);
            String otherTax = digits(expectedTaxId);
            if (!ownTax.isEmpty() && !otherTax.isEmpty()) {
                return ownTax.equals(otherTax);
            }
            String own = nameKey(name);
            String other = nameKey(expectedName);
            return own.isEmpty() || other.isEmpty() || own.equals(other);
        }

        /** True when {@link #matches} has both tax ids or both names to compare, so a match means something. */
        public boolean comparableTo(String expectedName, String expectedTaxId) {
            return !digits(taxId).isEmpty() && !digits(expectedTaxId).isEmpty()
                || !nameKey(name).isEmpty() && !nameKey(expectedName).isEmpty();
        }
    }

    public static Buyer read(byte[] pdf) {
        Future<Buyer> job;
        try {
            job = POOL.submit((Callable<Buyer>) () -> readNow(pdf));
        } catch (RejectedExecutionException busy) {
            return Buyer.NOTHING;
        }
        try {
            return job.get(TaxInvoicePdfReader.TIME_LIMIT_SECONDS, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            job.cancel(true);
            Thread.currentThread().interrupt();
            return Buyer.NOTHING;
        } catch (Exception e) { // timeout, or the worker failed
            job.cancel(true);
            return Buyer.NOTHING;
        }
    }

    private static Buyer readNow(byte[] pdf) {
        try (PDDocument doc = Loader.loadPDF(pdf, "", null, null, MemoryUsageSetting.setupMixed(
                TaxInvoicePdfReader.MAX_HEAP_BYTES, TaxInvoicePdfReader.MAX_SCRATCH_BYTES).streamCache)) {
            PDFTextStripper stripper = new PDFTextStripper();
            stripper.setStartPage(1);
            stripper.setEndPage(TaxInvoicePdfReader.MAX_PAGES);
            StringBuilder text = new StringBuilder();
            try {
                stripper.writeText(doc, capped(text));
            } catch (IOException e) {
                if (text.length() < TaxInvoicePdfReader.MAX_TEXT_CHARS) {
                    throw e;
                }
                // the cap was reached: parse what was collected
            }
            return parse(text.toString());
        } catch (Exception e) {
            return Buyer.NOTHING;
        }
    }

    /** Collects into {@code into} and stops PDFBox, with an IOException, once it holds the text cap. */
    private static Writer capped(StringBuilder into) {
        return new Writer() {
            @Override
            public void write(char[] buf, int off, int len) throws IOException {
                int room = TaxInvoicePdfReader.MAX_TEXT_CHARS - into.length();
                into.append(buf, off, Math.min(len, room));
                if (len >= room) {
                    throw new IOException("text cap reached");
                }
            }

            @Override
            public void flush() {}

            @Override
            public void close() {}
        };
    }

    private static Buyer parse(String text) {
        String[] lines = text.lines().filter(line -> !line.isBlank()).toArray(String[]::new);
        int start = -1;
        int label = -1;
        // The block needs both ends: a "ลูกค้า 1." line with no tax id label after it is not a buyer.
        for (int i = 0; label < 0 && i < lines.length; i++) {
            if (CUSTOMER_LINE.matcher(fold(lines[i])).find()) {
                start = i;
                label = taxLabelAfter(lines, i);
            }
        }
        if (label < 0) {
            return Buyer.NOTHING;
        }
        String name = label == start + 1 ? null
            : SPACE.matcher(compose(lines[start + 1])).replaceAll(" ").strip();
        Matcher tax = TAX_ID.matcher(lines[label]);
        String taxId = tax.find() ? digits(tax.group()) : null;
        // The label line first; else a branch printed at the end of the name or an address line.
        String branch = branch(compact(lines[label]), false);
        for (int i = start + 1; branch == null && i < label; i++) {
            branch = branch(compact(lines[i]), true);
        }
        return new Buyer(name, taxId, branch);
    }

    private static int taxLabelAfter(String[] lines, int start) {
        for (int i = start + 1; i < Math.min(lines.length, start + 1 + BLOCK_LINES); i++) {
            if (compact(lines[i]).contains(TAX_LABEL)) {
                return i;
            }
        }
        return -1;
    }

    /** @param atEnd only a branch ending the line counts: "อาคาร... สำนักงานใหญ่ ถนน..." is a place, not a branch. */
    private static String branch(String compact, boolean atEnd) {
        Matcher numbered = NUMBERED_BRANCH.matcher(compact);
        if (numbered.find() && (!atEnd || compact.substring(numbered.end()).matches("\\)?"))) {
            return "สาขาที่ " + numbered.group(1);
        }
        Matcher head = HEAD_OFFICE.matcher(compact);
        if (head.find() && (!atEnd || compact.substring(head.end()).matches("\\)?"))) {
            return "สำนักงานใหญ่";
        }
        return null;
    }

    /** Sara am, which some text layers give as nikhahit + sara aa. */
    private static String compose(String value) {
        return value.replace("ํา", "ำ");
    }

    private static String fold(String value) {
        return compose(IGNORED.matcher(value).replaceAll(""));
    }

    private static String compact(String value) {
        return SPACE.matcher(fold(value)).replaceAll("");
    }

    private static String digits(String value) {
        return value == null ? "" : value.replaceAll("\\D", "");
    }

    private static String nameKey(String name) {
        if (name == null) {
            return "";
        }
        String key = BRACKETED_BRANCH.matcher(compact(name).toUpperCase(Locale.ROOT)).replaceAll("");
        return NAME_NOISE.matcher(key).replaceAll("");
    }
}
