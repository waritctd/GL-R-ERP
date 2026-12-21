package th.co.glr.hr.auth;

import java.util.EnumSet;
import java.util.Set;
import java.util.stream.Stream;

/** A per-person right, stored as rows in hr.employee_grant. */
public enum Capability {
    CREATE_QUOTATION,
    MANAGE_ALL_SALES_DOCUMENTS,
    READ_ALL_SALES,
    ISSUE_TAX_INVOICE,
    ISSUE_BILLING_NOTE,
    SEE_SHOWROOM_ORDERS;

    /** The sales operations set: what a person who runs the sales documents for others holds. */
    public static final Set<Capability> SALES_OPERATIONS =
        EnumSet.of(MANAGE_ALL_SALES_DOCUMENTS, READ_ALL_SALES, ISSUE_TAX_INVOICE, ISSUE_BILLING_NOTE);

    public static Stream<Capability> stream() {
        return Stream.of(values());
    }
}
