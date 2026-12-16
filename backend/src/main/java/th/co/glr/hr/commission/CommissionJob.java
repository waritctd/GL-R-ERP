package th.co.glr.hr.commission;

/** The งาน a commission line is linked to, shown beside the line so its source can be found. Display only:
 * no commission figure reads it. {@code projectName} is null when the งาน has no project. */
public record CommissionJob(
    long ticketId,
    String code,
    String customerName,
    String projectName
) {}
