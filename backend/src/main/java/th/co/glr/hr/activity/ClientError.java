package th.co.glr.hr.activity;

/** One browser error, already cleaned by {@link ClientErrorService} and ready for hr.app_event. route, type and frames
 * are sent to AWS by ops/onprem/ship-events.sh, so they hold code only. Everything else stays in the portal. */
record ClientError(
    String level,
    String route,
    String type,
    String frames,
    String message,
    String pagePath,
    String userAgent,
    String viewport,
    String appVersion,
    long employeeId
) {
    /** The line the admin page shows. */
    String firstFrame() {
        return frames == null ? null : frames.lines().findFirst().orElse(null);
    }
}
