package th.co.glr.hr.ticket;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.ImportStaff;
import th.co.glr.hr.auth.OversightReader;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.auth.WarehouseStaff;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.ticket.JobPathDto.Step;

/**
 * The job path (spec 0015 S7). Who may read which part is decided here: the deal's owner, the CEO and oversight
 * readers see all eighteen steps; import, account and warehouse see the steps of their own lane and the steps next to
 * them, and only for jobs inside their own scope. Steps carry no amounts, so the filter is by step, not by field.
 */
@Service
public class JobPathService {
    private final TicketRepository tickets;
    private final JobPathRepository paths;
    private final EmployeeAuthRepository employeeAuth;

    public JobPathService(TicketRepository tickets, JobPathRepository paths, EmployeeAuthRepository employeeAuth) {
        this.tickets = tickets;
        this.paths = paths;
        this.employeeAuth = employeeAuth;
    }

    public JobPathDto path(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = tickets.findSummaryById(ticketId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
        String lane = readerLane(s, actor);
        JobPathFacts facts = paths.load(ticketId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
        List<Step> all = JobPathBuilder.build(ticketId, facts);
        // "done" counts SKIPPED too: a step that does not apply to this job is behind it all the same.
        int done = (int) all.stream().filter(x -> "DONE".equals(x.state()) || "SKIPPED".equals(x.state())).count();
        int current = all.stream().filter(x -> "CURRENT".equals(x.state())).mapToInt(Step::no).findFirst().orElse(0);
        List<Step> shown = lane == null ? all : ownLaneAndNeighbours(all, lane);
        if (lane != null) {
            shown = shown.stream().map(x -> x.withLink(linkFor(lane, ticketId, x))).toList();
        }
        return new JobPathDto(ticketId, all.size(), done, current, shown);
    }

    /** null = the whole path; otherwise the one lane the reader works in. */
    private String readerLane(TicketSummaryDto s, UserPrincipal actor) {
        String role = actor.role();
        if ("ceo".equals(role) || OversightReader.is(actor, employeeAuth::canReadAllSales)) {
            return null;
        }
        if (ImportStaff.ROLE.equals(role) && (tickets.isInImportScope(s.id()) || tickets.isDeadDealWithIssuedImportRequest(s.id()))) {
            return "import";
        }
        if ("account".equals(role) && tickets.isInAccountScope(s.id())) {
            return "account";
        }
        if (WarehouseStaff.is(actor) && paths.hasWarehouseRound(s.id())) {
            return "warehouse";
        }
        boolean laneRole = ImportStaff.ROLE.equals(role) || "account".equals(role) || WarehouseStaff.is(actor);
        if (!laneRole && (TicketAccessPolicy.isParticipant(s, actor) || employeeAuth.canManageAllSalesDocuments(actor))) {
            return null;
        }
        throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
    }

    private static List<Step> ownLaneAndNeighbours(List<Step> all, String lane) {
        Set<Integer> keep = new java.util.HashSet<>();
        for (int i = 0; i < all.size(); i++) {
            if (lane.equals(all.get(i).lane())) {
                keep.add(i - 1);
                keep.add(i);
                keep.add(i + 1);
            }
        }
        List<Step> out = new ArrayList<>();
        for (int i = 0; i < all.size(); i++) {
            if (keep.contains(i)) {
                out.add(all.get(i));
            }
        }
        return out;
    }

    /** These readers are refused the whole-deal page, so a step links to the page they do have. */
    private static String linkFor(String lane, long id, Step step) {
        return switch (lane) {
            case "import" -> "/import/deals/" + id;
            case "account" -> "/finance/deals/" + id;
            default -> "/fulfilment";
        };
    }
}
