package th.co.glr.hr.auth;

import java.util.EnumSet;
import java.util.Set;
import java.util.stream.Stream;

/** A per-person right. {@code column} is the old boolean flag on hr.employee, still honoured until it is dropped. */
public enum Capability {
    CREATE_QUOTATION("can_create_quotation"),
    MANAGE_ALL_SALES_DOCUMENTS("can_manage_all_sales_documents"),
    READ_ALL_SALES("can_read_all_sales"),
    ISSUE_TAX_INVOICE("can_issue_tax_invoice"),
    ISSUE_BILLING_NOTE("can_issue_billing_note"),
    SEE_SHOWROOM_ORDERS("can_see_showroom_orders");

    /** The sales operations set: what a person who runs the sales documents for others holds. */
    public static final Set<Capability> SALES_OPERATIONS =
        EnumSet.of(MANAGE_ALL_SALES_DOCUMENTS, READ_ALL_SALES, ISSUE_TAX_INVOICE, ISSUE_BILLING_NOTE);

    public static Stream<Capability> stream() {
        return Stream.of(values());
    }

    private final String column;

    Capability(String column) {
        this.column = column;
    }

    public String column() {
        return column;
    }
}
