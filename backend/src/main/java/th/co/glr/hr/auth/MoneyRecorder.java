package th.co.glr.hr.auth;

import java.util.function.LongPredicate;

/** The ONE definition of "money recorder": may record and confirm money received, always from a waiting payment slip.
 * The role {@code account}, or a holder of the per-person {@code ISSUE_TAX_INVOICE} grant (the Sales Support team) in
 * any role except {@code ceo} (approves, does not put cash on a deal) and {@code import} (stays price-free).
 * {@code grant} is the live grant read (never cached on the session). */
public final class MoneyRecorder {
    private MoneyRecorder() {
    }

    public static boolean is(UserPrincipal actor, LongPredicate grant) {
        return actor != null && ("account".equals(actor.role()) || holder(actor, grant));
    }

    /** The grant holder alone (account not counted): who records money by the grant, not by role. */
    public static boolean holder(UserPrincipal actor, LongPredicate grant) {
        return actor != null && !"account".equals(actor.role()) && !"ceo".equals(actor.role())
            && !"import".equals(actor.role()) && grant.test(actor.id());
    }
}
