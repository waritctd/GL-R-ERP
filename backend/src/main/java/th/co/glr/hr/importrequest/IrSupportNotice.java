package th.co.glr.hr.importrequest;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import th.co.glr.hr.common.ThaiText;
import th.co.glr.hr.importrequest.ImportRequestDtos.ImportRequestDto;
import th.co.glr.hr.importrequest.ImportRequestDtos.ImportRequestItemDto;
import th.co.glr.hr.notification.DealNoticeText;

/**
 * What Sales Support is told about an IR (request #154, board NI1). They key each IR into the stock Excel, so the IR number
 * comes first and the mail holds everything to key. The bell cuts after six screen lines and long lines wrap, so it says how many
 * products there are first, lists two, and ends with the customer: a cut never hides that something changed.
 */
record IrSupportNotice(String title, String bell, String mail) {
    private static final int BELL_LINES = 2;
    private static final int TITLE_MAX = 200; // hr.notification.title is VARCHAR(200)

    /** Who an IR is for: its งาน, or the purpose of an order without one. */
    record For(String name, String bellLine, List<String> mailLines, String link) {
        static For deal(long ticketId, String code, String customerName, String repName) {
            String customer = customerName == null || customerName.isBlank() ? "ไม่ระบุลูกค้า" : oneLine(customerName);
            List<String> lines = new ArrayList<>(List.of("ลูกค้า: " + customer, "งาน: " + (code == null ? "-" : code)));
            if (repName != null && !repName.isBlank()) {
                lines.add("เซลล์: " + oneLine(repName));
            }
            return new For(customer, DealNoticeText.dealLabel(code, customerName), lines, "/tickets/" + ticketId + "?tab=ship");
        }

        static For noProject(String purpose, String purposeNote, String requesterName, String docNumber) {
            String label = NoProjectOrderService.PURPOSE_LABELS.getOrDefault(purpose, purpose);
            String what = label + " · " + oneLine(purposeNote);
            List<String> lines = new ArrayList<>(List.of("สั่งเพื่อ: " + what));
            if (requesterName != null && !requesterName.isBlank()) {
                lines.add("ผู้ขอ: " + oneLine(requesterName));
            }
            return new For(what, "ไม่มีงาน · " + what, lines, "/my-orders?ir=" + docNumber);
        }
    }

    /** {@code wantedBy}: the date asked for on an order without a งาน; null for a งาน, whose arrival estimate is shown. */
    static IrSupportNotice issued(ImportRequestDto ir, For who, LocalDate wantedBy, String actorName) {
        List<String> items = ir.items().stream().map(i -> name(i) + " · " + qty(i.qty(), i.unit())).toList();
        List<String> facts = facts(ir, "วันที่ออก: ", ir.issueDate(), who);
        if (wantedBy != null) {
            facts.add("ต้องการของ: " + ThaiText.date(wantedBy));
        } else if (ir.expectedArrivalFrom() != null) {
            facts.add("คาดว่าของถึง: " + ThaiText.dateRange(ir.expectedArrivalFrom(), ir.expectedArrivalTo()));
        }
        return new IrSupportNotice(title("IR ใหม่", ir, who),
            bell(ir, "IR ใหม่", count(items, "รายการ") + " · ส่งโดย " + actorName, items, who),
            mail(actorName + " ส่ง IR ใหม่ให้ฝ่ายจัดซื้อต่างประเทศแล้ว", facts, "รายการสินค้า", numbered(items)));
    }

    /** An order without a งาน taken back before any round: nothing arrives on this IR, so it comes out of the stock Excel. */
    static IrSupportNotice cancelled(ImportRequestDto ir, For who, LocalDate today, String actorName) {
        List<String> items = ir.items().stream().map(i -> name(i) + " · " + qty(i.qty(), i.unit())).toList();
        return new IrSupportNotice(title("ยกเลิก IR", ir, who),
            bell(ir, "ยกเลิก IR", count(items, "รายการ") + " · ยกเลิกโดย " + actorName, items, who),
            mail(actorName + " ยกเลิก IR แล้ว ไม่มีของเข้าตามใบนี้", facts(ir, "วันที่ยกเลิก: ", today, who), "รายการที่ยกเลิก",
                numbered(items)));
    }

    /** A new version always has its own IR number, so both say which one it replaces: that is the one already keyed. */
    static IrSupportNotice revised(ImportRequestDto ir, ImportRequestDto replaced, For who, String actorName) {
        List<String> changes = changes(replaced.items(), ir.items());
        String changed = changes.isEmpty() ? "รายการสินค้าเหมือนเดิม" : "เปลี่ยน " + count(changes, "จุด");
        List<String> facts = facts(ir, "วันที่แก้ไข: ", ir.issueDate(), who);
        facts.add(1, "ใช้แทน: " + replaced.docNumber());
        return new IrSupportNotice(title("แก้ไข IR", ir, who),
            bell(ir, "แก้ไข IR", "ใช้แทน " + replaced.docNumber() + " · " + changed, changes, who),
            mail(actorName + " แก้ไข IR แล้ว " + ir.docNumber() + " ใช้แทน " + replaced.docNumber(), facts, "สิ่งที่เปลี่ยน",
                changes.isEmpty() ? List.of(changed) : changes));
    }

