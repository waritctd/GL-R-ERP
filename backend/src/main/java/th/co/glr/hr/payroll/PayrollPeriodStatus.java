package th.co.glr.hr.payroll;

/**
 * Values of {@code hr.payroll_period.status} (CHECK since V291).
 *
 * <p>{@link #HISTORICAL} is a month paid outside the ERP whose money is already in
 * {@code hr.payroll_year_to_date_seed}. Its lines exist only for the payslip and salary certificate, so every
 * money, tax and SSO query skips it with {@code pp.status NOT IN ('VOID', 'HISTORICAL')}, the same way it skips
 * VOID. Lookups that only pick a month to show a document include it.
 */
public final class PayrollPeriodStatus {
    public static final String PROCESSED = "PROCESSED";
    public static final String VOID = "VOID";
    public static final String HISTORICAL = "HISTORICAL";

    /** The refusal every write path gives for a HISTORICAL month. */
    public static final String HISTORICAL_READ_ONLY_MESSAGE =
        "งวดนี้เป็นข้อมูลย้อนหลังที่จ่ายนอกระบบ ดูและดาวน์โหลดสลิปได้อย่างเดียว แก้ไข ประมวลผล ส่งอีเมล หรือออกไฟล์นำส่งไม่ได้";

    private PayrollPeriodStatus() {
    }

    /** A payslip exists for money actually paid: run here, or paid outside and loaded as HISTORICAL. */
    public static boolean hasPayslip(String status) {
        return PROCESSED.equals(status) || HISTORICAL.equals(status);
    }

    public static boolean isHistorical(String status) {
        return HISTORICAL.equals(status);
    }
}
