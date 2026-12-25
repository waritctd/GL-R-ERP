package th.co.glr.hr.dealquotation;

import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Stream;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.dealquotation.DealQuotationDtos.DealQuotationDto;

/**
 * #155 — the หมายเหตุ of a Thai quotation made only of สินค้า/บริการอื่น rows whose type (ประเภท) was picked. ค่าขนส่ง and
 * ค่าตัด print fixed wording; อื่นๆ prints only what the rep typed. A document with a tile row, a row saved before types
 * existed, or in English is not this class's business ({@link #kindsOf} is empty) and keeps its own notes.
 *
 * <p>The wording is mirrored by {@code quotationMeta.js} PLAIN_KIND_NOTES, which shows it in the editor.
 */
final class PlainKindNotes {

    enum Kind { FREIGHT, CUTTING, OTHER }

    /** The printed template has eight note rows (QuotationRenderer#REMARK_HEAD_ROWS); a ninth would be dropped silently. */
    static final int MAX_NOTES = 8;

    private static final List<String> FREIGHT = List.of(
        "บริษัทขอรับเงินค่าบริการขนส่ง 100% ก่อนดำเนินการจัดส่ง",
        "กรุณาตรวจสอบสภาพและความถูกต้องของสินค้าทันทีขณะส่งมอบ หากลงชื่อรับสินค้าแล้ว บริษัทฯ ขอสงวนสิทธิ์ไม่รับเคลมความเสียหายจากการขนส่งในภายหลัง",
        "ค่าขนส่งคิดตามรูปแบบและสถานที่จัดส่งที่ตกลงกันไว้ กรณีหน้างานไม่พร้อมรับสินค้าหรือมีการเปลี่ยนแปลงเงื่อนไขภายหลัง บริษัทฯ ขอสงวนสิทธิ์คิดค่าใช้จ่ายเพิ่มเติมตามจริง");

    private static final List<String> CUTTING = List.of(
        "บริษัทขอรับเงินค่าบริการตัด 100% ก่อนดำเนินการตัดสินค้า",
        "กรุณาตรวจสอบความถูกต้องของแบบและขนาดก่อนยืนยันสั่งตัด บริษัทฯ ขอสงวนสิทธิ์ไม่รับเปลี่ยนหรือคืนสินค้าที่ผ่านการตัดแล้ว",
        "ค่าบริการตัดคิดตามรูปแบบและจำนวนที่ตกลงกันไว้ กรณีมีการแก้ไขแบบหรือเปลี่ยนแปลงเงื่อนไขภายหลัง บริษัทฯ ขอสงวนสิทธิ์คิดค่าใช้จ่ายเพิ่มเติมตามจริง");

    private PlainKindNotes() {}

    private record Row(String lineType, String plainKind) {}

    /** The types that decide this document's notes; empty when it keeps the notes it always had. */
    static Set<Kind> kindsOf(DealQuotationDto quotation) {
        return kinds(quotation.documentLanguage(),
            quotation.items().stream().map(i -> new Row(i.lineType(), i.plainKind())));
    }

    static Set<Kind> kindsOf(String documentLanguage, List<DealQuotationRepository.NewItem> items) {
        return kinds(documentLanguage, items.stream().map(i -> new Row(i.lineType(), i.plainKind())));
    }

    private static Set<Kind> kinds(String documentLanguage, Stream<Row> rows) {
        Set<Kind> kinds = EnumSet.noneOf(Kind.class);
        if (WastageCalculator.DOCUMENT_LANGUAGE_EN.equals(documentLanguage)) {
            return kinds;
        }
        for (Row row : rows.toList()) {
            if (WastageCalculator.LINE_TYPE_ADJUSTMENT.equals(row.lineType())) {
                continue;
            }
            if (!WastageCalculator.LINE_TYPE_PLAIN.equals(row.lineType()) || row.plainKind() == null) {
                return EnumSet.noneOf(Kind.class);
            }
            kinds.add(Kind.valueOf(row.plainKind()));
        }
        return kinds;
    }

    /** ค่าขนส่ง / ค่าตัด alone are paid 100% before the work, as their first note says. */
    static boolean paidInFull(Set<Kind> kinds) {
        return !kinds.isEmpty() && !kinds.contains(Kind.OTHER);
    }

    /** The numbered notes: the fixed sets, then the rep's own (อื่นๆ only), then the price validity once, last. */
    static List<String> lines(Set<Kind> kinds, String typedNotes, String validityText) {
        List<String> notes = new ArrayList<>();
        if (kinds.contains(Kind.FREIGHT)) {
            notes.addAll(FREIGHT);
        }
        if (kinds.contains(Kind.CUTTING)) {
            notes.addAll(CUTTING);
        }
        boolean fixedSet = !notes.isEmpty();
        if (kinds.contains(Kind.OTHER)) {
            notes.addAll(typed(typedNotes));
        }
        if (fixedSet) {
            notes.add(validityText);
        }
        if (notes.isEmpty()) {
            // One blank row: the template's note box needs at least one.
            return List.of("");
        }
        List<String> numbered = new ArrayList<>();
        for (int i = 0; i < notes.size(); i++) {
            numbered.add((i + 1) + "." + notes.get(i));
        }
        return numbered;
    }

    /** One note per non-blank line. A number the rep typed ("1. ") is dropped, because the document numbers them
     * itself; a price ("50.-") or a decimal is not such a number. */
    private static List<String> typed(String text) {
        return text == null ? List.of() : text.lines()
            .map(line -> line.strip().replaceFirst("^\\d{1,2}[.)](?![\\d-])\\s*", ""))
            .filter(line -> !line.isBlank())
            .toList();
    }

    /** Refuses, on save, more notes than the document can print. */
    static void requireFits(Set<Kind> kinds, String typedNotes) {
        int count = kinds.isEmpty() ? 0 : lines(kinds, typedNotes, "").size();
        if (count > MAX_NOTES) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "หมายเหตุในใบเสนอราคาพิมพ์ได้ไม่เกิน " + MAX_NOTES + " ข้อ ตอนนี้มี " + count + " ข้อ");
        }
    }
}
