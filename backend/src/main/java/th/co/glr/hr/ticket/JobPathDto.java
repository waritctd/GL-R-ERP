package th.co.glr.hr.ticket;

import java.time.Instant;
import java.util.List;

/** GET /api/tickets/{id}/path: the job's eighteen-step path (spec 0015 S7). {@code current} is the step number
 * of the CURRENT step, 0 when the job is finished or no longer active. {@code done} counts DONE and SKIPPED steps of
 * the whole path, whatever the reader may see of it. */
public record JobPathDto(long ticketId, int total, int done, int current, List<Step> steps) {

    /** {@code state}: DONE, CURRENT, WAITING (not reached yet) or SKIPPED. {@code link}: an in-app address, or null. */
    public record Step(String key, int no, int phase, String phaseLabel, String label, String lane, String state,
                       Instant doneAt, String doneByName, String blockedBy, String link) {
        Step with(String state, Instant at, String by, String blockedBy) {
            return new Step(key, no, phase, phaseLabel, label, lane, state, at, by, blockedBy, link);
        }

        Step withLink(String newLink) {
            return new Step(key, no, phase, phaseLabel, label, lane, state, doneAt, doneByName, blockedBy, newLink);
        }
    }
}
