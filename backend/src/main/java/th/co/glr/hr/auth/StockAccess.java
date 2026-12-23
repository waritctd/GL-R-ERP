package th.co.glr.hr.auth;

import java.util.Set;
import org.springframework.http.HttpStatus;
import th.co.glr.hr.common.ApiException;

/** Who may do what with stock (board SB02, spec 0031). The seven roles there read it; hr, qc and employee do not. */
public final class StockAccess {
    private static final Set<String> READERS = Set.of("sales", "sales_manager", "import", "warehouse", "account", "ceo");

    private StockAccess() {
    }

    public static boolean canRead(UserPrincipal actor) {
        return actor != null && READERS.contains(actor.role());
    }

    public static void requireRead(UserPrincipal actor) {
        if (!canRead(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์ดูสต็อก");
        }
    }

    /** Sales Support: role {@code sales} with the MANAGE_ALL_SALES_DOCUMENTS grant. Receipt corrections (59), adjustments (61),
     * consignment sales (62) and the Excel export (64) ask this. */
    public static boolean isSalesSupport(UserPrincipal actor, EmployeeAuthRepository employees) {
        return actor != null && "sales".equals(actor.role()) && employees.canManageAllSalesDocuments(actor);
    }
}