    /** A code corrected on an IR that is out: same number. */
    static IrSupportNotice codeCorrected(ImportRequestDto ir, String oldCode, String newCode, String size, For who, LocalDate today,
                                         String actorName) {
        List<String> change = List.of("แก้รหัสสินค้า: " + oldCode + " → " + newCode + sizeOf(size));
        return new IrSupportNotice(title("แก้ไข IR", ir, who), bell(ir, "แก้ไข IR", "เลขที่ IR เหมือนเดิม", change, who),
            mail(actorName + " แก้รหัสสินค้าใน IR แล้ว เลขที่ IR เหมือนเดิม", facts(ir, "วันที่แก้ไข: ", today, who), "สิ่งที่เปลี่ยน", change));
    }

    /** The bell for goods at the warehouse. {@code qtyText}: "300 แผ่น", "ถึงโกดัง 30 จาก 40 แผ่น", or empty when not known. */
    static String arrived(String docNumber, String factoryName, String qtyText, For who) {
        String qty = qtyText.replaceFirst("^ถึงโกดัง ", "");
        return docNumber + " · ของถึงโกดังแล้ว" + (qty.isBlank() ? "" : " · " + qty) + "\n" + factoryName + "\n" + who.bellLine();
    }

    /** What differs in what gets ordered, line by line. A line follows its งาน line first, then its code and size. */
    static List<String> changes(List<ImportRequestItemDto> before, List<ImportRequestItemDto> after) {
        List<ImportRequestItemDto> gone = new ArrayList<>(before);
        ImportRequestItemDto[] was = new ImportRequestItemDto[after.size()];
        for (int pass = 0; pass < 2; pass++) {
            for (int n = 0; n < was.length; n++) {
                ImportRequestItemDto now = after.get(n);
                boolean byDealLine = pass == 0;
                if (was[n] == null) {
                    was[n] = gone.stream().filter(o -> byDealLine
                        ? now.ticketItemId() != null && now.ticketItemId().equals(o.ticketItemId())
                        : same(o.code(), now.code()) && same(o.size(), now.size())).findFirst().orElse(null);
                    gone.remove(was[n]);
                }
            }
        }
        List<String> out = new ArrayList<>();
        for (int n = 0; n < was.length; n++) {
            ImportRequestItemDto now = after.get(n);
            ImportRequestItemDto old = was[n];
            if (old == null) {
                out.add("เพิ่ม: " + name(now) + " · " + qty(now.qty(), now.unit()));
                continue;
            }
            if (!same(old.code(), now.code())) {
                out.add("แก้รหัสสินค้า: " + old.code() + " → " + now.code());
            }
            if (!same(old.size(), now.size())) {
                out.add("แก้ขนาด: " + now.code() + " · " + orDash(old.size()) + " → " + orDash(now.size()));
            }
            if (old.qty().compareTo(now.qty()) != 0 || !same(old.unit(), now.unit())) {
                out.add("แก้จำนวน: " + name(now) + " · " + (same(old.unit(), now.unit()) ? number(old.qty()) : qty(old.qty(), old.unit()))
                    + " → " + qty(now.qty(), now.unit()));
            }
            if (!(same(old.color(), now.color()) && same(old.texture(), now.texture()) && same(old.note(), now.note()))) {
                out.add("แก้สี ผิว หรือหมายเหตุ: " + name(now));
            }
        }
        gone.forEach(o -> out.add("ตัดออก: " + name(o) + " · " + qty(o.qty(), o.unit())));
        return out;
    }

    private static List<String> numbered(List<String> items) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < items.size(); i++) {
            out.add((i + 1) + ". " + items.get(i));
        }
        return out;
    }

    private static String title(String what, ImportRequestDto ir, For who) {
        String title = what + " · " + ir.docNumber() + " · " + who.name();
        return title.length() <= TITLE_MAX ? title : title.substring(0, TITLE_MAX - 1) + "…";
    }

    private static List<String> facts(ImportRequestDto ir, String dateLabel, LocalDate date, For who) {
        List<String> facts = new ArrayList<>(List.of("เลขที่ IR: " + ir.docNumber(), dateLabel + ThaiText.date(date),
            "โรงงาน: " + ir.factoryName()));
        facts.addAll(who.mailLines());
        return facts;
    }

    private static String bell(ImportRequestDto ir, String what, String summary, List<String> lines, For who) {
        List<String> out = new ArrayList<>(List.of(ir.docNumber() + " · " + what + " · " + ir.factoryName(), summary));
        out.addAll(lines.subList(0, Math.min(lines.size(), BELL_LINES)));
        out.add(who.bellLine());
        return String.join("\n", out);
    }

    private static String count(List<String> lines, String unit) {
        return lines.size() + " " + unit + (lines.size() > BELL_LINES ? " (แสดง " + BELL_LINES + " " + unit + "แรก)" : "");
    }

    private static String mail(String intro, List<String> facts, String heading, List<String> lines) {
        return intro + "\n\n" + String.join("\n", facts) + "\n\n" + heading + "\n" + String.join("\n", lines);
    }

    private static String name(ImportRequestItemDto i) {
        return oneLine(i.code()) + sizeOf(i.size());
    }

    private static String sizeOf(String size) {
        return size == null || size.isBlank() ? "" : " · " + size.trim();
    }

    private static String qty(BigDecimal qty, String unit) {
        return number(qty) + (unit == null || unit.isBlank() ? "" : " " + unit.trim());
    }

    private static String number(BigDecimal qty) {
        return qty.stripTrailingZeros().toPlainString();
    }

    private static boolean same(String a, String b) {
        return Objects.equals(a == null ? "" : a.trim(), b == null ? "" : b.trim());
    }

    private static String orDash(String s) {
        return s == null || s.isBlank() ? "-" : s.trim();
    }

    private static String oneLine(String s) {
        return s == null ? "" : s.replaceAll("\\s+", " ").trim();
    }
}
