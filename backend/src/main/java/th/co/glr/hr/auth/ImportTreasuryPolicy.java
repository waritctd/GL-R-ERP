package th.co.glr.hr.auth;

/** Import treasury (spec 0016, request #122): import edits; the CEO and accounting read; every other role is refused. */
public final class ImportTreasuryPolicy {
    private ImportTreasuryPolicy() {
    }

    public static boolean canRead(UserPrincipal actor) {
        return actor != null && ("ceo".equals(actor.role()) || "account".equals(actor.role()) || ImportStaff.is(actor));
    }

    public static boolean canWrite(UserPrincipal actor) {
        return ImportStaff.is(actor);
    }
}
