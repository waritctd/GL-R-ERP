package th.co.glr.hr.auth;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * The ONE definition of "who may issue a tax invoice" (request #141, owner ruling 2026-12-16): a holder of the per-person
 * {@code ISSUE_TAX_INVOICE} grant (Sales Support) or the warehouse manager ({@link WarehouseStaff#isPlanner}). The import role
 * never issues, whatever it holds (price free). Every place that asks "may this person issue" or "who can issue" asks here.
 *
 * <p>Issuing is not the same as seeing money: on the job and round pages the grant alone ({@link #holdsGrant}) still gates the
 * expected amount, and the warehouse manager issues there without it. The ใบกำกับภาษี page is the one exception (spec 0030, owner
 * ruling 2026-12-21): every warehouse person reads its three lists, amounts included.
 */
public final class TaxInvoiceIssuer {
    private TaxInvoiceIssuer() {
    }

    /** The grant read alone, import excluded: who may see invoice money, whatever else they may do. */
    public static boolean holdsGrant(UserPrincipal actor, EmployeeAuthRepository employees) {
        return actor != null && !"import".equals(actor.role()) && employees.canIssueTaxInvoice(actor.id());
    }

    /** May issue: the grant holder, or the warehouse manager. */
    public static boolean may(UserPrincipal actor, EmployeeAuthRepository employees) {
        return holdsGrant(actor, employees) || (actor != null && WarehouseStaff.isPlanner(actor, employees));
    }

    /** Employee ids that count as "can issue" for a notice: the grant holders given plus the warehouse manager(s). */
    public static List<Long> withPlanner(List<Long> grantHolderIds, EmployeeAuthRepository employees) {
        Set<Long> ids = new LinkedHashSet<>(grantHolderIds);
        ids.addAll(WarehouseStaff.managerRecipientIds(employees));
        return List.copyOf(ids);
    }
}
