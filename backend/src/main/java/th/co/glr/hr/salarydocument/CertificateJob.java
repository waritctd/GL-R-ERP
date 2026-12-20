package th.co.glr.hr.salarydocument;

import java.util.Map;

/** The job the certificate names: the position with its division (พนักงานฝ่ายขาย, an Employee in the Sales
 * Department). Positions on file are generic (พนักงาน, ผู้จัดการ), so the division is what tells a bank where the
 * person works. Executives, and anyone with no division, keep the position alone. */
final class CertificateJob {
    private static final String EXECUTIVE_DIVISION_CODE = "md";

    /** hr.division has no real English names (name_en repeats the Thai), so the English letter uses this list,
     * keyed by the division code. A division missing here keeps the position alone in English. */
    private static final Map<String, String> ENGLISH_DEPARTMENTS = Map.ofEntries(
        Map.entry("sa", "Sales"), Map.entry("ac", "Accounting"), Map.entry("hr", "Human Resources"),
        Map.entry("wh", "Warehouse"), Map.entry("pcim", "Overseas Purchasing"), Map.entry("pc", "Purchasing"),
        Map.entry("qc", "QC&ISO"), Map.entry("hk", "Housekeeping"), Map.entry("sv", "Service"),
        Map.entry("sr", "Showroom"), Map.entry("am", "Administration"), Map.entry("pd", "Production"),
        Map.entry("sads", "Design"));

    private CertificateJob() {
    }

    static String describe(String lang, String position, String divisionCode, String divisionTh) {
        String code = divisionCode == null ? "" : divisionCode.trim().toLowerCase();
        if (code.isEmpty() || EXECUTIVE_DIVISION_CODE.equals(code)) {
            return position;
        }
        if ("en".equals(lang)) {
            String department = ENGLISH_DEPARTMENTS.get(code);
            return department == null ? position : position + " in the " + department + " Department";
        }
        String name = thaiDivisionName(divisionTh);
        if (name.isEmpty()) {
            return position;
        }
        // "QC&ISO" reads better spaced off: พนักงานฝ่าย QC&ISO.
        return position + "ฝ่าย" + (Character.isLetterOrDigit(name.charAt(0)) && name.charAt(0) < 0x0E00 ? " " : "") + name;
    }

    /** "AC-ฝ่ายบัญชี" -> "บัญชี", "ฝ่ายขาย" -> "ขาย", "จัดซื้อต่างประเทศ" stays. */
    static String thaiDivisionName(String divisionTh) {
        if (divisionTh == null) {
            return "";
        }
        String name = divisionTh.trim().replaceFirst("^[A-Za-z0-9]+\\s*-\\s*", "").trim();
        if (name.startsWith("ฝ่าย")) {
            name = name.substring("ฝ่าย".length()).trim();
        }
        return name;
    }
}
