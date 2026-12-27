package th.co.glr.hr.ticket;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDate;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.time.Instant;
import java.util.Set;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import th.co.glr.hr.audit.AuditService;
import th.co.glr.hr.auth.DivisionAccessPolicy;
import th.co.glr.hr.auth.DealEntryAccess;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.MoneyRecorder;
import th.co.glr.hr.auth.OversightReader;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.auth.WarehouseStaff;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.common.Page;
import th.co.glr.hr.common.PageRequest;
import th.co.glr.hr.common.ThaiText;
import th.co.glr.hr.customer.CustomerDto;
import th.co.glr.hr.customer.CustomerRepository;
import th.co.glr.hr.customer.ContactDto;
import th.co.glr.hr.customer.ContactRepository;
import th.co.glr.hr.customer.ProjectDto;
import th.co.glr.hr.customer.ProjectRepository;
import th.co.glr.hr.dealquotation.DealQuotationRepository;
import th.co.glr.hr.dealquotation.DealQuotationRepository.CustomerSnapshot;
import th.co.glr.hr.notification.DealNoticeText;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.pricingrequest.PricingRequestService;
import th.co.glr.hr.pricingrequest.PricingRequestService.CancelOpenForTicketResult;
import th.co.glr.hr.pricingrequest.PricingRequestService.DeadDealCause;
import th.co.glr.hr.ticket.TicketResponses.StageDecisionDto;
import th.co.glr.hr.ticket.TicketResponses.TicketActionDto;
import th.co.glr.hr.ticket.TicketResponses.TicketActionState;
import th.co.glr.hr.ticket.TicketResponses.TicketActionsResponse;

@Service
public class TicketService {
    private static final Logger log = LoggerFactory.getLogger(TicketService.class);

    private static final Set<String> SALES_ROLES  = Set.of("sales");
    private static final Set<String> IMPORT_ROLES = Set.of("import");
    private static final Set<String> CEO_ROLES    = Set.of("ceo");
    private static final Set<String> FULFILMENT_ROLES = Set.of("import", "ceo");
    // Coarse pre-filter for the stock-coverage declaration only. Import is not in this gate —
    // "Sales declares, CEO may correct/override" (S18 is Sales's).
    // DERIVED from the two sets canDeclareStockCoverage actually tests ({@link #CEO_ROLES} +
    // {@link #SALES_ROLES}), never hand-written, so it cannot silently drift from them if either is
    // ever changed. requireRole also admits an all-documents grant holder against this set, and
    // canDeclareStockCoverage lets her through on every deal. It is only the first of two gates: passing this set says "your role could declare
    // on SOME deal", not "on THIS one" — a sales rep still has to own the deal. See requireViewAccess
    // for the same two-stage role-then-row shape.
    private static final Set<String> STOCK_DECLARATION_ROLES =
        Stream.concat(CEO_ROLES.stream(), SALES_ROLES.stream())
            .collect(Collectors.toUnmodifiableSet());
    // Per-item stock-commission weighting (V148): a DIFFERENT gate from STOCK_DECLARATION_ROLES
    // above, deliberately. qty_from_stock is the rep's own DECLARATION ("Sales
    // declares" -- canDeclareStockCoverage excludes sales_manager oversight from that gate on purpose, even
    // though requireDealOwnership would otherwise grant it, because that write feeds the OWNING
    // rep's own commission input). This multiplier is the opposite direction: a manager APPROVING
    // a weight against a rep's commission input -- the same oversight role sales_manager already
    // holds at the record level (CommissionService#updateDeductions's requireManagerOrCeo). ceo is
    // included for the same reason it is included there: the existing record-level setter is
    // manager-or-CEO, and the more granular per-item control has no reason to be MORE restrictive.
    private static final Set<String> ITEM_WEIGHT_ROLES = Set.of("sales_manager", "ceo");
    // Money-receipt confirmations belong to ฝ่ายบัญชี (accounting), with CEO as fallback.
    private static final Set<String> ACCOUNT_ROLES = Set.of("account", "ceo");
    // Recording money received (deposit, payments, final payment, deposit edit): account or a Sales Support grant holder, never the CEO.
    // Placing ONE row of account's uploaded Express receipts file on a deal (spec 2026-11-15 §7.8): ACCOUNT ONLY
    // (review H2/H3 — the CEO, who approves and closes deals, does not also put cash on them; no sales role attaches
    // money).
    private static final Set<String> EXPRESS_RECEIPT_ROLES = Set.of("account");
    // Step 1 of the three-party close. Do not "fix" this by reusing ACCOUNT_ROLES. Deliberately EXCLUDES ceo,
    // unlike ACCOUNT_ROLES: the CEO signs the second half (verifyClose), so letting them sign the first half too
    // would collapse a two-signature gate into one person.
    private static final Set<String> CLOSE_CONFIRM_ROLES = Set.of("account");
    // Who may read tickets at all. Mirrors the frontend's canViewTickets and the mock's
    // list/get gates — hr/employee have no business reading customer pricing.
    // sales_manager is read+comment-only oversight (a project-manager-style follow-up
    // role for the sales team) — it must NEVER be added to SALES_ROLES/IMPORT_ROLES/
    // CEO_ROLES/ACCOUNT_ROLES, only here.
    //
    // This is an ALIAS of TicketAccessPolicy.VIEWER_ROLES, not a second literal.
    // AttachmentController reads the same constant: two hand-written copies of "who may reach a
    // deal" drift apart (hr gaining every deal's documents, account losing them).
    private static final Set<String> VIEWER_ROLES = TicketAccessPolicy.VIEWER_ROLES;
    private static final Set<String> QUOTATION_ALLOWED_STATUSES =
        Set.of(TicketStatus.APPROVED, TicketStatus.QUOTATION_ISSUED);
    private static final Set<String> PROPOSE_ALLOWED_STATUSES =
        Set.of(TicketStatus.IN_REVIEW, TicketStatus.PRICE_PROPOSED, TicketStatus.APPROVED);
    private static final Set<String> PAYMENT_RECEIPT_KINDS = Set.of("DEPOSIT", "BALANCE", "ADJUSTMENT");
    private static final Set<String> DELIVERY_SOURCES = Set.of("WAREHOUSE", "STOCK");

    private final TicketRepository tickets;
    private final NotificationRepository notifications;
    private final ObjectMapper objectMapper;
    private final CustomerRepository customers;
    private final QuotationRenderer quotationRenderer;
    // Dead-deal cascade only (see markLost/cancel below) — PricingRequestService injects TicketRepository, not
    // TicketService, so this dependency direction (TicketService -> PricingRequestService -> TicketRepository) is
    // acyclic.
    private final PricingRequestService pricingRequests;
    // Deal-ENTRY authz only (see DealEntryAccess's own Javadoc) -- create() below is the ONE call site that uses
    // this; every other SALES_ROLES check in this class is untouched.
    private final EmployeeAuthRepository employeeAuth;
    // changeCustomer only. Repositories, not DealQuotationService: that service holds a TicketService
    // (wireTicketService), so injecting it here would be a constructor/setter cycle -- the same
    // reason CustomerService reaches the quotation module through DealQuotationRepository.
    private final ContactRepository contacts;
    private final ProjectRepository projects;
    private final DealQuotationRepository dealQuotations;

    public TicketService(TicketRepository tickets, NotificationRepository notifications,
                         ObjectMapper objectMapper,
                         CustomerRepository customers, QuotationRenderer quotationRenderer,
                         PricingRequestService pricingRequests, EmployeeAuthRepository employeeAuth,
                         ContactRepository contacts, ProjectRepository projects,
                         DealQuotationRepository dealQuotations) {
        this.tickets           = tickets;
        this.notifications     = notifications;
        this.objectMapper      = objectMapper;
        this.customers         = customers;
        this.quotationRenderer = quotationRenderer;
        this.pricingRequests   = pricingRequests;
        this.employeeAuth      = employeeAuth;
        this.contacts          = contacts;
        this.projects          = projects;
        this.dealQuotations    = dealQuotations;
    }

    private AuditService audit;

    @Autowired
    public void setAuditService(AuditService audit) {
        this.audit = audit;
    }

    // Set by ImportRequestService (a constructor argument would be a cycle): a deal back to ACTIVE catches up on a
    // shipment that completed while it was paused.
    private java.util.function.BiConsumer<Long, UserPrincipal> importReconciler = (ticketId, actor) -> { };

    public void wireImportReconciler(java.util.function.BiConsumer<Long, UserPrincipal> reconciler) {
        this.importReconciler = reconciler;
    }

    /** Oversight reader (sales_manager, or the live read-all grant outside import): reads every deal, edits nothing. */
    public boolean oversightReader(UserPrincipal actor) {
        return OversightReader.is(actor, employeeAuth::canReadAllSales);
    }

    public List<TicketSummaryDto> list(String status, UserPrincipal actor) {
        boolean reader = oversightReader(actor);
        if (!reader) {
            requireRole(actor, VIEWER_ROLES);
        }
        Long createdByFilter = "sales".equals(actor.role()) && !reader && !employeeAuth.canManageAllSalesDocuments(actor) ? actor.id() : null;
        return forRole(tickets.findSummaries(status, null, createdByFilter, actor.role(), null), actor.role(), reader);
    }

    /**
     * Import receives no customer money totals on any summary it is
     * handed. Applied after the query, so ordering, paging and counts are untouched.
     */
    private static List<TicketSummaryDto> forRole(List<TicketSummaryDto> rows, String role, boolean reader) {
        List<TicketSummaryDto> out = rows;
        if (IMPORT_ROLES.contains(role)) {
            out = out.stream().map(TicketSummaryDto::withoutMoney).toList();
        }
        if (!reader && !canReadActivities(role)) {
            out = out.stream().map(TicketSummaryDto::withoutActivity).toList();
        }
        return out;
    }

    /** The activity facts (lastActivityAt, range flags) removed for roles that cannot read a deal's activities. */
    private static TicketDto withoutUnreadableActivity(TicketDto ticket, String role, boolean reader) {
        if (reader || canReadActivities(role)) {
            return ticket;
        }
        return new TicketDto(ticket.summary().withoutActivity(), ticket.items(), ticket.events(),
            ticket.quotation(), ticket.quotations(), ticket.fromPricingChain());
    }

    /**
     * For responses built straight from the raw deal (the mutation endpoints), which do not pass through
     * {@link #projectForRole}: only the activity facts are removed there, nothing else about those responses changes.
     */
    public TicketDto withoutUnreadableActivity(TicketDto ticket, UserPrincipal actor) {
        return withoutUnreadableActivity(ticket, actor.role(), oversightReader(actor));
    }

    /**
     * Who may read a deal's activities (the same rule as {@link #requireDealOwnership}: owner/keyer, sales_manager,
     * ceo). A sales list is already own-deals only, so the role alone decides for list rows. Account and import
     * get no lastActivityAt / range flags: they would leak activity they cannot open.
     */
    private static boolean canReadActivities(String role) {
        return SALES_ROLES.contains(role) || "sales_manager".equals(role) || "ceo".equals(role);
    }

    public Page<TicketSummaryDto> listPage(String status, UserPrincipal actor, PageRequest page) {
        return listPage(status, null, actor, page);
    }

    /**
     * @param salesStage optional {@link DealStage} filter (e.g. {@code CLOSED_PAID}), additive to
     *                    {@code status} — used by the commission "Linked Deal" picker.
     */
    public Page<TicketSummaryDto> listPage(String status, String salesStage, UserPrincipal actor, PageRequest page) {
        return listPage(status, salesStage, null, null, actor, page);
    }

    /**
     * @param movementFrom / movementTo optional inclusive Asia/Bangkok day range: both or neither, from <= to
     *                     (else 400). When given each row carries stageChangedInRange / activityInRange.
     */
    public Page<TicketSummaryDto> listPage(String status, String salesStage, LocalDate movementFrom,
                                           LocalDate movementTo, UserPrincipal actor, PageRequest page) {
        return listPage(status, salesStage, movementFrom, movementTo, null, actor, page);
    }

    /** Roles whose lists are project-level: add-on orders fold into their project. Import and account act on each
     * order, so their lists stay one row per order whatever {@code fold} says. */
    private static final Set<String> FOLD_ROLES = Set.of("sales", "sales_manager", "ceo");

    /**
     * @param fold {@code "project"} (else 400): one row per project — see {@link ProjectFold}. Served whole (not paged),
     *             only to sales / sales_manager / ceo; other roles get the per-order list.
     */
    public Page<TicketSummaryDto> listPage(String status, String salesStage, LocalDate movementFrom,
                                           LocalDate movementTo, String fold, UserPrincipal actor, PageRequest page) {
        return listPage(status, salesStage, movementFrom, movementTo, fold, null, actor, page);
    }

    /** @param q optional text typed in the top-bar search; trimmed, capped at 100 characters, blank means none. */
    public Page<TicketSummaryDto> listPage(String status, String salesStage, LocalDate movementFrom,
                                           LocalDate movementTo, String fold, String q, UserPrincipal actor, PageRequest page) {
        return listPage(status, salesStage, movementFrom, movementTo, fold, q, null, null, actor, page);
    }

    /** The finished-date slice a list request names (spec 0036), or null when it names none. 400 on a bad value. */
    static FinishedRule.Period periodOf(String period, String periodScope) {
        if (period == null || period.isBlank()) {
            if (periodScope != null && !periodScope.isBlank()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุ period เมื่อระบุ periodScope");
            }
            return null;
        }
        boolean older = "older".equals(periodScope);
        if (periodScope != null && !periodScope.isBlank() && !older && !"current".equals(periodScope)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "periodScope ต้องเป็น current หรือ older");
        }
        FinishedRule.Period slice = FinishedRule.Period.of(period.strip(), older);
        if (slice == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "period ต้องอยู่ในรูป YYYY-Qn เช่น 2026-Q4");
        }
        return slice;
    }

    private Long listOwnerFilter(UserPrincipal actor, boolean reader) {
        return "sales".equals(actor.role()) && !reader && !employeeAuth.canManageAllSalesDocuments(actor) ? actor.id() : null;
    }

    /** A list page plus {@code olderCount}: the งาน finished before the quarter asked for (null with no period). */
    public record Listed(Page<TicketSummaryDto> page, Integer olderCount) {}

    /**
     * @param period      optional quarter {@code YYYY-Qn} (spec 0036): keeps the งาน not finished plus those finished in
     *                    that quarter, or with {@code periodScope=older} those finished before it. Absent: every period.
     */
    public Page<TicketSummaryDto> listPage(String status, String salesStage, LocalDate movementFrom,
                                           LocalDate movementTo, String fold, String q, String period, String periodScope,
                                           UserPrincipal actor, PageRequest page) {
        return listWithOlder(status, salesStage, movementFrom, movementTo, fold, q, period, periodScope, actor, page).page();
    }

    /**
     * {@link #listPage} plus the "งานเก่า n งาน" count. With {@code fold=project} the period is applied to the PROJECT
     * (after the fold, on the lead order's finished date, as the board does), so a project with one open order is never
     * split between this quarter and งานเก่า; the count is the folded rows of this same request that finished earlier.
     * Without the fold both work per order, in SQL.
     */
    public Listed listWithOlder(String status, String salesStage, LocalDate movementFrom,
                                LocalDate movementTo, String fold, String q, String period, String periodScope,
                                UserPrincipal actor, PageRequest page) {
        FinishedRule.Period slice = periodOf(period, periodScope);
        String search = q == null || q.isBlank() ? null : q.strip().substring(0, Math.min(q.strip().length(), 100));
        boolean reader = oversightReader(actor);
        if (!reader) {
            requireRole(actor, VIEWER_ROLES);
        }
        if (fold != null && !"project".equals(fold)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "fold ต้องเป็น project");
        }
        if ((movementFrom == null) != (movementTo == null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุ movementFrom และ movementTo ทั้งคู่");
        }
        if (movementFrom != null && movementFrom.isAfter(movementTo)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "movementFrom ต้องไม่เกิน movementTo");
        }
        Long createdByFilter = listOwnerFilter(actor, reader);
        // Role-scoped views: import/account only see the slice of the deal
        // pipeline relevant to their own worklist — see TicketRepository.appendRoleScope.
        // ceo/sales_manager/sales are unaffected (the repository ignores any other role).
        if (fold != null && (reader || FOLD_ROLES.contains(actor.role()))) {
            // Served whole (spec 0036, AC-6): the old 500-order cut made every count built on this list wrong once
            // there were more. The period is applied after the fold, so the read is every order in scope.
            List<TicketSummaryDto> all = forRole(
                tickets.findSummaries(status, salesStage, createdByFilter, actor.role(),
                    null, movementFrom, movementTo, search, null),
                actor.role(), reader);
            List<TicketSummaryDto> everyProject = foldProjects(all);
            if (slice == null) {
                return new Listed(new Page<>(everyProject, 0, Math.max(everyProject.size(), 1), everyProject.size()), null);
            }
            List<TicketSummaryDto> folded = everyProject.stream().filter(t -> slice.holds(t.finishedOn())).toList();
            int older = (int) everyProject.stream()
                .filter(t -> t.finishedOn() != null && t.finishedOn().isBefore(slice.from())).count();
            return new Listed(new Page<>(folded, 0, Math.max(folded.size(), 1), folded.size()), older);
        }
        List<TicketSummaryDto> rows =
            forRole(tickets.findSummaries(status, salesStage, createdByFilter, actor.role(), page, movementFrom, movementTo, search, slice),
                actor.role(), reader);
        // Skip the COUNT round-trip when the whole result set fits on page 0.
        int total = (page.page() == 0 && rows.size() < page.size())
            ? rows.size()
            : tickets.countSummaries(status, salesStage, createdByFilter, actor.role(), search, slice);
        Integer older = slice == null ? null : tickets.countFinishedBefore(createdByFilter, actor.role(), slice.from());
        return new Listed(new Page<>(rows, page.page(), page.size(), total), older);
    }

    /** The list as one row per project (ProjectFold). The rows ARE the viewer's scope: an order is visible when it is in
     * {@code rows}; a root outside it lends its code and title only. */
    private List<TicketSummaryDto> foldProjects(List<TicketSummaryDto> rows) {
        Set<Long> listed = rows.stream().map(TicketSummaryDto::id).collect(java.util.stream.Collectors.toSet());
        ProjectFold.Ops<TicketSummaryDto> ops = new ProjectFold.Ops<>() {
            public long id(TicketSummaryDto t) { return t.id(); }
            public Long parentId(TicketSummaryDto t) { return "ADD_ON".equals(t.childKind()) ? t.parentTicketId() : null; }
            public boolean hasAddOns(TicketSummaryDto t) { return false; } // only a root outside the list matters here
            public String code(TicketSummaryDto t) { return t.code(); }
            public boolean visible(TicketSummaryDto t) { return listed.contains(t.id()); }
            public boolean open(TicketSummaryDto t) {
                return "ACTIVE".equals(t.lifecycle()) && !"CLOSED_PAID".equals(t.salesStage());
            }
            public boolean cancelled(TicketSummaryDto t) { return "CANCELLED".equals(t.lifecycle()) || "CLOSED_LOST".equals(t.lifecycle()); }
            public java.time.Instant activity(TicketSummaryDto t) {
                java.time.Instant a = t.lastActivityAt() == null ? null
                    : t.lastActivityAt().atStartOfDay(java.time.ZoneOffset.UTC).toInstant();
                java.time.Instant best = t.stageUpdatedAt() != null ? t.stageUpdatedAt() : t.updatedAt();
                return a != null && (best == null || a.isAfter(best)) ? a : best;
            }
            public TicketSummaryDto project(ProjectFold.Project<TicketSummaryDto> p) {
                List<TicketSummaryDto> counted = p.open().isEmpty() ? p.orders() : p.open();
                java.math.BigDecimal payable = null;
                java.math.BigDecimal paid = null;
                java.math.BigDecimal outstanding = null;
                for (TicketSummaryDto o : counted) {
                    payable = add(payable, o.amountPayable());
                    paid = add(paid, o.amountPaid());
                    outstanding = add(outstanding, o.amountOutstanding());
                }
                long linkId = p.mayOpenRoot() ? p.root().id() : p.lead().id();
                return p.lead().asProject(linkId, p.root(), payable, paid, outstanding, p.count(), p.open().size(),
                    p.codes(TicketSummaryDto::code), ProjectFold.buyerLabel(p.orders(), TicketSummaryDto::awardedBuyerName))
                    .withFinishedOn(FinishedRule.ofProject(counted.stream().map(TicketSummaryDto::finishedOn).toList()));
            }
            private java.math.BigDecimal add(java.math.BigDecimal a, java.math.BigDecimal b) {
                return a == null ? b : b == null ? a : a.add(b);
            }
        };
        return ProjectFold.fold(rows, ops, (roots, expand, alreadyListed) -> tickets.findSummariesByIds(roots), false);
    }

    public TicketDto get(long id, UserPrincipal actor) {
        // import has its OWN per-deal page endpoint (GET /api/import/deals/{id},
        // ImportDealService) that projects the deal down to factories/items/delivery status/comments
        // and never carries a price — mirroring the account finance view. The whole-deal
        // read (every item's cost fields, the full event feed) is therefore refused to it. This
        // guard is on this ONE read only: requireViewAccess (shared by actions, listDeliveries,
        // comment, ...) is deliberately untouched, and so are import's /import-requests routes.
        refuseImportWholeDealRead(actor);
        TicketDto ticket = requireViewAccess(id, actor);
        // Display-only fallback, scoped to THIS single read endpoint on purpose. Every
        // other reader of ticket.items() (actions()'s canRecordDelivery/
        // hasRemainingDelivery, editItems' merge-by-position, commission/delivery calculations,
        // ...) must keep seeing the real (possibly empty) sales.ticket_item rows -- those all
        // read qtyDelivered/qtyFromStock and stage/action gates that a borrowed quotation line
        // knows nothing about, so folding this into requireViewAccess or TicketRepository#findById
        // would leak fallback items into action-availability and edit-merge logic that assumes
        // ticket-native rows. See TicketDto#fromPricingChain's own Javadoc.
        if (ticket.items().isEmpty()) {
            List<TicketItemDto> fallback = tickets.findPricingChainFallbackItems(id);
            if (!fallback.isEmpty()) {
                return new TicketDto(ticket.summary(), fallback, ticket.events(),
                    ticket.quotation(), ticket.quotations(), true);
            }
        }
        return ticket;
    }

    public List<PaymentReceiptDto> listPayments(long ticketId, UserPrincipal actor) {
        requireViewAccess(ticketId, actor);
        // Phase B: the payment ledger is ฝ่ายบัญชี's own document — import has no business reading it (mirrors
        // salesViewScope.js hiding the "payment" section from import's view of TicketDetailPage).
        if (IMPORT_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        return tickets.findReceiptsByTicket(ticketId);
    }

    /** The one read-access rule for a single ticket: viewer role required, and sales reps only see their own
     * tickets. Every endpoint that returns or renders ticket data must go through this. */
    private TicketDto requireViewAccess(long ticketId, UserPrincipal actor) {
        return requireViewAccess(ticketId, actor, true);
    }

    /** {@code allowReader} false is {@link #comment}'s gate: the read-all grant is a READ right only, so a flag-only
     * holder is judged exactly as before the grant existed (sales_manager keeps what its role has). */
    private TicketDto requireViewAccess(long ticketId, UserPrincipal actor, boolean allowReader) {
        boolean reader = allowReader && oversightReader(actor);
        if (!reader) {
            requireRole(actor, VIEWER_ROLES);
        }
        // Account does not read a deal through the ticket
        // routes AT ALL -- not even one inside its list scope. It reads the finance deal view
        // (FinanceDealService, GET /api/finance/deals/{id}), which carries no cost/pricing/tracking
        // internals. Refused here, in the service, so that every caller of requireViewAccess (get,
        // actions, listPayments, listDeliveries, comment, the quotation file) inherits it and the
        // /tickets controller needs no check of its own.
        if ("account".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        TicketDto ticket = requireTicket(ticketId);
        if ("sales".equals(actor.role()) && !reader && !ownsDealOrHolder(ticket.summary(), actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        return projectForRole(ticket, actor.role(), reader);
    }

    /** The account role's ROW scope for the finance paths: account may act on / read a deal only when it is inside
     * its list scope (TicketRepository#isInAccountScope -- the SAME predicate that filters GET /api/tickets for
     * account). */
    private void requireAccountScope(long ticketId, UserPrincipal actor) {
        if ("account".equals(actor.role()) && !tickets.isInAccountScope(ticketId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    /**
     * Role-scoped views: import has no business reading the customer-facing
     * quotation chain (mirrors salesViewScope.js hiding the "quotation" section from
     * import's TicketDetailPage) — project it out here rather than trust every one of
     * requireViewAccess's callers (get, comment, listDeliveries, actions, the quotation
     * file download) to re-check. Every other viewer role gets the DTO unchanged.
     *
     * <p>NOTE: mutation responses built via {@code requireTicket} directly (e.g. import's
     * own procurement actions — recordDelivery, markGoodsReceived, and reserveStock when
     * import is the declarer) do NOT go through this projection and so still embed
     * quotations in their return value. That is a narrower, accepted residual gap
     * (transient, tied to import legitimately performing its own action) rather than closed
     * by touching every one of those call sites.
     * Letting the deal owner use {@link #decideProcurementSource} does not enlarge
     * it: this projection only ever strips anything for {@link #IMPORT_ROLES}, and a sales
     * rep may already read their own deal's quotations through {@link #requireViewAccess}.
     */
    private TicketDto projectForRole(TicketDto ticket, String role) {
        return projectForRole(ticket, role, false);
    }

    private TicketDto projectForRole(TicketDto ticket, String role, boolean reader) {
        ticket = withoutUnreadableActivity(ticket, role, reader);
        if (!IMPORT_ROLES.contains(role)) {
            return ticket;
        }
        // Import must never be handed pricing. Beyond the quotation chain
        // this also strips (a) every item's cost/price columns and (b) every event that is not a
        // human comment — PRICE_* / override events quote prices in their note and item snapshot,
        // exactly what ImportDealService already withholds from the import view — and (c) the
        // summary's customer money totals (withoutMoney).
        List<TicketItemDto> items = ticket.items().stream().map(TicketService::withoutCosts).toList();
        List<TicketEventDto> events = ticket.events().stream()
            .filter(e -> TicketEventKind.COMMENTED.equals(e.kind()))
            .toList();
        return new TicketDto(ticket.summary().withoutMoney(), items, events, null, List.of());
    }

    /** A copy of i with every price/cost-bearing column blanked. weightMultiplier is a primitive int (the
     * commission weighting), so it cannot be null — it is reset to the neutral column default 1 rather than left
     * carrying the manager-set value. */
    private static TicketItemDto withoutCosts(TicketItemDto i) {
        return new TicketItemDto(i.id(), i.ticketId(), i.brand(), i.model(), i.color(), i.texture(), i.size(),
            i.factory(), i.qty(), i.qtySqm(),
            null /* rawPrice */, null /* rawCurrency */, i.rawUnit(),
            null /* proposedPrice */, null /* approvedPrice */, null /* currency */,
            i.sortOrder(),
            null /* calcedCost */, null /* calcedPrice */, i.calcConfigVersion(), i.unitBasis(),
            null /* manualPrice */, null /* manualOverrideReason */,
            i.qtyDelivered(), i.qtyFromStock(), i.stockNote(), i.catalogPriceId(), i.catalogProductCode(),
            i.source(), null /* catalogPrice */, null /* catalogCurrency */, i.catalogPriceUnit(),
            i.sqmPerPiece(), 1 /* weightMultiplier */, i.sourcedFromStock(), null /* stockSalePrice */,
            i.catalogThicknessMm(), i.catalogPcsPerBox(), i.catalogOriginCountryCode(),
            i.qtyNotDelivered(), i.notDeliveredReason());
    }

    @Transactional
    public TicketDto create(CreateTicketRequest request, UserPrincipal actor) {
        // Open to sales/sales_manager/canCreateQuotation-grant (not sales-only) -- see
        // DealEntryAccess's own Javadoc. This
        // is the ONE gate on this class that widens; every other SALES_ROLES check below is
        // deliberately untouched.
        DealEntryAccess.requireCanEnterDeal(actor, employeeAuth);
        return createDeal(request, actor);
    }

    /** Who may run the one-time pipeline import (spec 2026-11-15 §7.9). */
    private static final Set<String> PIPELINE_IMPORT_ROLES = Set.of("sales_manager", "ceo");

    /**
     * The pipeline import's way into {@link #create}: the SAME creation path (project required, real channel, valid
     * priority, owner eligibility, CREATED event, "สร้างดีล" activity, headline party), with one deliberate
     * difference — the gate is sales_manager / ceo instead of {@link DealEntryAccess}, because the CEO, who may run
     * the import, is not a deal-entry role. The owner must be named: an imported row always belongs to a rep.
     * Stated as a sales permission change in the PR body.
     *
     * <p><b>For the PR body:</b> through this method the CEO (and a sales_manager) can create deals OWNED BY OTHER
     * REPS — a capability the CEO does not have by hand. It is still limited to owners who are active and eligible
     * (the เจ้าของงาน picker's set, re-checked in {@link #createDeal} via {@code isEligibleDealOwner}), and the deal
     * still records the importer in {@code keyed_by}.
     */
    @Transactional
    public TicketDto createForPipelineImport(CreateTicketRequest request, UserPrincipal actor) {
        if (!PIPELINE_IMPORT_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (request.ownerEmployeeId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุเจ้าของงานที่นำเข้า");
        }
        return createDeal(request, actor);
    }

    private TicketDto createDeal(CreateTicketRequest request, UserPrincipal actor) {
        // V50: every new deal belongs to a โครงการ (one deal = one ticket; a project can hold many deals over time).
        // Pre-existing project-less tickets stay valid.
        if (request.projectId() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องเลือกโครงการก่อนสร้างงาน");
        }
        // A NEW deal must state a real channel -- it decides the deal's
        // route (DealRoute). The split is deliberate: "absent/blank" is refused at the API boundary
        // by @NotBlank on CreateTicketRequest.entryChannel, and THIS check guards the VALUE. Null is
        // still tolerated here on purpose: ~84 call sites across 72 test files build a request with
        // no channel, and making the service strict would mean editing all of them for a data-quality
        // rule (TicketServiceTest#create_stillToleratesNullEntryChannelAtServiceLevel pins this).
        // UNSPECIFIED passes EntryChannel.isValid (valid as STORED, e.g. legacy rows) but is not a
        // channel a caller may CHOOSE for a new deal.
        if (request.entryChannel() != null && !request.entryChannel().isBlank()
                && (!EntryChannel.isValid(request.entryChannel())
                    || EntryChannel.UNSPECIFIED.equals(request.entryChannel()))) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                EntryChannel.UNSPECIFIED.equals(request.entryChannel())
                    ? "ต้องระบุช่องทางรับงานที่แท้จริง (ออกแบบนำ / เจ้าของโครงการ / ผู้ซื้อตรง) ก่อนสร้างงาน"
                    : "ไม่รองรับช่องทางรับงาน '" + request.entryChannel() + "'");
        }
        // Guard priority the same way as entryChannel: an unvalidated value hits the chk_ticket_priority CHECK column
        // in the repository and fails closed (500). Null/blank is fine — the repository defaults it to NORMAL.
        if (request.priority() != null && !request.priority().isBlank()
                && !Priority.isValid(request.priority())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "ไม่รองรับระดับความสำคัญ '" + request.priority() + "'");
        }
        // The short create form (owner-approved drawing, 2026-11-16) starts a deal at S1 or S2 — nowhere else: from S3
        // the deal moves by its documents. A sales API contract change, stated in the PR body.
        String startStage = request.startStage() == null || request.startStage().isBlank()
            ? DealStage.LEAD_APPROACH : request.startStage();
        if (!DealStage.LEAD_APPROACH.equals(startStage) && !DealStage.SPEC_APPROVED.equals(startStage)
                && !DealStage.PROCUREMENT.equals(startStage)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "งานใหม่เริ่มได้ที่ S1 S2 หรือสั่งซื้อแล้วเท่านั้น");
        }
        // Mirrors @DecimalMin(exclusive 0) on the request for service-level callers that skip bean validation; without
        // it a non-positive value would hit chk_ticket_estimated_value and fail closed as a 500.
        if (request.estimatedValue() != null && request.estimatedValue().signum() <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "มูลค่าโดยประมาณต้องมากกว่า 0");
        }
        long ownerId = request.ownerEmployeeId() == null ? actor.id() : request.ownerEmployeeId();
        if (ownerId != actor.id()) {
            // Owner/keyer split (2026-11-05): the chosen owner must be someone who could have entered
            // this deal themselves: the SAME eligible set the เจ้าของงาน picker lists (active sales
            // division members + CREATE_QUOTATION holders).
            boolean eligible = tickets.isEligibleDealOwner(ownerId);
            if (!eligible) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ผู้ที่เลือกไม่สามารถเป็นเจ้าของงานได้");
            }
        }
        String code = tickets.nextTicketCode();
        long id = ownerId == actor.id()
            ? tickets.create(request, code, actor.id(), actor.name())
            : tickets.create(request, code, ownerId, actor.id(), actor.name());
        // The readiness gate has TWO halves — next_follow_up_at (collected on the request now) and "at least one
        // activity since the last stage change". A brand-new deal satisfied neither, so the rep's first forward move
        // always 400'd and the message was the first they heard of it.
        tickets.insertDealActivity(id, LocalDate.now(), "OTHER", "สร้างงาน", actor.id());
        if (DealStage.SPEC_APPROVED.equals(startStage)) {
            // Starting at S2 is allowed to exactly the people who may move a deal to S2 by hand: the SAME write gate
            // updateStage runs (requireStageWriteAccess, unchanged). A refusal throws inside this transaction, so the
            // deal created above rolls back. The readiness gate is deliberately not run: this is where the deal
            // starts, not a forward move (the "สร้างดีล" activity above would satisfy half of it anyway).
            TicketSummaryDto created = requireTicket(id).summary();
            requireStageWriteAccess(created, DealStage.SPEC_APPROVED, actor);
            tickets.updateSalesStage(id, DealStage.SPEC_APPROVED);
            tickets.addEvent(id, actor.id(), actor.name(),
                TicketEventKind.STAGE_CHANGED, created.salesStage(), DealStage.SPEC_APPROVED, "เริ่มที่ S2 · สเปคผ่าน");
        } else if (DealStage.PROCUREMENT.equals(startStage)) {
            // สั่งซื้อแล้ว: the deal ran before the portal. Same write gate as starting at S2 (a sales action), not the
            // import gate of PROCUREMENT itself; the pre_portal flag lets the later gates skip confirmation and deposit.
            TicketSummaryDto created = requireTicket(id).summary();
            requireStageWriteAccess(created, DealStage.SPEC_APPROVED, actor);
            tickets.updateSalesStage(id, DealStage.PROCUREMENT);
            becomePrePortal(id, request.preDeposit(), request.preDepositDate(), actor);
            tickets.addEvent(id, actor.id(), actor.name(),
                TicketEventKind.STAGE_CHANGED, created.salesStage(), DealStage.PROCUREMENT, "งานที่เดินมาก่อนใช้ระบบ");
        }
        // A newly created deal is always the rep's private draft, whether or not products were attached — import/CEO
        // are notified only once a PricingRequest is created and submitted against this ticket, never at deal-creation
        // time.
        return requireTicket(id);
    }

    /** Deprecated: ticket-level price-request submission has been replaced by the PricingRequest aggregate. Create
     * a pricing request via POST /api/tickets/{ticketId/pricing-requests} and submit it via POST
     * /api/pricing-requests/{id/submit} instead. */
    @Deprecated
    public TicketDto submit(long ticketId, UserPrincipal actor) {
        throw new ApiException(HttpStatus.CONFLICT,
            "การส่งขอราคาย้ายไปอยู่ที่คำขอราคา (PCR) แล้ว — กรุณาสร้างคำขอราคาจากหน้ารายละเอียดงานแทน");
    }

    /** Deprecated: intake pickup for the legacy submit → pickup → propose-price loop that #submit permanently
     * severed for new deals (always 409s from draft). Reachable only for the handful of pre-redesign tickets
     * stranded at submitted status; no @PostMapping route exposes this anymore. */
    @Deprecated
    @Transactional
    public TicketDto pickup(long ticketId, UserPrincipal actor) {
        requireRole(actor, IMPORT_ROLES);
        TicketSummaryDto s = loadAndVerifyStatus(ticketId, TicketStatus.SUBMITTED);
        requireActive(s);
        requireStatusAdvanced(
            tickets.transitionStatus(ticketId, TicketStatus.SUBMITTED, TicketStatus.IN_REVIEW));
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.PICKED_UP, TicketStatus.SUBMITTED, TicketStatus.IN_REVIEW, null);
        return requireTicket(ticketId);
    }

    /** Deprecated: superseded by the PricingRequest → FactoryQuote → PricingDecision chain
     * (th.co.glr.hr.pricingrequest.PricingRequestService, th.co.glr.hr.factoryquote.FactoryQuoteService,
     * th.co.glr.hr.pricingdecision.PricingDecisionService). */
    @Deprecated
    @Transactional
    public TicketDto proposePrice(long ticketId, ProposePriceRequest request, UserPrincipal actor) {
        if (!IMPORT_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        String currentStatus = s.status();
        if (!PROPOSE_ALLOWED_STATUSES.contains(currentStatus)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "เสนอราคาไม่ได้เมื่องานอยู่ในสถานะ '" + currentStatus + "'");
        }
        tickets.replaceItems(ticketId, request.items());
        String snapshot = buildItemSnapshot(request.items());
        boolean isRevision = !TicketStatus.IN_REVIEW.equals(currentStatus);
        String eventKind = isRevision ? TicketEventKind.PRICE_REVISED : TicketEventKind.PRICE_PROPOSED;
        // PROPOSE_ALLOWED_STATUSES is exactly {in_review, price_proposed, approved}; the middle one is the declared
        // price_proposed -> price_proposed self-edge (a re-proposal).
        requireStatusAdvanced(
            tickets.transitionStatus(ticketId, currentStatus, TicketStatus.PRICE_PROPOSED));
        tickets.addEventWithSnapshot(ticketId, actor.id(), actor.name(),
            eventKind, currentStatus, TicketStatus.PRICE_PROPOSED, request.note(), snapshot);
        notifications.notifyByRole("ceo", ticketId, "PRICE_PROPOSED",
            "Ticket " + s.code() + (isRevision ? " มีการแก้ไขราคาเสนอ — กรุณาตรวจสอบใหม่" : " มีราคาเสนอรอการอนุมัติ"));
        return requireTicket(ticketId);
    }

    private String buildItemSnapshot(List<TicketItemRequest> items) {
        try {
            record ItemSnap(String brand, String model, BigDecimal qty,
                            BigDecimal rawPrice, String rawCurrency, String rawUnit) {}
            var snaps = items.stream()
                .map(it -> new ItemSnap(it.brand(), it.model(), it.qty(),
                                        it.rawPrice(), it.rawCurrency(), it.rawUnit()))
                .toList();
            return objectMapper.writeValueAsString(snaps);
        } catch (Exception e) {
            return null;
        }
    }

    /** Deprecated: CEO price approval now happens on the PricingDecision aggregate — see
     * th.co.glr.hr.pricingdecision.PricingDecisionService#approve. Reachable only for legacy tickets stuck at
     * price_proposed; no controller route exposes this anymore. */
    @Deprecated
    @Transactional
    public TicketDto approve(long ticketId, UserPrincipal actor) {
        requireRole(actor, CEO_ROLES);
        TicketSummaryDto s = loadAndVerifyStatus(ticketId, TicketStatus.PRICE_PROPOSED);
        requireActive(s);
        tickets.approveItemPrices(ticketId);
        tickets.setHasEdits(ticketId, false);
        requireStatusAdvanced(
            tickets.transitionStatus(ticketId, TicketStatus.PRICE_PROPOSED, TicketStatus.APPROVED));
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.APPROVED, TicketStatus.PRICE_PROPOSED, TicketStatus.APPROVED, null);
        notifications.notifyEmployee(s.createdById(), ticketId, "APPROVED",
            "Ticket " + s.code() + " ได้รับการอนุมัติราคาแล้ว — กด Generate ใบเสนอราคาได้เลย");
        return requireTicket(ticketId);
    }

    /** Deprecated: CEO price rejection now happens on the PricingDecision aggregate — see
     * th.co.glr.hr.pricingdecision.PricingDecisionService#returnToImport. Reachable only for legacy tickets stuck
     * at price_proposed; no controller route exposes this anymore. */
    @Deprecated
    @Transactional
    public TicketDto reject(long ticketId, RejectRequest request, UserPrincipal actor) {
        requireRole(actor, CEO_ROLES);
        TicketSummaryDto s = loadAndVerifyStatus(ticketId, TicketStatus.PRICE_PROPOSED);
        requireActive(s);
        requireStatusAdvanced(
            tickets.transitionStatus(ticketId, TicketStatus.PRICE_PROPOSED, TicketStatus.IN_REVIEW));
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.REJECTED, TicketStatus.PRICE_PROPOSED, TicketStatus.IN_REVIEW, request.reason());
        notifications.notifyByRole("import", ticketId, "REJECTED",
            "Ticket " + s.code() + " ถูกตีกลับ — กรุณาแก้ไขราคาเสนอ");
        return requireTicket(ticketId);
    }

    /** Deprecated: ticket-native quotation generation, superseded by
     * th.co.glr.hr.customerquotation.CustomerQuotationService#create +
     * th.co.glr.hr.customerquotation.CustomerQuotationService#issue against the PricingRequest/PricingDecision chain. */
    @Deprecated
    @Transactional
    public TicketDto generateQuotation(long ticketId, GenerateQuotationRequest request, UserPrincipal actor) {
        if (request == null || request.recipientType() == null || request.recipientType().isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุผู้รับใบเสนอราคา");
        }
        String recipientType = request.recipientType().trim();
        if (!QuotationRecipient.isValid(recipientType) || QuotationRecipient.UNSPECIFIED.equals(recipientType)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับผู้รับใบเสนอราคา '" + recipientType + "'");
        }
        requireRole(actor, SALES_ROLES);
        TicketDto full = requireTicket(ticketId);
        TicketSummaryDto s = full.summary();
        requireActive(s);
        String fromStatus = s.status();
        if (!QUOTATION_ALLOWED_STATUSES.contains(fromStatus)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ออกใบเสนอราคาได้เฉพาะงานที่อยู่ในสถานะ 'approved' หรือ 'quotation_issued' เท่านั้น (สถานะปัจจุบัน: '" + fromStatus + "')");
        }
        if (!ownsDealOrHolder(s, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "เฉพาะเจ้าของงานเท่านั้นที่สามารถออกใบเสนอราคาได้");
        }
        boolean acceptedInChain = full.quotations().stream()
            .anyMatch(q -> recipientType.equals(q.recipientType()) && QuotationStatus.ACCEPTED.equals(q.docStatus()));
        boolean amendmentReasonRequired = acceptedInChain || s.paymentStatus() != null;
        if (amendmentReasonRequired && (request.amendmentReason() == null || request.amendmentReason().isBlank())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "ต้องระบุเหตุผลการแก้ไขใบเสนอราคาหลังลูกค้ายืนยันหรือมีใบที่ accepted แล้ว");
        }
        BigDecimal total = full.items().stream()
            .map(item -> {
                BigDecimal price = item.approvedPrice() != null ? item.approvedPrice() : BigDecimal.ZERO;
                return price.multiply(item.qty());
            })
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        String number = tickets.nextQuotationCode();
        QuotationDto created = tickets.createQuotation(ticketId, number, actor.id(), total, recipientType,
            blankToNull(request.recipientLabel()), blankToNull(request.paymentTerms()),
            blankToNull(request.leadTime()), blankToNull(request.deliveryTerms()), request.validityDate(),
            request.offerDate(), request.depositPercent(), request.deliveryLeadDays());

        // Freeze this quotation at issue time: item data + customer/project header, in the same transaction as
        // createQuotation, so a later ticket edit or customer- record change can never alter an already-issued
        // quotation's downloaded content.
        tickets.insertQuotationItems(created.id(), full.items());
        CustomerDto customer = s.customerId() != null ? customers.findById(s.customerId()).orElse(null) : null;
        // Freeze the displayed customer name from the ticket and contact details from the customer master at issue
        // time.
        String issuedCustomerName = s.customerName() != null && !s.customerName().isBlank()
            ? s.customerName()
            : (customer != null ? customer.name() : null);
        tickets.updateQuotationHeader(created.id(),
            issuedCustomerName,
            customer != null ? customer.address() : null,
            customer != null ? customer.taxId() : null,
            customer != null ? customer.phone() : null,
            s.projectName());

        String eventMessage = "recipient_type=" + recipientType + ", version=" + created.quotationVersion()
            + (request.amendmentReason() != null && !request.amendmentReason().isBlank()
                ? " — amendment: " + request.amendmentReason().trim()
                : "");
        // QUOTATION_ALLOWED_STATUSES is exactly {approved, quotation_issued}; the latter is the declared
        // quotation_issued -> quotation_issued self-edge (an amended re-issue).
        requireStatusAdvanced(
            tickets.transitionStatus(ticketId, fromStatus, TicketStatus.QUOTATION_ISSUED));
        tickets.addEventWithDocument(ticketId, actor.id(), actor.name(),
            TicketEventKind.QUOTATION_ISSUED, fromStatus, TicketStatus.QUOTATION_ISSUED, eventMessage,
            RelatedDocumentType.QUOTATION, created.id());
        String stage = stageForQuotationRecipient(recipientType);
        if (stage != null) {
            autoAdvanceStage(s, stage, actor);
        }
        return requireTicket(ticketId);
    }

    /** Deprecated: ticket-native "mark sent" tracking. No controller route exposes this anymore. */
    @Deprecated
    @Transactional
    public TicketDto markQuotationSent(long ticketId, long quotationId, String note, UserPrincipal actor) {
        return markQuotationLifecycle(ticketId, quotationId, QuotationStatus.SENT,
            TicketEventKind.QUOTATION_SENT, note, actor);
    }

    /** Deprecated: superseded by th.co.glr.hr.customerquotation.CustomerQuotationService#recordOutcome (outcome
     * ACCEPTED), which also correctly transitions the owning PricingRequest. No controller route exposes this
     * anymore. */
    @Deprecated
    @Transactional
    public TicketDto markQuotationAccepted(long ticketId, long quotationId, String note, UserPrincipal actor) {
        return markQuotationLifecycle(ticketId, quotationId, QuotationStatus.ACCEPTED,
            TicketEventKind.QUOTATION_ACCEPTED, note, actor);
    }

    /** Deprecated: superseded by th.co.glr.hr.customerquotation.CustomerQuotationService#recordOutcome (outcome
     * REJECTED). No controller route exposes this anymore. */
    @Deprecated
    @Transactional
    public TicketDto markQuotationRejected(long ticketId, long quotationId, String note, UserPrincipal actor) {
        return markQuotationLifecycle(ticketId, quotationId, QuotationStatus.REJECTED,
            TicketEventKind.QUOTATION_REJECTED, note, actor);
    }

    private TicketDto markQuotationLifecycle(long ticketId, long quotationId, String targetStatus,
                                             String eventKind, String note, UserPrincipal actor) {
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireQuotationWriteAccess(s, actor);
        requireActive(s);
        QuotationDto quotation = ticket.quotations().stream()
            .filter(q -> q.id() == quotationId)
            .findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบเสนอราคานี้"));
        if (!legalQuotationTransition(quotation.docStatus(), targetStatus)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ไม่สามารถเปลี่ยนใบเสนอราคาเป็น " + targetStatus + " จากสถานะ " + quotation.docStatus() + " ได้");
        }
        tickets.markQuotationStatus(ticketId, quotationId, targetStatus);
        String message = quotation.number() + " (" + quotation.recipientType() + ")"
            + (note != null && !note.isBlank() ? " — " + note.trim() : "");
        tickets.addEvent(ticketId, actor.id(), actor.name(), eventKind, s.status(), s.status(), message);
        return requireTicket(ticketId);
    }

    private boolean legalQuotationTransition(String currentStatus, String targetStatus) {
        if (QuotationStatus.SENT.equals(targetStatus)) {
            return QuotationStatus.ISSUED.equals(currentStatus) || QuotationStatus.SENT.equals(currentStatus);
        }
        if (QuotationStatus.ACCEPTED.equals(targetStatus) || QuotationStatus.REJECTED.equals(targetStatus)) {
            return QuotationStatus.ISSUED.equals(currentStatus) || QuotationStatus.SENT.equals(currentStatus);
        }
        return false;
    }

    // Renders the quotation from its issue-time snapshot when one exists (V49); falls back to live ticket data
    // only for pre-V49 quotations that predate the snapshot.
    public byte[] getQuotationXlsx(long ticketId, long quotationId, UserPrincipal actor) {
        var ctx = loadQuotationContext(ticketId, quotationId, actor);
        return quotationRenderer.toXlsx(ctx.ticket(), ctx.quotation(), ctx.customer());
    }

    public byte[] getQuotationPdf(long ticketId, long quotationId, UserPrincipal actor) {
        var ctx = loadQuotationContext(ticketId, quotationId, actor);
        return quotationRenderer.toPdf(ctx.ticket(), ctx.quotation(), ctx.customer());
    }

    private record QuotationRenderContext(TicketDto ticket, QuotationDto quotation, CustomerDto customer) {}

    private QuotationRenderContext loadQuotationContext(long ticketId, long quotationId, UserPrincipal actor) {
        // H1 lockdown: requireViewAccess refuses account outright, but the finance view links the deal's accepted
        // quotation here, so account gets a SCOPED path -- the deal must be inside its list scope.
        TicketDto ticket;
        if ("account".equals(actor.role())) {
            requireRole(actor, VIEWER_ROLES);
            ticket = requireTicket(ticketId);
            requireAccountScope(ticketId, actor);
        } else {
            ticket = requireViewAccess(ticketId, actor);
        }
        // Phase B: explicit denial rather than relying on projectForRole's stripped quotations list to fall through to
        // a "quotation not found" 404 — import downloading a quotation file is a permission question, not a lookup
        // miss.
        if (IMPORT_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        QuotationDto quotation = ticket.quotations().stream()
            .filter(q -> q.id() == quotationId)
            .findFirst()
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบใบเสนอราคานี้"));

        List<TicketItemDto> snapshotItems = tickets.findQuotationItemsByQuotationId(quotationId, ticketId);
        if (!snapshotItems.isEmpty()) {
            TicketRepository.QuotationHeaderSnapshot header = tickets.findQuotationHeaderSnapshot(quotationId)
                .orElse(new TicketRepository.QuotationHeaderSnapshot(null, null, null, null, null));
            String frozenCustomerName = header.customerName() != null
                ? header.customerName() : ticket.summary().customerName();
            String frozenProjectName = header.projectName() != null
                ? header.projectName() : ticket.summary().projectName();
            TicketSummaryDto frozenSummary =
                withCustomerAndProject(ticket.summary(), frozenCustomerName, frozenProjectName);
            TicketDto frozenTicket = new TicketDto(frozenSummary, snapshotItems, ticket.events(),
                ticket.quotation(), ticket.quotations());
            CustomerDto frozenCustomer = new CustomerDto(
                ticket.summary().customerId() != null ? ticket.summary().customerId() : 0L,
                frozenCustomerName, header.customerTaxId(), header.customerAddress(),
                null, header.customerPhone());
            return new QuotationRenderContext(frozenTicket, quotation, frozenCustomer);
        }

        // Legacy fallback: no snapshot rows (quotation issued before V49) — render from live data exactly as before
        // this change.
        CustomerDto customer = ticket.summary().customerId() != null
            ? customers.findById(ticket.summary().customerId()).orElse(null)
            : null;
        return new QuotationRenderContext(ticket, quotation, customer);
    }

    private TicketSummaryDto withCustomerAndProject(TicketSummaryDto s, String customerName, String projectName) {
        return new TicketSummaryDto(
            s.id(), s.code(), s.type(), s.title(), s.status(), s.priority(),
            s.createdById(), s.createdByName(), s.assignedToId(), s.assignedToName(),
            customerName, s.customerId(), s.projectId(), projectName,
            s.contactId(), s.contactName(), s.note(),
            s.createdAt(), s.updatedAt(), s.closedAt(), s.itemCount(), s.hasEdits(),
            s.paymentStatus(), s.fulfillmentStatus(),
            s.salesStage(), s.lostReason(), s.lostAt(), s.stageUpdatedAt(),
            s.lifecycle(), s.tenderRequirement(), s.depositPolicy(), s.depositPolicyReason(),
            s.entryChannel(), s.billingDate(), s.dueDate(), s.creditTermDays(),
            s.lastFollowUpAt(), s.nextFollowUpAt(), s.paymentStage(), s.amountPayable(),
            s.amountPaid(), s.amountOutstanding(), s.overdue(),
            s.closeConfirmedAt(), s.closeConfirmedByName(), s.invoiceOnFile(),
            s.cancelReason(), s.cancelledAt(),
            s.winProbabilityOverride(), s.designerName(), s.ownerName(), s.buyerName(), s.stale(),
            s.commissionRecorded(), s.reopenedAt(), s.reopenCount(), s.quotationOnly(),
            s.paymentDueDate(), s.paymentDueBasis(), s.paymentDueCreditDays(),
            s.liveDirectQuotation(), s.quotedRecipients(), s.depositDue(), s.keyedById(),
            s.stageChangedInRange(), s.activityInRange(), s.lastActivityAt(), s.pauseReturnOn(), s.estimatedValue(),
            s.expectedQuarter(), s.receiptSource(), s.parentTicketId(), s.parentCode(), s.childKind(), s.addOnCount());
    }

    /** Closing is a three-party sequence, not one person's decision: the goods must be delivered, the balance paid,
     * the invoice on file, ฝ่ายบัญชี must confirm, and the CEO must verify. Sales no longer closes deals. Throws
     * if the deal is not ready; returns quietly if it is. */
    private void requireClosePrerequisites(TicketSummaryDto s) {
        String st = s.status();
        // IR goods on no deal line hold the deal open on every path, the legacy one included (it has no delivery gate of its own)
        List<TicketRepository.UnlinkedGoods> unlinked = tickets.unlinkedGoods(s.id());
        if (!unlinked.isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "ปิดงานไม่ได้: " + unlinkedGoodsMessage(unlinked), Map.of("code", "UNLINKED_IR_GOODS"));
        }
        // Legacy path: status=DOCUMENT_ISSUED — only for pre-dual-track tickets
        // (paymentStatus never set) or fully-paid ones. A mid-track ticket that
        // reached document_issued must NOT close unpaid;
        // recover it via revision or cancel. These predate the delivery and invoice
        // tracks entirely, so requiring either would strand them permanently.
        boolean legacyOk = TicketStatus.DOCUMENT_ISSUED.equals(st)
            && (s.paymentStatus() == null || "FULLY_PAID".equals(s.paymentStatus()));
        boolean dualTrackOk = TicketStatus.QUOTATION_ISSUED.equals(st)
            && "FULLY_PAID".equals(s.paymentStatus())
            && deliveryGateComplete(s);
        if (!legacyOk && !dualTrackOk) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ปิดงานไม่ได้: ต้องรับเงินครบและส่งมอบสินค้าครบก่อน");
        }
        if (s.amountOutstanding() != null && s.amountOutstanding().signum() > 0) {
            throw new ApiException(HttpStatus.CONFLICT, "ปิดงานไม่ได้: ยังมียอดค้างชำระ");
        }
        // The invoice is produced externally and uploaded here; legacy deals predate it.
        if (dualTrackOk && !s.invoiceOnFile()) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ปิดงานไม่ได้: ยังไม่ได้แนบใบกำกับภาษี (ฝ่ายบัญชีต้องอัปโหลดก่อน)");
        }
    }

    /** ฝ่ายบัญชี confirms the deal is ready to close. Step 1 of 2. */
    @Transactional
    public TicketDto confirmCloseReady(long ticketId, UserPrincipal actor) {
        requireRole(actor, CLOSE_CONFIRM_ROLES);
        requireAccountScope(ticketId, actor);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        if (s.closeConfirmedAt() != null) {
            throw new ApiException(HttpStatus.CONFLICT, "ยืนยันปิดงานไปแล้ว — รอ CEO ตรวจสอบ");
        }
        requireClosePrerequisites(s);
        tickets.confirmClose(ticketId, actor.id());
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.CLOSE_CONFIRMED, s.status(), s.status(),
            "ฝ่ายบัญชียืนยันพร้อมปิดงาน — รอ CEO ตรวจสอบ");
        // Hand-off: the CEO's verification is the next (and last) step.
        notifications.notifyByRoleAtLink("ceo", TicketEventKind.CLOSE_READY_FOR_CEO,
            "ฝ่ายบัญชี (" + actor.name() + ") ยืนยันว่างานนี้รับเงินครบและพร้อมปิดแล้ว\n"
                + DealNoticeText.dealLabel(s.code(), s.customerName())
                + (s.amountPayable() == null ? "" : " · ยอดรวม " + ThaiText.money(s.amountPayable()) + " บาท")
                + "\nสิ่งที่ต้องทำต่อ: ตรวจสอบและยืนยันปิดงาน",
            "/tickets/" + ticketId);
        return requireTicket(ticketId);
    }

    /** Withdraw the confirmation before the CEO acts. The /api/tickets entrypoint: ceo only since the H1 lockdown
     * -- account revokes through #financeRevokeCloseConfirmation instead. */
    @Transactional
    public TicketDto revokeCloseConfirmation(long ticketId, String note, UserPrincipal actor) {
        requireRole(actor, CEO_ROLES);
        return revokeCloseConfirmationInternal(ticketId, note, actor);
    }

    /** The finance entrypoint (account or ceo; account row-scoped) -- same business logic. */
    @Transactional
    public TicketDto financeRevokeCloseConfirmation(long ticketId, String note, UserPrincipal actor) {
        requireRole(actor, ACCOUNT_ROLES);
        requireAccountScope(ticketId, actor);
        return revokeCloseConfirmationInternal(ticketId, note, actor);
    }

    private TicketDto revokeCloseConfirmationInternal(long ticketId, String note, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        if (s.closeConfirmedAt() == null) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ยังไม่ได้ยืนยันปิดงาน");
        }
        tickets.clearCloseConfirmation(ticketId);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.CLOSE_CONFIRM_REVOKED, s.status(), s.status(), blankToNull(note));
        // The confirmation is withdrawn, so whoever did NOT withdraw it must not be left with a stale
        // "รอ CEO ตรวจสอบ" / "พร้อมปิด" bell: the CEO if account revoked, account if the CEO revoked.
        String suffix = noteSuffix(note);
        String label = DealNoticeText.dealLabel(s.code(), s.customerName());
        if ("ceo".equals(actor.role())) {
            notifications.notifyByRoleAtLink("account", TicketEventKind.CLOSE_CONFIRMATION_REVOKED,
                "CEO (" + actor.name() + ") ถอนการยืนยันพร้อมปิดงานแล้ว" + suffix + "\n" + label
                    + "\nสิ่งที่ต้องทำต่อ: ตรวจสอบเหตุผล แล้วยืนยันพร้อมปิดงานใหม่เมื่อพร้อม",
                "/finance/deals/" + ticketId, actor.id());
        } else {
            notifications.notifyByRoleAtLink("ceo", TicketEventKind.CLOSE_CONFIRMATION_REVOKED,
                "ฝ่ายบัญชี (" + actor.name() + ") ถอนการยืนยันพร้อมปิดงานแล้ว" + suffix + "\n" + label
                    + "\nแจ้งเพื่อทราบ ยังไม่ต้องตรวจสอบปิดงาน — รอฝ่ายบัญชียืนยันใหม่",
                "/tickets/" + ticketId, actor.id());
        }
        return requireTicket(ticketId);
    }

    /** CEO verifies and the deal is closed. Step 2 of 2. The CEO verifies, never overrides: every prerequisite is
     * re-checked here, so a deal that regressed between the two signatures (a refund, a returned delivery, a
     * deleted invoice) cannot slip through on a stale confirmation. */
    @Transactional
    public TicketDto verifyClose(long ticketId, UserPrincipal actor) {
        requireRole(actor, CEO_ROLES);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        if (s.closeConfirmedAt() == null) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ปิดงานไม่ได้: ต้องให้ฝ่ายบัญชียืนยันก่อน");
        }
        requireClosePrerequisites(s);
        // requireClosePrerequisites admits exactly {quotation_issued, document_issued}, which are the only two states
        // TicketStatus.ALLOWED lets reach CLOSED.
        requireStatusAdvanced(tickets.transitionStatus(ticketId, s.status(), TicketStatus.CLOSED));
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.CLOSED, s.status(), TicketStatus.CLOSED, "CEO ตรวจสอบและปิดงาน");
        tickets.updateLifecycle(ticketId, DealLifecycle.COMPLETED);
        // FYI to the rep and account that the CEO closed it. (Commission is keyed to the CLOSED_PAID
        // stage, not to this close, so the message makes no commission claim.)
        String closed = "CEO (" + actor.name() + ") ตรวจสอบและปิดงานเรียบร้อยแล้ว\n"
            + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\n" + DealNoticeText.FYI;
        if (s.createdById() != actor.id()) {
            notifications.notifyEmployeeAtLink(s.createdById(), TicketEventKind.DEAL_CLOSED, closed, "/tickets/" + ticketId);
        }
        notifications.notifyByRoleAtLink("account", TicketEventKind.DEAL_CLOSED, closed,
            "/finance/deals/" + ticketId, actor.id());
        return requireTicket(ticketId);
    }

    // ── Dual-track transitions (ข้อ 13) ─────────────────────────────────────

    @Transactional
    public TicketDto confirmCustomer(long ticketId, UserPrincipal actor) {
        return confirmCustomer(ticketId, null, null, actor);
    }

    /** {@link #confirmCustomer} for a caller that knows the confirmed quotation; see
     * {@link #applyCustomerConfirmation} for what its number and deposit percent do. */
    @Transactional
    public TicketDto confirmCustomer(long ticketId, String quotationNumber, Integer quotationDepositPercent,
                                     UserPrincipal actor) {
        requireRole(actor, SALES_ROLES);
        TicketSummaryDto s = loadAndVerifyStatus(ticketId, TicketStatus.QUOTATION_ISSUED);
        requireActive(s);
        requireOwner(s, actor);
        TicketDto confirmed = applyCustomerConfirmation(ticketId, s, quotationNumber, quotationDepositPercent, actor);
        return s.paymentStatus() == null ? catchUpPayments(ticketId, actor) : confirmed;
    }

    /**
     * Money recorded before the order was confirmed leaves {@code payment_status} null, so the status walks to what the
     * receipts on file already cover as the last step of a first confirmation (after the deposit policy has settled).
     * Public for the callers of {@link #confirmCustomerForPromotedQuotation}: the rep's confirm, {@code OrderAutoConfirm}
     * and {@code PrePortal} (whose confirm switches the policy after the entry point has returned).
     */
    @Transactional
    public TicketDto catchUpPayments(long ticketId, UserPrincipal actor) {
        reconcilePaymentStatus(ticketId, actor, true);
        return requireTicket(ticketId);
    }

    /**
     * The SAME customer-confirmation effects as {@link #confirmCustomer} (payment track
     * {@code null -> CUSTOMER_CONFIRMED}, the deposit policy following the quotation's percent,
     * stage auto-advance to {@code ORDER_RECEIVED}), for the
     * ONE caller that has already made its own authorization decision:
     * {@code DealQuotationService#confirmOrderFromDirectQuotation}.
     *
     * <p><strong>Why a second entry point instead of calling {@link #confirmCustomer}:</strong>
     * that method's gate is sales-role AND deal-owner only. Promotion's audience is wider
     * — the owning rep, any {@code sales_manager}, or a {@code CREATE_QUOTATION} grantee
     * (the same audience that may write the direct quotation, {@code
     * DealQuotationService#requireEditAccess}) — and a sales_manager promoting a rep's approved
     * quotation would otherwise hit {@link #confirmCustomer}'s owner 403 halfway through the
     * promotion transaction. {@link #confirmCustomer}'s own public gate is unchanged;
     * this method simply skips the role/owner half, keeping the status ({@code quotation_issued})
     * and lifecycle ({@code ACTIVE}) preconditions.
     *
     * <p><strong>Performs NO authorization of its own.</strong> It is not routed by any controller
     * and must never be: every caller is responsible for having authorized {@code actor} against
     * this ticket first. Today that is exactly one call site, inside the same transaction as the
     * gate it relies on.
     */
    @Transactional
    public TicketDto confirmCustomerForPromotedQuotation(long ticketId, String quotationNumber,
                                                         Integer quotationDepositPercent, UserPrincipal actor) {
        return confirmCustomerForPromotedQuotation(ticketId, quotationNumber, quotationDepositPercent, actor, false);
    }

    /** {@code anyOpenStatus}: the first request of a pre-portal deal, whose ticket may sit in any status but closed or
     * cancelled (the caller left it as it was); false keeps the {@code quotation_issued} requirement. */
    @Transactional
    public TicketDto confirmCustomerForPromotedQuotation(long ticketId, String quotationNumber,
                                                         Integer quotationDepositPercent, UserPrincipal actor,
                                                         boolean anyOpenStatus) {
        TicketSummaryDto s = anyOpenStatus ? requireTicket(ticketId).summary()
            : loadAndVerifyStatus(ticketId, TicketStatus.QUOTATION_ISSUED);
        requireActive(s);
        // No payment catch up here: the callers run it once the confirm is final (an old deal's policy is switched after).
        return applyCustomerConfirmation(ticketId, s, quotationNumber, quotationDepositPercent, actor);
    }

    /**
     * The shared body of {@link #confirmCustomer} and {@link #confirmCustomerForPromotedQuotation},
     * so the two cannot drift.
     *
     * <p>The first confirmation applies the confirmed quotation's deposit
     * percent to the policy ({@link #followQuotationDepositPolicy}), so a ไม่รับมัดจำ (0%) deal takes
     * the no-deposit path through the import-request and final-payment gates without a manual
     * {@link #waiveDeposit}. It runs after the {@code null -> CUSTOMER_CONFIRMED} advance, an edge
     * both paths share, so every later advance reads the synced policy.
     */
    private TicketDto applyCustomerConfirmation(long ticketId, TicketSummaryDto s, String quotationNumber,
                                                Integer quotationDepositPercent, UserPrincipal actor) {
        // Never downgrade the payment track: once past CUSTOMER_CONFIRMED, re-confirming would reset paymentStatus and
        // deadlock the later transitions.
        if (s.paymentStatus() != null && !"CUSTOMER_CONFIRMED".equals(s.paymentStatus())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ขั้นตอนการรับชำระเงินผ่านสถานะ CUSTOMER_CONFIRMED ไปแล้ว");
        }
        // Idempotent no-op when already CUSTOMER_CONFIRMED: PaymentTrack has no CUSTOMER_CONFIRMED ->
        // CUSTOMER_CONFIRMED self-loop (unlike DEPOSIT_NOTICE_ISSUED's one legal revision loop), so re-confirming must
        // skip the write and the event entirely rather than attempt an edge the machine does not recognise.
        boolean firstConfirmation = !"CUSTOMER_CONFIRMED".equals(s.paymentStatus());
        if (firstConfirmation) {
            int rows = tickets.advancePaymentStatus(
                ticketId, s.depositPolicy(), s.paymentStatus(), PaymentTrack.CUSTOMER_CONFIRMED);
            requirePaymentAdvanced(rows);
            tickets.addEvent(ticketId, actor.id(), actor.name(),
                TicketEventKind.CUSTOMER_CONFIRMED, s.status(), s.status(), null);
            followQuotationDepositPolicy(ticketId, quotationNumber, quotationDepositPercent, actor);
        }
        // Deal pipeline (V50): a confirmed PO advances the deal — guarded no-op inside.
        autoAdvanceStage(s, DealStage.ORDER_RECEIVED, actor);
        // No deposit to wait for (0% quotation, or a policy already waived): an all-stock deal goes
        // straight to delivery. `s` is stale here (the policy may have just changed), so re-read.
        TicketSummaryDto confirmed = requireTicket(ticketId).summary();
        if (DepositPolicy.bypassesDepositNotice(confirmed.depositPolicy())) {
            // Hand-off: no deposit notice will ever reach account for this order, so say so once.
            if (firstConfirmation) {
                notifications.notifyByRoleAtLink("account", TicketEventKind.ORDER_CONFIRMED_NO_DEPOSIT,
                    "ลูกค้ายืนยันคำสั่งซื้อแล้ว และงานนี้ไม่เก็บเงินมัดจำ จึงจะไม่มีใบแจ้งรับมัดจำ\n"
                        + DealNoticeText.dealLabel(confirmed.code(), confirmed.customerName())
                        + "\nแจ้งเพื่อทราบ ยอดเต็มจะเรียกเก็บด้วยใบแจ้งหนี้เมื่อสินค้าพร้อมส่ง",
                    "/finance/deals/" + ticketId);
            }
            routeAllStockDealToDelivery(ticketId, actor);
            // A deposit waived by approval before the order was confirmed: straight to รอส่ง, as decideDepositWaiver does.
            if (tickets.latestDepositWaiver(ticketId).filter(w -> "APPROVED".equals(w.status())).isPresent()) {
                autoAdvanceStage(requireTicket(ticketId).summary(), DealStage.DELIVERY_SCHEDULING, actor);
            }
        }
        return requireTicket(ticketId);
    }

    /**
     * While the payment track is at
     * CUSTOMER_CONFIRMED, a deposit policy the SYSTEM owns follows the deal's quotation. ไม่รับมัดจำ
     * (0%) means NOT_REQUIRED; any deposit means REQUIRED. Called at the first confirmation only (while the
     * confirmation stands the confirmed direct quotation cannot be revised or replaced; an undo,
     * {@code DealQuotationService#undoOrderConfirmation}, reverses a system flip and the next confirmation re-applies it).
     *
     * <p>A policy a person chose ({@link #waiveDeposit}: WAIVED, CREDIT_CUSTOMER, or a typed
     * NOT_REQUIRED) is never touched, nor is a policy saying the deposit was taken outside the portal, and nothing moves once a deposit notice is out. All are
     * enforced by the repository's compare-and-set ({@link TicketRepository
     * #syncDepositPolicyFromQuotation}), which also loses cleanly to a waiver that commits first:
     * 0 rows, no event. A null percent (a legacy quotation) changes nothing.
     *
     * <p>Performs NO authorization: each caller has already authorized {@code actor}, who is
     * recorded on the event only (the row's {@code deposit_policy_set_by} stays NULL).
     */
    @Transactional
    public void followQuotationDepositPolicy(long ticketId, String quotationNumber, Integer depositPercent,
                                             UserPrincipal actor) {
        if (depositPercent == null) {
            return;
        }
        boolean noDeposit = depositPercent == 0;
        String policy = noDeposit ? DepositPolicy.NOT_REQUIRED : DepositPolicy.REQUIRED;
        String reason = TicketRepository.followedPolicyReason(quotationNumber, depositPercent);
        String expected = noDeposit ? DepositPolicy.REQUIRED : DepositPolicy.NOT_REQUIRED;
        if (tickets.syncDepositPolicyFromQuotation(ticketId, expected, policy, reason) == 1) {
            String stage = requireTicket(ticketId).summary().salesStage();
            tickets.addEvent(ticketId, actor.id(), actor.name(),
                TicketEventKind.POLICY_CHANGED, stage, stage, TicketRepository.followedPolicyNote(policy, reason));
        }
    }

    /** The receipt source of the deposit a rep says was received outside the portal. */
    public static final String PRE_PORTAL_SOURCE = "PRE_PORTAL";
    private static final String PRE_PORTAL_NOTICE = "DEAL_PRE_PORTAL";

    /** The deposit entered when a deal becomes pre-portal: required, 0 or more, at most 2 decimals. */
    public static BigDecimal requirePreDeposit(BigDecimal deposit) {
        if (deposit == null || deposit.signum() < 0 || deposit.stripTrailingZeros().scale() > 2) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "ใส่มัดจำที่รับแล้วก่อนใช้ระบบ (0 ถ้ายังไม่ได้รับ) เป็นตัวเลขไม่ติดลบ ทศนิยมไม่เกิน 2 ตำแหน่ง");
        }
        return deposit.setScale(2, java.math.RoundingMode.HALF_UP);
    }

    /** The deposit and the day it was received: the date is required when the amount is above 0 and is not in the future (Asia/Bangkok). */
    public static BigDecimal requirePreDeposit(BigDecimal deposit, java.time.LocalDate receivedOn) {
        BigDecimal amount = requirePreDeposit(deposit);
        if (amount.signum() > 0) {
            if (receivedOn == null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ใส่วันที่ได้รับมัดจำ");
            }
            if (receivedOn.isAfter(bangkokDate(Instant.now()))) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่ได้รับมัดจำต้องไม่เป็นวันในอนาคต");
            }
        }
        return amount;
    }

    /**
     * A deal becomes pre-portal (the สั่งซื้อแล้ว start, or the first request on an old deal): the flag, the deposit the
     * customer already paid outside the portal as ONE DEPOSIT receipt of source PRE_PORTAL (nothing when 0), and a bell to
     * account, sales manager, the warehouse manager ({@link WarehouseStaff#managerRecipientIds})
     * and every invoice issuer, one bell per person. Performs NO authorization: the caller has authorized {@code actor}.
     * The caller takes the advisory lock (if it confirms the order) BEFORE calling, then this writes the ticket row.
     */
    @Transactional
    public void becomePrePortal(long ticketId, BigDecimal deposit, java.time.LocalDate receivedOn, UserPrincipal actor) {
        BigDecimal amount = requirePreDeposit(deposit, receivedOn);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        tickets.markPrePortal(ticketId);
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED, s.status(), s.status(),
            TicketRepository.PRE_PORTAL_MARK_NOTE);
        if (amount.signum() > 0) {
            long receiptId = tickets.insertSourcedReceipt(ticketId, "DEPOSIT", amount, actor.id(),
                receivedOn.atStartOfDay(java.time.ZoneId.of("Asia/Bangkok")).toInstant(), null, null, PRE_PORTAL_SOURCE);
            tickets.addEventWithDocument(ticketId, actor.id(), actor.name(), TicketEventKind.PAYMENT_RECORDED,
                s.status(), s.status(), "kind=DEPOSIT, amount=" + amount + " — มัดจำที่รับแล้วก่อนใช้ระบบ",
                RelatedDocumentType.PAYMENT_RECEIPT, receiptId);
            tickets.applyReceiptToExpectedPayments(ticketId, "DEPOSIT", amount, receivedOn, receiptId);
        }
        String message = actor.name() + " ตั้งงานเป็นงานที่เดินมาก่อนใช้ระบบ · มัดจำที่รับแล้ว " + ThaiText.money(amount) + " บาท\n"
            + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\nแจ้งเพื่อทราบ ไม่ต้องดำเนินการ";
        java.util.Set<Long> direct = new java.util.LinkedHashSet<>();
        direct.addAll(WarehouseStaff.managerRecipientIds(employeeAuth));
        direct.addAll(th.co.glr.hr.auth.TaxInvoiceIssuer.withPlanner(notifications.taxInvoiceIssuerIds(), employeeAuth));
        direct.remove(actor.id());
        direct.forEach(id -> notifications.notifyEmployeeAtLink(id, PRE_PORTAL_NOTICE, message, "/tickets/" + ticketId));
        long[] skip = java.util.stream.LongStream.concat(java.util.stream.LongStream.of(actor.id()),
            direct.stream().mapToLong(Long::longValue)).toArray();
        notifications.notifyByRoleAtLink("account", PRE_PORTAL_NOTICE, message, "/finance/deals/" + ticketId, skip);
        notifications.notifyByRoleAtLink("sales_manager", PRE_PORTAL_NOTICE, message, "/tickets/" + ticketId, skip);
    }

    /** Turns a lost payment-track compare-and-set race into a 409. */
    private void requirePaymentAdvanced(int rows) {
        if (rows == 0) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ขั้นตอนการรับชำระเงินถูกเปลี่ยนโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
    }

    /** Turns a lost ticket-status compare-and-set race into a 409, mirroring #requirePaymentAdvanced. */
    private void requireStatusAdvanced(int rows) {
        if (rows == 0) {
            throw new ApiException(HttpStatus.CONFLICT,
                "สถานะงานถูกเปลี่ยนโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
    }

    // NOTE: the former issueDepositNotice endpoint (advance payment track with no document) was removed — issuing
    // the real deposit-notice document (DepositNoticeService.issue) is now the single action that sets
    // paymentStatus=DEPOSIT_NOTICE_ISSUED.

    @Transactional
    public TicketDto confirmDepositPaid(long ticketId, UserPrincipal actor) {
        return confirmDepositPaid(ticketId, actor, false);
    }

    @Transactional
    public TicketDto confirmDepositPaid(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate) {
        return confirmDepositPaid(ticketId, actor, confirmPossibleDuplicate, null);
    }

    /** How far over the deal's payable a received deposit may take the deal without the overpayment confirm (a 100%
     * deposit paid a few satang over). Never a limit on the amount itself (Ploy 12-01: any amount above 0). */
    static final BigDecimal DEPOSIT_RECEIVED_TOLERANCE = BigDecimal.ONE;

    /** {@code receivedAmount}: what accounting actually received, any amount above 0 (Ploy 12-01); null records the
     * notice's total as before. Correctable afterwards with {@link #editDepositAmount}. */
    @Transactional
    public TicketDto confirmDepositPaid(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate,
                                        BigDecimal receivedAmount) {
        return confirmDepositPaid(ticketId, actor, confirmPossibleDuplicate, receivedAmount, null);
    }

    /** {@code receivedAt}: when the money came in (the slip's date); null = now. */
    @Transactional
    public TicketDto confirmDepositPaid(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate,
                                        BigDecimal receivedAmount, Instant receivedAt) {
        requireMoneyRecorder(ticketId, actor);
        requireAccountScope(ticketId, actor);
        // Lock before the already-confirmed check: two concurrent confirms must not both pass it and record two receipts.
        tickets.lockTicketForUpdate(ticketId);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        if (PaymentTrack.DEPOSIT_PAID.equals(s.paymentStatus())
                || PaymentTrack.AWAITING_FINAL_PAYMENT.equals(s.paymentStatus())
                || PaymentTrack.FULLY_PAID.equals(s.paymentStatus())
                || (s.paymentStatus() == null && tickets.hasDepositConfirmReceipt(ticketId))) {
            throw new ApiException(HttpStatus.CONFLICT, "ยืนยันรับมัดจำไปแล้ว");
        }
        var notice = tickets.latestIssuedDepositNotice(ticketId).orElse(null);
        // The deal payable is VAT-inclusive, so with a notice the receipt defaults to its total_payable (deposit + VAT),
        // not the pre-VAT deposit_amount. With no notice the amount received must be typed.
        BigDecimal noticeAmount = notice != null ? notice.totalPayable() : null;
        BigDecimal amount = noticeAmount;
        String note = "ยืนยันรับมัดจำ";
        if (receivedAmount != null) {
            BigDecimal received = receivedAmount.setScale(2, java.math.RoundingMode.HALF_UP);
            if (received.signum() <= 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดที่รับจริงต้องมากกว่า 0");
            }
            note = depositConfirmNote(received, noticeAmount);
            amount = received;
        } else if (noticeAmount == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุยอดที่รับจริง");
        }
        if (amount.signum() <= 0) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ไม่พบยอดมัดจำสำหรับบันทึกรับชำระ");
        }
        // A surplus inside the tolerance (a 100% deposit paid a few satang over) is this same deposit, not an
        // overpayment to acknowledge; the note above already says what came in.
        // Only while the deal as a whole ends up under 1 baht over its payable: the shared writer's override covers the
        // deal's whole excess, so receipts already over the payable are refused as before, never waved through here.
        boolean surplusWithinTolerance = noticeAmount != null && amount.compareTo(noticeAmount) > 0
            && nullToZero(tickets.sumPaid(ticketId)).add(amount).subtract(payableAmount(ticket))
                .compareTo(DEPOSIT_RECEIVED_TOLERANCE) < 0;
        RecordPaymentRequest request = new RecordPaymentRequest(
            "DEPOSIT", amount, receivedAt, note, notice != null ? notice.id() : null, null, surplusWithinTolerance);
        return recordPaymentInternal(ticketId, request, actor, confirmPossibleDuplicate);
    }

    /** The ยืนยันรับมัดจำ receipt's note; it also names the receipt {@link TicketRepository#editableDepositReceipt} finds. */
    private static String depositConfirmNote(BigDecimal received, BigDecimal noticeTotal) {
        return noticeTotal == null || received.compareTo(noticeTotal) == 0 ? "ยืนยันรับมัดจำ"
            : "ยืนยันรับมัดจำ (รับจริง " + ThaiText.money(received) + " จากยอดแจ้ง " + ThaiText.money(noticeTotal) + " บาท)";
    }

    /** What {@link #editDepositAmount} changed, for the caller's audit row. */
    public record DepositAmountEdit(long receiptId, BigDecimal before, BigDecimal after, SplitReceipt split) {}

    /** The goods BALANCE receipt split out of the deposit, after this change: {@code receiptId} null and {@code amount} 0
     * when a raise took all of it back. {@code amountBefore} 0 on a first split. */
    public record SplitReceipt(Long receiptId, BigDecimal amountBefore, BigDecimal amount, String invoiceNumber, String reason) {}

    /** True while account may still correct the deal's ยืนยันรับมัดจำ receipt: the gates {@link #editDepositAmount} checks. */
    public boolean depositAmountEditable(long ticketId, TicketSummaryDto s) {
        return DealLifecycle.ACTIVE.equals(s.lifecycle()) && tickets.isInAccountScope(ticketId)
            && tickets.editableDepositReceipt(ticketId).isPresent();
    }

    /**
     * Accounting corrects the amount on the deal's ยืนยันรับมัดจำ receipt (Ploy 12-01): account only, any amount above 0,
     * until a remaining-balance invoice is issued (its amount was worked out from this deposit). The balance follows
     * from the receipts; the stage and payment status never move back, so a cut that would leave a FULLY_PAID deal short
     * is refused. The edit is a PAYMENT_RECORDED event on the
     * receipt (old and new amount); the caller writes the audit row.
     */
    @Transactional
    public DepositAmountEdit editDepositAmount(long ticketId, UserPrincipal actor, BigDecimal newAmount) {
        return editDepositAmount(ticketId, actor, newAmount, false, null, null);
    }

    /**
     * {@code splitRemainder}: for a cut that would leave a FULLY_PAID deal short, the difference is recorded in the same
     * step as a BALANCE receipt carved out of the deposit (same transfer), so the total received does not change; a later
     * cut adds to that same receipt. With such a receipt, a raise takes money back out of it first (deleting it at 0) and
     * only what goes beyond it is new money.
     * {@code invoiceDeliveryRequestId} optionally names the tax invoice the goods part paid; {@code reason} is required.
     */
    @Transactional
    public DepositAmountEdit editDepositAmount(long ticketId, UserPrincipal actor, BigDecimal newAmount,
                                               boolean splitRemainder, Long invoiceDeliveryRequestId, String reason) {
        requireMoneyRecorder(ticketId, actor);
        requireAccountScope(ticketId, actor);
        tickets.lockTicketForUpdate(ticketId);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        // Checked after rounding: 0.001 rounds to 0.00, which the receipt's amount > 0 check would refuse with a 500.
        BigDecimal amount = newAmount == null ? null : newAmount.setScale(2, java.math.RoundingMode.HALF_UP);
        if (amount == null || amount.signum() <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดที่รับจริงต้องมากกว่า 0");
        }
        var receipt = tickets.editableDepositReceipt(ticketId).orElseThrow(() -> new ApiException(HttpStatus.CONFLICT,
            "ปรับยอดรับเงินไม่ได้แล้ว: ออกใบแจ้งหนี้ส่วนที่เหลือแล้ว หรือยังไม่ได้ยืนยันรับมัดจำ"));
        BigDecimal delta = amount.subtract(receipt.amount());
        if (delta.signum() == 0 && !splitRemainder) {
            return new DepositAmountEdit(receipt.receiptId(), receipt.amount(), amount, null);
        }
        boolean wasFullyPaid = PaymentTrack.FULLY_PAID.equals(s.paymentStatus());
        BigDecimal payable = payableAmount(ticket);
        BigDecimal paidBefore = nullToZero(tickets.sumPaid(ticketId));
        // The goods receipt already split out of this deposit (the newest, should old data hold several).
        var goodsRow = splitRemainder ? tickets.splitReceiptOf(receipt.receiptId()).orElse(null) : null;
        BigDecimal goodsBefore = goodsRow == null ? BigDecimal.ZERO : goodsRow.amount();
        BigDecimal takeBack = delta.signum() > 0 ? delta.min(goodsBefore) : BigDecimal.ZERO;
        BigDecimal newPaid = paidBefore.add(delta).subtract(takeBack);
        if (newPaid.signum() < 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดรับชำระสุทธิห้ามติดลบ");
        }
        // The payment status never moves back (Ploy 12-01), so a cut may not leave a FULLY_PAID deal short: the
        // document chain and the tax-invoice void read that flag, not the ledger.
        boolean cutsShort = wasFullyPaid && delta.signum() < 0 && newPaid.compareTo(payable) < 0;
        String splitReason = null;
        String invoiceNumber = null;
        if (splitRemainder) {
            if (!cutsShort && !(wasFullyPaid && delta.signum() > 0 && goodsRow != null)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "แบ่งยอดได้เฉพาะงานที่ชำระครบแล้วและยอดมัดจำใหม่ทำให้ยอดรับไม่ครบ");
            }
            splitReason = reason == null ? "" : reason.strip();
            if (splitReason.isEmpty()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุเหตุผลในการแบ่งยอด");
            }
            if (splitReason.length() > 300) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "เหตุผลยาวได้ไม่เกิน 300 ตัวอักษร");
            }
            if (invoiceDeliveryRequestId != null) {
                invoiceNumber = tickets.issuedTaxInvoices(ticketId).stream()
                    .filter(i -> i.deliveryRequestId() == invoiceDeliveryRequestId.longValue())
                    .map(TicketRepository.IssuedTaxInvoice::number).findFirst()
                    .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "ใบกำกับ "
                        + tickets.voidedInvoiceNumber(ticketId, invoiceDeliveryRequestId).orElse("นี้")
                        + " ใช้ไม่ได้แล้ว เลือกใบอื่น หรือเลือก ไม่ระบุ"));
            }
            if (goodsRow != null && tickets.receiptInUse(goodsRow.receiptId())) {
                throw new ApiException(HttpStatus.CONFLICT, "รายการค่าสินค้าที่แบ่งไว้ถูกใช้อ้างอิงแล้ว ปรับการแบ่งยอดไม่ได้");
            }
        } else if (cutsShort) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้ชำระครบแล้ว ลดยอดมัดจำจนยอดรับไม่ครบไม่ได้ (ยอดที่ต้องชำระ " + ThaiText.money(payable) + " บาท)");
        }
        if (delta.compareTo(takeBack) > 0 && newPaid.subtract(payable).compareTo(DEPOSIT_RECEIVED_TOLERANCE) >= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "ยอดนี้ทำให้รับชำระเกินยอดที่ต้องชำระ (" + ThaiText.money(payable) + " บาท)");
        }
        if (goodsRow != null) {
            // Freed first, so the deposit's new amount can take the expected-payment rows the goods receipt held.
            tickets.reverseExpectedDeltas(ticketId, goodsRow.receiptId(), goodsRow.expectedDeltas());
        }
        tickets.updateReceiptAmount(receipt.receiptId(), amount, depositConfirmNote(amount, receipt.noticeTotal()));
        if (receipt.expectedDeltas() != null) {
            // Exactly what this receipt did is undone, then the new amount fills the rows again: allocations from other
            // receipts are never touched, and an amount the rows never took is not taken back off them.
            tickets.reverseExpectedDeltas(ticketId, receipt.receiptId(), receipt.expectedDeltas());
            tickets.applyReceiptRecordingDeltas(ticketId, "DEPOSIT", amount, null, receipt.receiptId());
        } else if (delta.signum() > 0) {
            // ponytail: a receipt confirmed before V254 has no stored allocation, so a raise fills the rows and a cut
            // leaves them (which rows it funded is unknown). Only v2.18.0's few confirms are like this.
            tickets.applyReceiptToExpectedPayments(ticketId, "DEPOSIT", delta, null, receipt.receiptId());
        }
        SplitReceipt split = null;
        String eventText = "แก้ยอดรับมัดจำจาก " + ThaiText.money(receipt.amount()) + " เป็น " + ThaiText.money(amount) + " บาท";
        if (splitRemainder) {
            // A cut moves -delta into the goods receipt; a raise takes back what it can.
            BigDecimal goods = delta.signum() < 0 ? goodsBefore.subtract(delta) : goodsBefore.subtract(takeBack);
            Long goodsId = goodsRow == null ? null : goodsRow.receiptId();
            if (goods.signum() == 0) {
                tickets.deleteSplitReceipt(goodsId);
                goodsId = null;
            } else {
                String note = "แบ่งจากยอดรับมัดจำ" + (invoiceNumber != null ? " · ค่าสินค้า " + invoiceNumber : "")
                    + " · " + splitReason;
                if (goodsId == null) {
                    goodsId = tickets.insertPaymentReceipt(ticketId, "BALANCE", goods, actor.id(), receipt.receivedAt(), note,
                        null, null);
                    tickets.markSplitFrom(goodsId, receipt.receiptId());
                } else {
                    tickets.updateReceiptAmount(goodsId, goods, note);
                }
                tickets.applyReceiptRecordingDeltas(ticketId, "BALANCE", goods, bangkokDate(receipt.receivedAt()), goodsId);
            }
            // Only money beyond the goods receipt is new; everything else is the same transfer moved around.
            if (delta.compareTo(takeBack) <= 0) {
                if (nullToZero(tickets.sumPaid(ticketId)).compareTo(paidBefore) != 0) {
                    throw new IllegalStateException("deposit split changed the total received of ticket " + ticketId);
                }
            }
            split = new SplitReceipt(goodsId, goodsBefore, goods, invoiceNumber, splitReason);
            if (delta.signum() < 0) {
                eventText = "แบ่งยอดรับมัดจำ " + ThaiText.money(receipt.amount()) + " เป็น มัดจำ " + ThaiText.money(amount)
                    + " และค่าสินค้า " + ThaiText.money(goods) + " บาท"
                    + (invoiceNumber != null ? " (" + invoiceNumber + ")" : "") + " · " + splitReason;
            } else if (goods.signum() > 0) {
                eventText = "ปรับการแบ่งยอด: มัดจำ " + ThaiText.money(receipt.amount()) + " เป็น " + ThaiText.money(amount)
                    + " ค่าสินค้า " + ThaiText.money(goodsBefore) + " เป็น " + ThaiText.money(goods) + " บาท · " + splitReason;
            } else {
                eventText = "ยกเลิกการแบ่งยอด: รวมค่าสินค้า " + ThaiText.money(goodsBefore) + " บาท กลับเป็นมัดจำ ยอดมัดจำ "
                    + ThaiText.money(amount) + " บาท · " + splitReason;
            }
        }
        tickets.addEventWithDocument(ticketId, actor.id(), actor.name(), TicketEventKind.PAYMENT_RECORDED,
            s.status(), s.status(), eventText, RelatedDocumentType.PAYMENT_RECEIPT, receipt.receiptId());
        // Forward only: a raise may complete the deal; a cut never moves the payment status back (Ploy 12-01).
        reconcilePaymentStatus(ticketId, actor, true);
        TicketSummaryDto after = requireTicket(ticketId).summary();
        if (!wasFullyPaid && PaymentTrack.FULLY_PAID.equals(after.paymentStatus())) {
            notifyRepOfFullyPaid(after, payable, actor);
        }
        return new DepositAmountEdit(receipt.receiptId(), receipt.amount(), amount, split);
    }

    /**
     * CLOSED: a one-click, deal-level "issue IR" would put a deal at
     * IR_ISSUED with no document and no factory. Every deal raises its import requests per factory
     * ({@link th.co.glr.hr.importrequest.ImportRequestService#createDrafts} then {@code issue}), which
     * makes the same deal-level writes ({@link #recordFirstImportRequestIssued}). The role check stays
     * first so a non-import caller still gets 403, not this 409.
     */
    @Transactional
    public TicketDto issueImportRequest(long ticketId, UserPrincipal actor) {
        requireRole(actor, FULFILMENT_ROLES);
        requireTicket(ticketId);
        throw new ApiException(HttpStatus.CONFLICT,
            "ออกคำขอนำเข้าทั้งงานไม่ได้แล้ว — ให้ฝ่ายขายสร้างและออกเลขใบขอซื้อรายโรงงานแทน");
    }

    /** The DEAL-level side effects of a per-factory ใบขอซื้อ's FIRST issue for this deal: fulfillment_status ->
     * IR_ISSUED, the IR_ISSUED event naming the row that produced it, and autoAdvanceStage. Not a controller entry
     * point. */
    @Transactional
    public void recordFirstImportRequestIssued(long ticketId, long importRequestId, UserPrincipal actor) {
        // LOCK before the fulfilment check, not after — two factories on
        // the SAME deal both racing to be recognised as "the first" must not both read
        // fulfillmentStatus==null and both proceed to write it (the second write would be harmless
        // in isolation, but the ticket_event/autoAdvanceStage side effects are not idempotent against
        // running twice). Same ordering discipline already applied to
        // ImportRequestService#advanceStep's own lock-before-write.
        tickets.lockTicketForUpdate(ticketId);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        if (s.fulfillmentStatus() != null) {
            return;
        }
        tickets.updateFulfillmentStatus(ticketId, FulfilmentStatus.IR_ISSUED);
        tickets.addEventWithDocument(ticketId, actor.id(), actor.name(),
            TicketEventKind.IR_ISSUED, s.status(), s.status(), null,
            RelatedDocumentType.IMPORT_REQUEST, importRequestId);
        autoAdvanceStage(s, DealStage.PROCUREMENT, actor);
    }

    /**
     * Rolls the per-factory ใบขอซื้อ progress (V184, {@code ImportRequestService}) up into {@code
     * fulfillment_status}. Called by {@code ImportRequestService#advanceStep} once — and ONLY once
     * that caller has itself confirmed, AFTER locking the ticket row ({@code
     * TicketRepository#lockTicketForUpdate}, called directly since {@code ImportRequestService}
     * already depends on {@code TicketRepository} for read access), that every factory the deal
     * actually needs an import for now has an ISSUED row at {@link
     * th.co.glr.hr.importrequest.ImportRequestStep#RECEIVED}. This method does not re-derive that
     * check itself — it would need {@code sales.import_request}, which lives in the {@code
     * importrequest} package, and reaching into it from here would create the exact package cycle
     * {@code ImportRequestService}'s own dependency on {@code TicketService} already runs the other
     * way. The lock is what actually prevents the race (two concurrent "last factory just reached
     * RECEIVED" advances both deciding they are the one to fire): it is a real row lock, so the second
     * caller blocks until the first COMMITS and then re-reads fresh, post-commit state before it
     * repeats its own "is every factory received" check.
     *
     * <p><strong>Firewall: {@link FulfilmentStatus#isImportAxis} + monotonic</strong>, the identical
     * shape {@link #applyPurchaseOrderRollup} already uses — this works here because {@link
     * #recordFirstImportRequestIssued} guarantees {@code fulfillment_status} is never null by the time
     * any factory can reach RECEIVED (issuing IS what sets it).
     *
     * <p><strong>The mixed stock+import deal is the one case NOT covered by that
     * firewall</strong>: a deal already {@code PARTIALLY_DELIVERED} (some lines delivered from stock
     * before the imported remainder arrived — Case 8) is on the DELIVERY axis, so the firewall would
     * otherwise skip it entirely and the imported remainder could never become deliverable. For
     * exactly that one status this method writes the {@code GOODS_RECEIVED} event and a forward-only
     * advance to ขั้น 13 — no fulfilment-status write; the payment track moves DEPOSIT_PAID to AWAITING_FINAL_PAYMENT with its
     * event, as {@code applyGoodsReceived} does — so {@code TicketRepository#hasReceivedGoods} flips true,
     * without disturbing a delivery that is already under way. {@code FULLY_DELIVERED} needs no write at all: the deal is
     * already fully delivered, so there is nothing left to unlock.
     *
     * <p><strong>Not a controller entry point</strong> — same contract as {@link
     * #applyPurchaseOrderRollup}/{@link #recordFirstImportRequestIssued}: authorisation already
     * happened inside {@code ImportRequestService}.
     */
    @Transactional
    public void applyImportRequestRollup(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        String cur = s.fulfillmentStatus();
        if (FulfilmentStatus.PARTIALLY_DELIVERED.equals(cur)) {
            if (tickets.hasReceivedGoods(ticketId)) {
                return; // goods-received is recorded once; a later arrival adds no second history event
            }
            // Mixed stock+import deal: event + forward-only stage move to ขั้น 13; the fulfilment status is not written —
            // the delivery already under way must not be disturbed. The payment track moves exactly as applyGoodsReceived moves
            // it (DEPOSIT_PAID -> AWAITING_FINAL_PAYMENT, compare-and-set so it is forward-only; FULLY_PAID and the rest untouched).
            if ("DEPOSIT_PAID".equals(s.paymentStatus())) {
                int rows = tickets.advancePaymentStatus(
                    s.id(), s.depositPolicy(), s.paymentStatus(), PaymentTrack.AWAITING_FINAL_PAYMENT);
                requirePaymentAdvanced(rows);
                tickets.addEvent(s.id(), actor.id(), actor.name(),
                    TicketEventKind.AWAITING_FINAL_PAYMENT, s.status(), s.status(), null);
            }
            tickets.addEvent(ticketId, actor.id(), actor.name(),
                TicketEventKind.GOODS_RECEIVED, s.status(), s.status(), null);
            autoAdvanceStage(s, DealStage.DELIVERY_SCHEDULING, actor);
            return;
        }
        if (FulfilmentStatus.FULLY_DELIVERED.equals(cur)) {
            // Already fully delivered — nothing left to unlock, nothing to write.
            return;
        }
        if (!FulfilmentStatus.isImportAxis(cur)) {
            return;
        }
        if (FulfilmentStatus.importRank(FulfilmentStatus.GOODS_RECEIVED) <= FulfilmentStatus.importRank(cur)) {
            return;
        }
        applyGoodsReceived(s, actor);
    }

    @Transactional
    public TicketDto markIrSent(long ticketId, UserPrincipal actor) {
        requireRole(actor, FULFILMENT_ROLES);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        // Deliberately NOT guarded by hasLivePurchaseOrders: IR_SENT is a pre-shipment milestone the POs say nothing
        // about yet — TicketRepository#deriveImportStatus returns null while every live PO is still OPEN — so a
        // ticket-level IR_SENT can never contradict the PO rollup.
        if (tickets.hasLiveImportRequests(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้ติดตามการนำเข้าด้วยใบขอซื้อรายโรงงาน — ต้องบันทึกความคืบหน้าที่ใบขอซื้อของแต่ละโรงงาน");
        }
        if (!FulfilmentStatus.IR_ISSUED.equals(s.fulfillmentStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "ต้องออกใบขอซื้อ (IR) ก่อนจึงจะทำเครื่องหมายว่าส่ง IR แล้วได้");
        }
        tickets.updateFulfillmentStatus(ticketId, FulfilmentStatus.IR_SENT);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.IR_SENT, s.status(), s.status(), null);
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto markShipping(long ticketId, UserPrincipal actor) {
        requireRole(actor, FULFILMENT_ROLES);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        // Refuse, don't delegate. A ticket-level "start shipping" click cannot say WHICH factory shipped — container
        // ref, ETD/ETA are per-factory PO detail that only the PO aggregate (ProcurementService) legitimately owns, so
        // "delegating" this click would mean fabricating that detail.
        if (tickets.hasLivePurchaseOrders(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้ติดตามการนำเข้าด้วยใบสั่งซื้อโรงงาน — ต้องบันทึกการขนส่งที่ใบสั่งซื้อของแต่ละโรงงาน");
        }
        // IR-tracked refusal (V184) — same reasoning as the PO guard immediately above, for the per-factory ใบขอซื้อ
        // aggregate instead of the (dormant) PO one.
        if (tickets.hasLiveImportRequests(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้ติดตามการนำเข้าด้วยใบขอซื้อรายโรงงาน — ต้องบันทึกความคืบหน้าที่ใบขอซื้อของแต่ละโรงงาน");
        }
        if (!FulfilmentStatus.IR_SENT.equals(s.fulfillmentStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "ต้องส่งใบขอนำเข้า (IR) ก่อนจึงจะทำเครื่องหมายว่าเริ่มจัดส่งได้");
        }
        applyShipping(s, actor);
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto markGoodsReceived(long ticketId, UserPrincipal actor) {
        requireRole(actor, FULFILMENT_ROLES);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        // Same refuse-not-delegate reasoning as markShipping above: a ticket-level "goods received" click cannot say
        // which factory's shipment arrived, and on a PO-tracked deal the PO rollup is the source of truth for this
        // axis, not this button.
        if (tickets.hasLivePurchaseOrders(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้ติดตามการนำเข้าด้วยใบสั่งซื้อโรงงาน — ต้องบันทึกรับสินค้าที่ใบสั่งซื้อของแต่ละโรงงาน");
        }
        // IR-tracked refusal (V184) — same reasoning, for the per-factory ใบขอซื้อ aggregate.
        if (tickets.hasLiveImportRequests(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้ติดตามการนำเข้าด้วยใบขอซื้อรายโรงงาน — ต้องบันทึกความคืบหน้าที่ใบขอซื้อของแต่ละโรงงาน");
        }
        if (!FulfilmentStatus.SHIPPING.equals(s.fulfillmentStatus())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานต้องอยู่ในขั้นตอนจัดส่งก่อนจึงจะทำเครื่องหมายว่าได้รับสินค้าได้");
        }
        applyGoodsReceived(s, actor);
        return requireTicket(ticketId);
    }

    /** The GOODS_RECEIVED side-effects, factored out of #markGoodsReceived so that method and
     * #applyPurchaseOrderRollup (the PO-tracked path, called from ProcurementService) share exactly one
     * implementation and can never drift apart on what "goods received" means. */
    private void applyGoodsReceived(TicketSummaryDto s, UserPrincipal actor) {
        tickets.updateFulfillmentStatus(s.id(), FulfilmentStatus.GOODS_RECEIVED);
        // Also advance payment track to AWAITING_FINAL_PAYMENT if deposit was paid
        if ("DEPOSIT_PAID".equals(s.paymentStatus())) {
            int rows = tickets.advancePaymentStatus(
                s.id(), s.depositPolicy(), s.paymentStatus(), PaymentTrack.AWAITING_FINAL_PAYMENT);
            requirePaymentAdvanced(rows);
            tickets.addEvent(s.id(), actor.id(), actor.name(),
                TicketEventKind.AWAITING_FINAL_PAYMENT, s.status(), s.status(), null);
        }
        tickets.addEvent(s.id(), actor.id(), actor.name(),
            TicketEventKind.GOODS_RECEIVED, s.status(), s.status(), null);
        // Goods are at the warehouse (S17) — advance to DELIVERY_SCHEDULING (S18) so the "schedule delivery / collect
        // balance" step is reached before DELIVERED, instead of the pipeline jumping PROCUREMENT → DELIVERED.
        autoAdvanceStage(s, DealStage.DELIVERY_SCHEDULING, actor);
    }

    /** The SHIPPING write + event, factored out of #markShipping for the same reason as #applyGoodsReceived just
     * above. */
    private void applyShipping(TicketSummaryDto s, UserPrincipal actor) {
        tickets.updateFulfillmentStatus(s.id(), FulfilmentStatus.SHIPPING);
        tickets.addEvent(s.id(), actor.id(), actor.name(),
            TicketEventKind.SHIPPING, s.status(), s.status(), null);
    }

    /** Rolls this deal's live factory-PO statuses up into fulfillment_status. No #requireRole call here —
     * authorisation already happened inside ProcurementService (RAW_PO_ROLES = {import, ceo}), and this method is
     * reachable only from that service, never from any controller. */
    @Transactional
    public void applyPurchaseOrderRollup(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        String target = tickets.deriveImportStatus(ticketId);
        if (target == null) {
            return;
        }
        // Delivery-axis firewall: once the ticket has left the import axis a late PO mutation must never write here
        // again — this is what protects the FULLY_DELIVERED close gate from being clobbered back down to
        // GOODS_RECEIVED by a straggling PO.
        if (!FulfilmentStatus.isImportAxis(s.fulfillmentStatus())) {
            return;
        }
        // Monotonic: only ever advance, never downgrade. importRank is -1 for anything not on the import axis, but
        // that case is already excluded by the firewall above, so both ranks here are real positions on
        // IMPORT_SEQUENCE.
        if (FulfilmentStatus.importRank(target) <= FulfilmentStatus.importRank(s.fulfillmentStatus())) {
            return;
        }
        if (FulfilmentStatus.GOODS_RECEIVED.equals(target)) {
            applyGoodsReceived(s, actor);
        } else {
            applyShipping(s, actor);
        }
    }

    public List<DeliveryRecordDto> listDeliveries(long ticketId, UserPrincipal actor) {
        requireViewAccess(ticketId, actor);
        return tickets.findDeliveriesByTicket(ticketId);
    }

    /**
     * Declares which line quantities on this deal are covered from stock.
     *
     * <p><strong>NOTHING IS RESERVED.</strong> The name, {@link StockReservationRequest}, {@link
     * TicketEventKind#STOCK_RESERVED} and the {@code stock_note} column all read as inventory
     * reservation, and none of them is. This records a <em>sales declaration</em>: the rep (or
     * import, or the CEO) states how many of each line they believe can be supplied from stock.
     * There is no stock ledger, no on-hand quantity and no availability check anywhere in this
     * codebase — nothing is decremented (V54 says the same thing on the column itself) and nothing
     * validates the declared quantity against real availability. The sole constraint is the
     * V-migration CHECK {@code qty_from_stock >= 0 AND qty_from_stock <= qty}, i.e. "no more than
     * was ordered", which is arithmetic on this deal and says nothing about a warehouse.
     *
     * <p><strong>Why it exists at all:</strong> the number is a commission input. {@code
     * CommissionRepository#sumActiveStockActualReceived} computes the owning rep's STOCK_BONUS as
     * {@code SUM(actual_received × SUM(qty_from_stock)/SUM(qty))}, so this field is the {@code
     * stockShare} half of that formula and nothing else reads it as inventory.
     *
     * <p><strong>Inventory tracking is deliberately out of scope</strong> — a future
     * reader must not "fix" this by building a stock ledger, and must not assume the declaration
     * has been corroborated against one. The dangerous version of the misreading is exactly that
     * assumption. Nothing is renamed
     * because the method name is on the API contract ({@link TicketController}) and mirrored in
     * {@code frontend/src/api/mockApi.js} under a contract test.
     *
     * <p>No stage floor (spec 0024): the declaration works on any active deal. A deal not confirmed yet has its order
     * confirmed first by the controller ({@code OrderAutoConfirm}), because the lines come from the quotation.
     *
     * <p><strong>Authorisation: CEO only.</strong> The owning rep declares through the stage-10
     * "จัดซื้อสินค้า" dialog ({@link #decideProcurementSource}) or a direct quotation's จากสต็อก tick;
     * this endpoint is the CEO's correct/override path. Import is NOT allowed (see {@link
     * #STOCK_DECLARATION_ROLES}). The figure matters because {@code
     * CommissionRepository#sumActiveStockActualReceived} computes the rep's STOCK_BONUS input as
     * {@code SUM(actual_received × SUM(qty_from_stock)/SUM(qty))}.
     *
     * <p><strong>Only the gate differs.</strong> The commission formula is unaffected — the gate
     * decides who may supply its input, never how it is computed. Everything below the gate is
     * deliberately identical whoever declares: the same per-line write, the same {@code
     * STOCK_RESERVED} event, the same {@code allCovered → FROM_STOCK → DELIVERY_SCHEDULING}
     * routing, the same {@link #requireActive} guard. One code path and one meaning for the
     * field: routing follows the facts, not the declarer.
     *
     * <p>CEO only: a rep declares through {@link #decideProcurementSource} (the "จัดซื้อสินค้า" button).
     * The role check runs BEFORE the ticket is loaded, so this cannot be used as an existence probe.
     * A CEO correction raises no sales-manager notification.
     */
    @Transactional
    public TicketDto reserveStock(long ticketId, StockReservationRequest request, UserPrincipal actor) {
        if (!CEO_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ระบุสินค้าจากสต็อกผ่านปุ่ม \"จัดซื้อสินค้า\" เท่านั้น");
        }
        TicketDto ticket = requireTicketLocked(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        List<StockReservationRequest.Line> lines = request == null ? List.of() : request.lines();
        if (lines == null || lines.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุรายการสินค้า");
        }
        Map<Long, TicketItemDto> itemsById = itemMap(ticket.items());
        Map<Long, BigDecimal> mergedStock = new LinkedHashMap<>();
        for (TicketItemDto item : ticket.items()) {
            mergedStock.put(item.id(), nullToZero(item.qtyFromStock()));
        }
        BigDecimal totalDeclared = BigDecimal.ZERO;
        for (StockReservationRequest.Line line : lines) {
            TicketItemDto item = requireLineItem(itemsById, line.itemId());
            BigDecimal qty = nullToZero(line.qtyFromStock());
            if (qty.signum() < 0 || qty.compareTo(nullToZero(item.qty())) > 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "จำนวนสินค้าจากสต็อกต้องไม่เกินจำนวนที่สั่ง");
            }
            mergedStock.put(item.id(), qty);
            totalDeclared = totalDeclared.add(qty);
        }
        tickets.reserveStock(ticketId, lines);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.STOCK_RESERVED, s.status(), s.status(),
            "qty_from_stock=" + totalDeclared.stripTrailingZeros().toPlainString());
        routeAllStockDealToDelivery(s, ticket.items(), mergedStock, actor);
        return requireTicket(ticketId);
    }

    /** Current import/stock split of a deal's lines, for the stage-10 dialog. View access as {@link #requireViewAccess}. */
    public ProcurementSourceDto getProcurementSource(long ticketId, UserPrincipal actor) {
        TicketDto ticket = requireViewAccess(ticketId, actor);
        TicketSummaryDto s = ticket.summary();
        boolean legacy = tickets.isLegacyStockSourceDeal(ticketId);
        Instant decidedAt = tickets.findProcurementSourceDecidedAt(ticketId).orElse(null);
        boolean editable = legacy && decidedAt == null && decisionStageOpen(s) && canDeclareStockCoverage(s, actor);
        String number = tickets.findOrderConfirmedQuotationId(ticketId)
            .flatMap(id -> tickets.quotationNumber(id)).orElse(null);
        List<ProcurementSourceDto.Line> lines = ticket.items().stream()
            .map(i -> new ProcurementSourceDto.Line(i.id(), isFromStock(i))).toList();
        return new ProcurementSourceDto(legacy, editable, decisionStageOpen(s) && decidedAt == null, decidedAt, number, lines);
    }

    /**
     * The rep's (or CEO's) one-time import/stock split. A legacy deal writes the declared coverage; a newer
     * deal's split comes from its quotation, so this only records that it was seen (and refuses a change).
     */
    @Transactional
    public TicketDto decideProcurementSource(long ticketId, ProcurementSourceRequest req, UserPrincipal actor) {
        requireRole(actor, STOCK_DECLARATION_ROLES);
        if (!canDeclareStockCoverage(requireTicket(ticketId).summary(), actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        // Row lock, then the deal is read again: an undo of the order confirmation that committed first must be seen.
        TicketDto ticket = requireTicketLocked(ticketId);
        TicketSummaryDto s = ticket.summary();
        if (!canDeclareStockCoverage(s, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        requireActive(s);
        if (s.fulfillmentStatus() != null) {
            throw new ApiException(HttpStatus.CONFLICT, "เลือกที่มาสินค้าของงานนี้แล้ว แก้ไขไม่ได้");
        }
        Map<Long, Boolean> wanted = new LinkedHashMap<>();
        for (ProcurementSourceRequest.Line line : req.lines()) {
            if (wanted.put(line.itemId(), line.fromStock()) != null) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุที่มาสินค้าให้ครบทุกรายการ");
            }
        }
        Set<Long> itemIds = ticket.items().stream().map(TicketItemDto::id).collect(Collectors.toSet());
        if (!wanted.keySet().equals(itemIds)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุที่มาสินค้าให้ครบทุกรายการ");
        }
        // Cheap pre-check so a second decision never writes; the latch below stays as the race guard.
        if (tickets.findProcurementSourceDecidedAt(ticketId).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "เลือกที่มาสินค้าของงานนี้แล้ว แก้ไขไม่ได้");
        }
        if (!tickets.isLegacyStockSourceDeal(ticketId)) {
            boolean changes = ticket.items().stream().anyMatch(i -> wanted.get(i.id()) != isFromStock(i));
            if (changes) {
                throw new ApiException(HttpStatus.CONFLICT, "งานนี้ใช้ที่มาสินค้าตามใบเสนอราคา แก้ไขไม่ได้");
            }
        } else {
            List<StockReservationRequest.Line> lines = ticket.items().stream()
                .map(i -> new StockReservationRequest.Line(i.id(),
                    wanted.get(i.id()) ? nullToZero(i.qty()) : keptPartialCoverage(i), null))
                .toList();
            tickets.reserveStock(ticketId, lines);
            Map<Long, BigDecimal> merged = new LinkedHashMap<>();
            lines.forEach(l -> merged.put(l.itemId(), l.qtyFromStock()));
            boolean leavesTheImportAxis = routeAllStockDealToDelivery(s, ticket.items(), merged, actor);
            if (!CEO_ROLES.contains(actor.role()) && wanted.containsValue(true)) {
                notifySalesManagerOfRepDeclaration(s, actor, merged, ticket.items(), leavesTheImportAxis);
            }
        }
        if (!tickets.markProcurementSourceDecided(ticketId, actor.id())) {
            throw new ApiException(HttpStatus.CONFLICT, "เลือกที่มาสินค้าของงานนี้แล้ว แก้ไขไม่ได้");
        }
        long stock = wanted.values().stream().filter(Boolean::booleanValue).count();
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.PROCUREMENT_SOURCE_DECIDED,
            s.status(), s.status(), "เลือกที่มาสินค้า: นำเข้า " + (wanted.size() - stock) + " รายการ · จากสต็อก "
                + stock + " รายการ");
        return requireTicket(ticketId);
    }

    /**
     * The access checks {@link #reserveStock} ({@code ceoOnly}) and {@link #decideProcurementSource} start with, for the
     * controller to run before it asks {@code OrderAutoConfirm} to confirm the order: nobody unauthorized may write first.
     */
    public void requireCanDeclareStock(long ticketId, UserPrincipal actor, boolean ceoOnly) {
        if (ceoOnly) {
            if (!CEO_ROLES.contains(actor.role())) {
                throw new ApiException(HttpStatus.FORBIDDEN, "ระบุสินค้าจากสต็อกผ่านปุ่ม \"จัดซื้อสินค้า\" เท่านั้น");
            }
            return;
        }
        requireRole(actor, STOCK_DECLARATION_ROLES);
        if (!canDeclareStockCoverage(requireTicket(ticketId).summary(), actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    /** ACTIVE and not yet on the import/stock axis: the window where a decision can still be made, at any stage. */
    private static boolean decisionStageOpen(TicketSummaryDto s) {
        return DealLifecycle.ACTIVE.equals(s.lifecycle()) && s.fulfillmentStatus() == null;
    }

    /** A line the rep leaves as import keeps the CEO's partial coverage; a fully covered line goes back to 0. */
    private static BigDecimal keptPartialCoverage(TicketItemDto i) {
        BigDecimal existing = nullToZero(i.qtyFromStock());
        return existing.compareTo(nullToZero(i.qty())) < 0 ? existing : BigDecimal.ZERO;
    }

    /** A new deal's IR create is itself the import decision: latch it while the window is open (no-op once decided). */
    public void recordProcurementSourceImplied(TicketSummaryDto s, long actorId) {
        if (decisionStageOpen(s)) {
            tickets.markProcurementSourceDecided(s.id(), actorId);
        }
    }

    private static boolean isFromStock(TicketItemDto i) {
        BigDecimal qty = nullToZero(i.qty());
        return qty.signum() > 0 && nullToZero(i.qtyFromStock()).compareTo(qty) >= 0;
    }

    /**
     * The order-confirmation twin of {@link #decideProcurementSource}'s supervision: a rep's จากสต็อก tick on a direct quotation
     * becomes {@code qty_from_stock} (the STOCK_BONUS input) when the order is confirmed, so the manager is told here
     * too. Call it AFTER the cover is written and the deal routed, so the all-stock claim reflects the real state. Says
     * nothing when no line is covered.
     */
    @Transactional
    public void notifySalesManagerOfStockCoverOnConfirm(long ticketId, UserPrincipal actor) {
        TicketDto ticket = requireTicket(ticketId);
        Map<Long, BigDecimal> covered = new LinkedHashMap<>();
        ticket.items().forEach(item -> covered.put(item.id(), nullToZero(item.qtyFromStock())));
        if (covered.values().stream().noneMatch(qty -> qty.signum() > 0)) {
            return;
        }
        boolean allCovered = ticket.items().stream()
            .allMatch(item -> covered.get(item.id()).compareTo(nullToZero(item.qty())) >= 0);
        boolean leavesTheImportAxis = allCovered
            && FulfilmentStatus.FROM_STOCK.equals(ticket.summary().fulfillmentStatus());
        notifySalesManagerOfRepDeclaration(ticket.summary(), actor, covered, ticket.items(), leavesTheImportAxis);
    }

    /**
     * Tells ฝ่ายขาย's ผู้จัดการ that one of their reps just declared stock coverage on their own
     * deal (the supervision half of "Sales declares, CEO may correct/override").
     *
     * <p><strong>Why the manager.</strong> Nothing corroborates the declaration and only the CEO
     * can correct it, so the manager must be told to look. The number is a
     * <em>supervision</em> problem rather than a logistics one: {@link #decideProcurementSource} lets the rep
     * supply {@code qty_from_stock}, which is the {@code stockShare} half of that same rep's own
     * STOCK_BONUS ({@code CommissionRepository#sumActiveStockActualReceived}), and nothing in this
     * codebase corroborates it against real stock. Someone stating an input to their own pay is
     * their manager's business.
     *
     * <p><strong>Only when the REP declares.</strong> {@code ceo} holds the same ability and is the
     * correction path — a ceo declaring is the control working, not the risk, so it raises
     * nothing. The trigger is exactly "the declarer's own money moves", i.e. the {@link
     * #SALES_ROLES} branch of {@link #canDeclareStockCoverage}, which by that same predicate can
     * only be the deal owner. Widening this to every declarer is a one-line change if the owner
     * later wants it; it is left narrow so the notification stays a signal.
     *
     * <p><strong>Carries enough to triage without opening the ticket:</strong> which deal (code +
     * customer), which rep, and the deal-wide declared/ordered quantities — deal-wide from {@code
     * mergedStock}, deliberately NOT the per-request {@code totalDeclared} the STOCK_RESERVED event
     * records, because a request that touches one line of three would understate the coverage the
     * manager is being asked to judge. Full coverage is called out separately: that is the case
     * that also routes the deal off the import axis entirely.
     *
     * <p><strong>Nothing about commission is computed here</strong> — the message quotes the two
     * quantities this method was already handed and names STOCK_BONUS as the reason to look.
     * {@code CommissionRepository} is untouched.
     *
     * <p><strong>Rollback safety.</strong> This is a plain {@code INSERT} through {@link
     * NotificationRepository}, running inside the caller's {@code @Transactional} on the
     * same connection as the declaration itself, so a rollback takes the notification with it —
     * proven, not assumed, by {@code StockDeclarationNotificationIntegrationTest}. It deliberately
     * does NOT go through {@code NotificationService#notify}: that method's {@code
     * TransactionSynchronizationManager} deferral exists for the one side effect a rollback cannot
     * undo (an outbound e-mail), and applying an {@code afterCommit} hook to a DB row would move
     * the row OUT of the transaction that protects it — the opposite of what is wanted. Every other
     * ticket notification in this class takes the same repository path for the same reason.
     */
    private void notifySalesManagerOfRepDeclaration(TicketSummaryDto s, UserPrincipal actor,
                                                    Map<Long, BigDecimal> mergedStock,
                                                    List<TicketItemDto> items,
                                                    boolean leavesTheImportAxis) {
        // every declarer but the CEO: the rep, or a grant holder on a deal she created or keyed
        if (CEO_ROLES.contains(actor.role())) {
            return;
        }
        BigDecimal declared = items.stream()
            .map(item -> nullToZero(mergedStock.get(item.id())))
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal ordered = items.stream()
            .map(item -> nullToZero(item.qty()))
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        String customer = blankToNull(s.customerName()) == null ? "ไม่ระบุลูกค้า" : s.customerName().trim();
        // "no import journey" is asserted only when the branch above actually set FROM_STOCK. allCovered alone is not
        // enough — a deal already off the import axis skips that write, and autoAdvanceStage can still no-op on
        // lifecycle/stage, so the stage is not claimed.
        String coverage = leavesTheImportAxis
            ? " (ครบทั้งงาน — งานนี้จะไม่ผ่านขั้นตอนนำเข้า)"
            : "";
        notifications.notifyByRole("sales_manager", s.id(), TicketEventKind.STOCK_RESERVED,
            "งาน " + s.code() + " (" + customer + "): " + actor.name()
                + " ประกาศสินค้าจากสต็อกในงานของตนเอง " + plainQty(declared) + "/" + plainQty(ordered)
                + " หน่วย" + coverage
                + " — ตัวเลขนี้เป็นฐานคำนวณ STOCK_BONUS ของผู้ดูแลงานเอง และยังไม่มีการตรวจสอบกับสต็อกจริง กรุณาตรวจทาน");
    }

    /** {@code 100.00 -> "100"}, so a quantity reads as a quantity in a human-facing message. */
    private static String plainQty(BigDecimal qty) {
        return qty.stripTrailingZeros().toPlainString();
    }

    /**
     * Per-item stock-commission weighting (V148): a sales_manager/CEO sets this deal's per-line
     * 1/2/3 commission weight -- the manager-APPROVED counterpart to {@link #reserveStock}'s
     * rep-DECLARED {@code qtyFromStock}. See {@link #ITEM_WEIGHT_ROLES}'s own comment for why this
     * is a separate role set from {@link #STOCK_DECLARATION_ROLES} rather than a reuse of it.
     *
     * <p>Setting this multiplier changes NO money by itself and has no stage floor, unlike {@link
     * #reserveStock} -- it carries no fulfilment-status/sales-stage side effect to protect, so
     * there is nothing here for a stage gate to guard against. It only takes effect the NEXT time a
     * SALE commission record is created against this ticket: {@link
     * th.co.glr.hr.commission.CommissionService#submit}/{@code #createFromDeal} read this ticket's
     * items ONCE at that moment and freeze the blended result onto the new commission row (see
     * {@code sales.commission_record.effective_weight_multiplier}'s migration comment, V148) --
     * editing this value after a commission already exists for this ticket never moves that
     * commission's money, by the same "freeze, never recompute live" discipline {@code
     * pricing_decision} (V72) already established for landed cost. The ONE sanctioned exception
     * is {@code CommissionService#adjustItemWeights}: the sales_manager may re-weight a SUBMITTED
     * commission's lines and the frozen blend is recomputed with the
     * same calculator call; once MANAGER_APPROVED it is frozen again.
     *
     * <p>Two gates in the same order {@link #reserveStock} uses: the coarse {@link
     * #ITEM_WEIGHT_ROLES} role check runs BEFORE the ticket is loaded, so a role that can never
     * reach this endpoint gets 403 without a row being read (never a 404 existence probe); {@link
     * #requireLineItem} then applies the per-line "does this item actually belong to this ticket"
     * check that {@link #reserveStock} also runs.
     */
    @Transactional
    public TicketDto setItemWeightMultipliers(long ticketId, ItemWeightMultiplierRequest request, UserPrincipal actor) {
        requireRole(actor, ITEM_WEIGHT_ROLES);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        List<ItemWeightMultiplierRequest.Line> lines = request == null ? List.of() : request.lines();
        if (lines == null || lines.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุรายการสินค้า");
        }
        Map<Long, TicketItemDto> itemsById = itemMap(ticket.items());
        for (ItemWeightMultiplierRequest.Line line : lines) {
            requireLineItem(itemsById, line.itemId());
        }
        tickets.updateItemWeightMultipliers(ticketId, lines);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.EDITED, s.status(), s.status(),
            "ตั้งน้ำหนักคอมมิชชั่นต่อรายการ " + lines.size() + " รายการ");
        return requireTicket(ticketId);
    }

    /**
     * Who may set THIS deal's per-item commission weight -- the single source of truth for {@link
     * #setItemWeightMultipliers}'s gate and for whether {@link #actions} advertises {@code
     * SET_ITEM_WEIGHT_MULTIPLIER}, exactly the same "one predicate, never two copies" discipline
     * {@link #canWriteDelivery} documents. No ownership/stage nuance:
     * {@link #ITEM_WEIGHT_ROLES} are both blanket oversight roles here, the same shape {@code
     * CommissionService#updateDeductions}'s {@code requireManagerOrCeo} already has at the record
     * level.
     */
    private boolean canSetItemWeightMultiplier(TicketSummaryDto s, UserPrincipal actor) {
        return DealLifecycle.ACTIVE.equals(s.lifecycle()) && ITEM_WEIGHT_ROLES.contains(actor.role());
    }

    @Transactional
    public TicketDto recordPartialDelivery(long ticketId, RecordDeliveryRequest request, UserPrincipal actor) {
        // Ownership-aware, so the ticket must be loaded BEFORE the gate — unlike a plain role check. See
        // canWriteDelivery: stages 13-14 are Sales's, and the owning rep is identified by the deal's own createdById.
        TicketDto ticket = lockedAfterDeliveryAccess(ticketId, actor);
        return recordDeliveryInternal(ticket, request, actor, false);
    }

    @Transactional
    public TicketDto completeDelivery(long ticketId, CompleteDeliveryRequest request, UserPrincipal actor) {
        TicketDto ticket = lockedAfterDeliveryAccess(ticketId, actor);
        return completeRound(ticket, request == null ? null : request.deliveryRequestId(),
            request == null ? null : request.note(), request == null ? null : request.recipientName(),
            // Slice 6d fix round 1 (M2): the one-click ส่งมอบครบ takes the dialog's วันที่ส่ง, same window.
            request == null ? null : request.deliveredOn(), null, request == null ? null : request.noInvoiceNote(), actor);
    }

    /**
     * Record goods against ONE invoiced delivery round (POST /api/delivery-requests/{rid}/deliveries): sales (the
     * delivery-write rule) or ANY warehouse staff, manager or not. The old /tickets/{id}/deliveries routes keep the
     * sales-only gate, so a warehouse person never reads a TicketDetailResponse. The source is the one given (sales picks it
     * on a mixed deal), else STOCK when the deal is fulfilled from stock, else WAREHOUSE. The round must be this deal's.
     */
    @Transactional
    public TicketDto recordRoundDelivery(long ticketId, long rid, RoundDeliveryRequest request, UserPrincipal actor) {
        requireRoundDeliveryAccess(requireTicket(ticketId).summary(), actor);
        TicketDto ticket = requireTicketLocked(ticketId);
        requireRoundDeliveryAccess(ticket.summary(), actor);
        String source = request != null && request.source() != null && !request.source().isBlank() ? request.source()
            : FulfilmentStatus.FROM_STOCK.equals(ticket.summary().fulfillmentStatus()) ? "STOCK" : "WAREHOUSE";
        if (request != null && Boolean.TRUE.equals(request.complete())) {
            return completeRound(ticket, rid, request.note(), request.recipientName(), request.deliveredOn(), source, request.noInvoiceNote(), actor);
        }
        return recordDeliveryInternal(ticket, new RecordDeliveryRequest(source, request == null ? null : request.note(),
            request == null ? null : request.lines(), request == null ? null : request.recipientName(),
            request == null ? null : request.deliveredOn(), rid, request == null ? null : request.noInvoiceNote()), actor, false);
    }

    private void requireRoundDeliveryAccess(TicketSummaryDto s, UserPrincipal actor) {
        if (!canRecordGoods(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    /** ส่งมอบครบ: everything the (resolved, invoiced) round still covers. {@code source} null = worked out from stock cover. */
    private TicketDto completeRound(TicketDto ticket, Long roundId, String note, String recipientName,
                                    LocalDate deliveredOn, String source, String noInvoiceNote, UserPrincipal actor) {
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        DeliveryTarget target = resolveDeliveryTarget(s.id(), roundId, noInvoiceNote);
        TicketRepository.InvoicedRound round = target.cap();
        Map<Long, TicketItemDto> itemsById = itemMap(ticket.items());
        // Against a named round: what it still covers. With no round (sales side, with a note): what the items still need.
        List<RecordDeliveryRequest.Line> remaining = round != null
            ? round.lines().stream()
                .filter(l -> l.remaining().signum() > 0 && itemsById.containsKey(l.itemId()))
                .map(l -> new RecordDeliveryRequest.Line(l.itemId(), l.remaining())).toList()
            : ticket.items().stream()
                .map(item -> new RecordDeliveryRequest.Line(item.id(), item.deliverableQty().subtract(nullToZero(item.qtyDelivered()))))
                .filter(line -> line.qty().signum() > 0).toList();
        if (remaining.isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, "ไม่มีจำนวนค้างส่ง");
        }
        boolean allRemainingCoveredByStock = remaining.stream().allMatch(line -> {
            TicketItemDto item = itemsById.get(line.itemId());
            return nullToZero(item.qtyDelivered()).add(line.qty()).compareTo(nullToZero(item.qtyFromStock())) <= 0;
        });
        RecordDeliveryRequest delivery = new RecordDeliveryRequest(
            source != null ? source : allRemainingCoveredByStock ? "STOCK" : "WAREHOUSE",
            note, remaining, recipientName, deliveredOn, target.linkId(), noInvoiceNote);
        return recordDeliveryInternal(ticket, delivery, actor, true);
    }

    static final String NO_INVOICE_NOTE_MESSAGE = "ยังไม่มีใบกำกับภาษีของคำขอนี้ กรุณาระบุหมายเหตุหรือเลขอ้างอิง";

    /** The round a delivery is recorded through: {@code invoiced} is its confirmed invoice's coverage (null when there is
     * none), {@code linkId} the round the delivery row links to (null = no round). */
    private record DeliveryTarget(TicketRepository.InvoicedRound invoiced, Long linkId, TicketRepository.InvoicedRound cap) {}

    /**
     * The round a delivery is made through (Ploy rulings 2026-11-20). A NAMED round must be this deal's (404) and not a
     * draft (409); an INVOICED one is the invoice the delivery counts against, any other sent round is linked too (the
     * goods left before its invoice: the note is required and the link keeps the round's own record honest). With no round
     * named: a caller who gave a note chose the no-invoice path (no round), otherwise the oldest INVOICED round with
     * quantity left, else none. {@code cap} is the linked round's coverage (invoiced or not) for the per-round quantity cap. With no invoiced round a non-blank note is required, see {@link #requireNoInvoiceNote}.
     */
    private DeliveryTarget resolveDeliveryTarget(long ticketId, Long roundId, String noInvoiceNote) {
        if (roundId != null) {
            String status = tickets.findRoundStatus(ticketId, roundId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบคำขอส่งของที่ขอ"));
            // a returned round is editable again: goods recorded on it could end up above its picks
            if ("DRAFT".equals(status) || "RETURNED".equals(status)) {
                throw new ApiException(HttpStatus.CONFLICT, "คำขอนี้ยังไม่ได้ส่งขอ บันทึกการส่งไม่ได้");
            }
            if (tickets.uncheckedOutsideRoundIds(ticketId).contains(roundId)) {
                throw new ApiException(HttpStatus.CONFLICT, "ตรวจเอกสารของคำขอนี้ก่อน จึงจะบันทึกการส่งของได้");
            }
            TicketRepository.InvoicedRound invoiced = !"INVOICED".equals(status) ? null
                : tickets.findInvoicedRounds(ticketId).stream().filter(r -> r.id() == roundId).findFirst().orElse(null);
            return new DeliveryTarget(invoiced, roundId, tickets.findRound(ticketId, roundId).orElse(null));
        }
        if (noInvoiceNote != null && !noInvoiceNote.isBlank()) {
            return new DeliveryTarget(null, null, null);
        }
        java.util.Set<Long> unchecked = tickets.uncheckedOutsideRoundIds(ticketId);
        TicketRepository.InvoicedRound oldest = tickets.findInvoicedRounds(ticketId).stream()
            .filter(r -> !unchecked.contains(r.id())).filter(TicketRepository.InvoicedRound::hasRemaining).findFirst().orElse(null);
        return new DeliveryTarget(oldest, oldest == null ? null : oldest.id(), oldest);
    }

    /**
     * No confirmed tax invoice for this delivery: whoever may record a delivery (the callers have already gated that) may
     * still do it, but only with a note/reference for the audit trail (trimmed, non-blank, at most 500). Returns the trimmed
     * note. Deliveries recorded before this feature (no round) are never touched.
     */
    private String requireNoInvoiceNote(String note) {
        String trimmed = note == null ? "" : note.trim();
        if (trimmed.isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, NO_INVOICE_NOTE_MESSAGE, Map.of("code", "NO_INVOICE_NOTE_REQUIRED"));
        }
        if (trimmed.length() > 500) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "หมายเหตุหรือเลขอ้างอิงยาวเกิน 500 ตัวอักษร");
        }
        return trimmed;
    }

    private static String qtyText(BigDecimal qty) {
        return qty.stripTrailingZeros().toPlainString();
    }

    /** The delivery gate, then the deal's row lock and a fresh read (an undo of the order confirmation that committed
     * first must be seen), then the gate again on what was read under the lock. Row lock only: never the advisory one. */
    private TicketDto lockedAfterDeliveryAccess(long ticketId, UserPrincipal actor) {
        requireDeliveryAccess(requireTicket(ticketId).summary(), actor);
        TicketDto ticket = requireTicketLocked(ticketId);
        requireDeliveryAccess(ticket.summary(), actor);
        return ticket;
    }

    private TicketDto recordDeliveryInternal(TicketDto ticket, RecordDeliveryRequest request,
                                             UserPrincipal actor, boolean completing) {
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        if (request == null || request.lines() == null || request.lines().isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุรายการส่งสินค้า");
        }
        // Malformed input (an empty list, a day outside the window) is a 400 before the business refusal below.
        java.time.Instant deliveredAt = backDatedDeliveryInstant(request.deliveredOn(), s.id());
        DeliveryTarget target = resolveDeliveryTarget(s.id(), request.deliveryRequestId(), request.noInvoiceNote());
        // A customer-pickup round (ลูกค้ามารับเอง) records who collected, whichever endpoint reached it.
        boolean pickup = tickets.isCustomerPickupRound(target.linkId());
        String collector = request.recipientName() == null ? "" : request.recipientName().trim();
        if (pickup && collector.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุชื่อผู้มารับของ");
        }
        TicketRepository.InvoicedRound round = target.invoiced();
        String noInvoiceNote = round == null ? requireNoInvoiceNote(request.noInvoiceNote()) : null;
        String source = request.source() == null ? "" : request.source().trim().toUpperCase();
        if (!DELIVERY_SOURCES.contains(source)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "source ต้องเป็น WAREHOUSE หรือ STOCK");
        }
        Map<Long, TicketItemDto> itemsById = itemMap(ticket.items());
        Map<Long, BigDecimal> combined = new LinkedHashMap<>();
        for (RecordDeliveryRequest.Line line : request.lines()) {
            TicketItemDto item = requireLineItem(itemsById, line.itemId());
            BigDecimal qty = nullToZero(line.qty());
            if (qty.signum() <= 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "จำนวนส่งมอบต้องมากกว่า 0");
            }
            combined.merge(item.id(), qty, BigDecimal::add);
        }
        List<RecordDeliveryRequest.Line> normalized = combined.entrySet().stream()
            .map(entry -> new RecordDeliveryRequest.Line(entry.getKey(), entry.getValue()))
            .toList();
        // Within what the linked round covers, invoiced or not (an item the round does not hold has none left). The
        // deal's row lock is held, so two concurrent records cannot both pass.
        TicketRepository.InvoicedRound cap = target.cap();
        for (RecordDeliveryRequest.Line line : cap == null ? List.<RecordDeliveryRequest.Line>of() : normalized) {
            BigDecimal left = cap.lines().stream().filter(l -> l.itemId() == line.itemId())
                .map(TicketRepository.RoundLine::remaining).findFirst().orElse(BigDecimal.ZERO);
            if (line.qty().compareTo(left) > 0) {
                throw new ApiException(HttpStatus.CONFLICT, "จำนวนเกินที่รอบนี้ครอบคลุม (เหลือ " + qtyText(left) + ")",
                    Map.of("code", "ROUND_QTY_EXCEEDED"));
            }
        }
        for (RecordDeliveryRequest.Line line : normalized) {
            TicketItemDto item = itemsById.get(line.itemId());
            BigDecimal newDelivered = nullToZero(item.qtyDelivered()).add(line.qty());
            if (newDelivered.compareTo(item.deliverableQty()) > 0) { // qty less what was marked not delivered
                throw new ApiException(HttpStatus.CONFLICT, "จำนวนส่งมอบเกินจำนวนที่สั่ง");
            }
            if ("STOCK".equals(source)
                && newDelivered.compareTo(nullToZero(item.qtyFromStock())) > 0) {
                throw new ApiException(HttpStatus.CONFLICT,
                    "ส่งจากสต็อกได้ไม่เกินจำนวนที่ประกาศว่าพร้อมจากสต็อก");
            }
        }
        boolean finishesDeal = ticket.items().stream().allMatch(item -> nullToZero(item.qtyDelivered())
            .add(combined.getOrDefault(item.id(), BigDecimal.ZERO)).compareTo(item.deliverableQty()) >= 0);
        List<TicketRepository.UnlinkedGoods> unlinked = finishesDeal ? tickets.unlinkedGoods(s.id()) : List.of();
        if (completing && !unlinked.isEmpty()) {
            throw new ApiException(HttpStatus.CONFLICT, unlinkedGoodsMessage(unlinked), Map.of("code", "UNLINKED_IR_GOODS"));
        }
        long deliveryId = tickets.insertDeliveryRecord(
            s.id(), source, actor.id(), request.note(), request.recipientName(), normalized, deliveredAt, target.linkId(), noInvoiceNote,
            s.fulfillmentStatus(), s.salesStage()); // what the record changes on the deal, so an undo restores it
        TicketDto updated = requireTicket(s.id());
        TicketSummaryDto updatedSummary = updated.summary();
        boolean fullyDelivered = finishesDeal && unlinked.isEmpty();
        // A back-dated record says so in the history: the event itself is stamped when it was recorded.
        String message = deliveryMessage(updated.items(), normalized)
            + (deliveredAt == null ? "" : " · วันที่ส่ง " + ThaiText.date(request.deliveredOn()))
            + (noInvoiceNote == null ? "" : " · ส่งก่อนออกใบกำกับ: " + noInvoiceNote);
        tickets.addEventWithDocument(s.id(), actor.id(), actor.name(),
            TicketEventKind.DELIVERY_RECORDED, updatedSummary.status(), updatedSummary.status(), message,
            RelatedDocumentType.DELIVERY_RECORD, deliveryId);
        if (pickup) {
            String collected = DealNoticeText.dealLabel(s.code(), s.customerName())
                + (round == null ? "" : " · คำขอส่งของ ครั้งที่ " + round.roundNo())
                + " · ลูกค้ามารับของแล้ว โดย " + collector + " · บันทึกโดย " + actor.name();
            tickets.roundSalesPeople(target.linkId()).stream().filter(id -> id != actor.id()).forEach(id ->
                notifications.notifyEmployeeAtLinkTitled(id, "DELIVERY_TRIP", "ลูกค้ามารับของแล้ว", collected,
                    "/tickets/" + s.id() + "?tab=ship"));
        } else if (s.createdById() != actor.id()) {
            BigDecimal total = normalized.stream().map(RecordDeliveryRequest.Line::qty).reduce(BigDecimal.ZERO, BigDecimal::add);
            notifications.notifyEmployeeAtLink(s.createdById(), TicketEventKind.DELIVERY_RECORDED,
                "ส่งของแล้ว " + qtyText(total) + " แผ่น\n" + DealNoticeText.dealLabel(s.code(), s.customerName())
                    + (round == null ? " · ส่งก่อนออกใบกำกับ" : " · คำขอส่งของ ครั้งที่ " + round.roundNo()) + " · บันทึกโดย " + actor.name(),
                "/tickets/" + s.id() + "?tab=ship");
        }
        if (noInvoiceNote != null) {
            // Audit visibility: account and the sales manager hear of every delivery made before its tax invoice.
            String audit = actor.name() + " บันทึกส่งสินค้าก่อนออกใบกำกับภาษี\n"
                + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\nหมายเหตุ/เลขอ้างอิง: " + noInvoiceNote;
            notifications.notifyByRoleAtLink("account", TicketEventKind.DELIVERY_RECORDED, audit, "/finance/deals/" + s.id(), actor.id());
            notifications.notifyByRoleAtLink("sales_manager", TicketEventKind.DELIVERY_RECORDED, audit, "/tickets/" + s.id() + "?tab=ship", actor.id());
        }
        if (fullyDelivered) {
            tickets.updateFulfillmentStatus(s.id(), FulfilmentStatus.FULLY_DELIVERED);
            tickets.addEventWithDocument(s.id(), actor.id(), actor.name(),
                TicketEventKind.DELIVERY_COMPLETED, updatedSummary.status(), updatedSummary.status(),
                completing ? "ส่งมอบครบจากปุ่ม completeDelivery" : message,
                RelatedDocumentType.DELIVERY_RECORD, deliveryId);
            autoAdvanceStage(updatedSummary, DealStage.DELIVERED, actor);
            // Second CLOSED_PAID gate: a deal paid in full before delivery closes exactly when delivery completes (reload
            // so fulfilment reflects the just-written FULLY_DELIVERED).
            TicketSummaryDto afterDelivery = requireTicket(s.id()).summary();
            maybeAdvanceClosedPaid(afterDelivery, "FULLY_PAID".equals(afterDelivery.paymentStatus()), actor);
            // Hand-off: account collects any balance, then confirms the deal is close-ready.
            BigDecimal outstanding = afterDelivery.amountOutstanding();
            boolean owed = outstanding != null && outstanding.signum() > 0;
            notifications.notifyByRoleAtLink("account", TicketEventKind.DELIVERY_COMPLETED,
                actor.name() + " บันทึกส่งสินค้าครบทุกรายการแล้ว\n"
                    + DealNoticeText.dealLabel(afterDelivery.code(), afterDelivery.customerName()) + " · "
                    + (owed ? "ยอดค้างชำระ " + ThaiText.money(outstanding) + " บาท" : "ลูกค้าชำระเงินครบแล้ว")
                    + "\nสิ่งที่ต้องทำต่อ: "
                    + (owed ? "ติดตามรับชำระยอดที่เหลือ แล้วยืนยันพร้อมปิดงาน"
                            : "ยืนยันพร้อมปิดงานเพื่อส่งให้ CEO ตรวจสอบ"),
                "/finance/deals/" + s.id());
        } else {
            tickets.updateFulfillmentStatus(s.id(), FulfilmentStatus.PARTIALLY_DELIVERED);
        }
        return requireTicket(s.id());
    }

    /** วันที่ส่ง may go back at most this many days (owner answer 2, slice 6d). */
    static final int MAX_DELIVERY_BACK_DAYS = 7;

    /**
     * Slice 6d, วันที่ส่ง: the {@code delivered_at} to store for {@code deliveredOn}, or {@code null} for "the moment it
     * is recorded" (the column's {@code now()} default, exactly as before). Today, or no date, is that moment. A past
     * day — at most {@link #MAX_DELIVERY_BACK_DAYS} back on the Asia/Bangkok calendar — is stored at 12:00 Bangkok on
     * that day: every reader of the column takes its Bangkok calendar date (paymentTermsRowSql's
     * {@code delivered_on}, the history's date), and noon keeps that date the same in any zone from UTC−5 to UTC+12,
     * so a browser formatting the instant in local time still shows the day (UTC−5 to UTC+14). Never a future day.
     *
     * <p>Fix round 1 (L1, controller ruling): never before the day the order was confirmed either — the Asia/Bangkok
     * date of {@link TicketRepository#findOrderConfirmedAt} (the document chain's own "order confirmed": the latest
     * confirm-from-quotation event, else the latest CUSTOMER_CONFIRMED). The earliest allowed day is the later of
     * today − {@link #MAX_DELIVERY_BACK_DAYS} and that day, and the 400 names it. A deal with no confirmation event has
     * the 7-day window only.
     *
     * <p>400, writing nothing: this runs after the caller's permission check and before any write. The window is the
     * server's, not the client's.
     */
    private java.time.Instant backDatedDeliveryInstant(LocalDate deliveredOn, long ticketId) {
        if (deliveredOn == null) {
            return null;
        }
        LocalDate today = bangkokToday();
        if (deliveredOn.isAfter(today)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่ส่งต้องไม่เป็นวันในอนาคต");
        }
        LocalDate windowStart = today.minusDays(MAX_DELIVERY_BACK_DAYS);
        LocalDate confirmedOn = tickets.findOrderConfirmedAt(ticketId)
            .map(at -> LocalDate.ofInstant(at, java.time.ZoneId.of("Asia/Bangkok")))
            .orElse(null);
        boolean confirmationGoverns = confirmedOn != null && confirmedOn.isAfter(windowStart);
        LocalDate earliest = confirmationGoverns ? confirmedOn : windowStart;
        if (deliveredOn.isBefore(earliest)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, (confirmationGoverns
                ? "วันที่ส่งต้องไม่ก่อนวันยืนยันคำสั่งซื้อ"
                : "ย้อนวันที่ส่งได้ไม่เกิน " + MAX_DELIVERY_BACK_DAYS + " วัน")
                + " — เลือกได้ตั้งแต่ " + ThaiText.date(earliest));
        }
        if (deliveredOn.equals(today)) {
            return null;
        }
        return deliveredOn.atTime(12, 0).atZone(java.time.ZoneId.of("Asia/Bangkok")).toInstant();
    }

    @Transactional
    public TicketDto confirmFinalPayment(long ticketId, UserPrincipal actor) {
        return confirmFinalPayment(ticketId, actor, false);
    }

    @Transactional
    public TicketDto confirmFinalPayment(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate) {
        return confirmFinalPayment(ticketId, actor, confirmPossibleDuplicate, null);
    }

    @Transactional
    public TicketDto confirmFinalPayment(long ticketId, UserPrincipal actor, boolean confirmPossibleDuplicate,
                                         Instant receivedAt) {
        requireMoneyRecorder(ticketId, actor);
        requireAccountScope(ticketId, actor);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        if (!canConfirmFinalPaymentNow(s)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ต้องรับชำระมัดจำแล้วหรือรอชำระเงินงวดสุดท้าย (หรืองานนี้ได้รับการยกเว้นมัดจำ) และงานต้องถึงขั้นส่งมอบ (รอสินค้า/นำเข้าเสร็จสิ้น) ก่อนจึงจะยืนยันรับชำระเงินครบถ้วนได้");
        }
        BigDecimal outstanding = payableAmount(ticket).subtract(nullToZero(tickets.sumPaid(ticketId)));
        if (outstanding.signum() <= 0) {
            if (!"FULLY_PAID".equals(s.paymentStatus())) {
                // Multi-hop walk: DEPOSIT_PAID -> AWAITING_FINAL_PAYMENT -> FULLY_PAID (REQUIRED) or CUSTOMER_CONFIRMED ->
                // AWAITING_FINAL_PAYMENT -> FULLY_PAID (bypass) — both admitted by canConfirmFinalPaymentNow below, both
                // walked in one call.
                int rows = tickets.advancePaymentStatus(
                    ticketId, s.depositPolicy(), s.paymentStatus(), PaymentTrack.FULLY_PAID);
                requirePaymentAdvanced(rows);
                tickets.addEvent(ticketId, actor.id(), actor.name(),
                    TicketEventKind.FULLY_PAID, s.status(), s.status(), null);
                maybeAdvanceClosedPaid(s, true, actor);
                notifyRepOfFullyPaid(s, payableAmount(ticket), actor);
            }
            return requireTicket(ticketId);
        }
        RecordPaymentRequest request = new RecordPaymentRequest(
            "BALANCE", outstanding, receivedAt, "ยืนยันชำระส่วนที่เหลือ", null, null, false);
        return recordPaymentInternal(ticketId, request, actor, confirmPossibleDuplicate);
    }

    @Transactional
    public TicketDto recordPayment(long ticketId, RecordPaymentRequest request, UserPrincipal actor) {
        return recordPayment(ticketId, request, actor, false);
    }

    /**
     * {@code confirmPossibleDuplicate}: account has seen the "อาจซ้ำกับ RE-… ที่อัปโหลดแล้ว" warning (409
     * POSSIBLE_DUPLICATE, review H1) and says this is a different payment.
     */
    @Transactional
    public TicketDto recordPayment(long ticketId, RecordPaymentRequest request, UserPrincipal actor,
                                   boolean confirmPossibleDuplicate) {
        requireMoneyRecorder(ticketId, actor);
        requireAccountScope(ticketId, actor);
        return recordPaymentInternal(ticketId, request, actor, confirmPossibleDuplicate);
    }

    /**
     * Records one Express receipt row on a deal (spec 2026-11-15 §7.8, plan task 3.3) and returns the new receipt id.
     * The row's amount, date and Express document number come from account's uploaded file, never from the caller's
     * typing. Differences from {@link #recordPayment}, each deliberate:
     * <ul>
     *   <li>{@code source = 'EXPRESS'}, {@code receipt_ref} = the Express document number (V213's
     *       ux_payment_receipt_express_ref makes a second copy impossible), {@code customer_name} as printed;</li>
     *   <li>kind is decided here, not chosen: DEPOSIT while a REQUIRED-deposit deal's deposit is not yet settled,
     *       else BALANCE (plan decision 4); never ADJUSTMENT;</li>
     *   <li>an overpayment is refused (409) instead of offered with a reason, and so is a deal that is not ACTIVE (409):
     *       the caller leaves the row unmatched for a person to look at;</li>
     *   <li>reconciliation may advance the deposit (DEPOSIT_PAID / AWAITING_FINAL_PAYMENT, so DEPOSIT_RECEIVED), but it
     *       NEVER walks payment_status to FULLY_PAID, so CLOSED_PAID can never be reached by an upload (spec §11, "no
     *       deal closes without a human step"). Account's existing {@link #confirmFinalPayment} is still the step that
     *       does both, and finds nothing outstanding.</li>
     * </ul>
     * Who: {@link #EXPRESS_RECEIPT_ROLES} (account). A refusal is an {@link ExpressReceiptRefusal} carrying its reason
     * as a code (review M2): DEAL_NOT_ACTIVE, OVERPAYMENT, DUPLICATE (the number landed meanwhile).
     */
    @Transactional
    public long recordExpressReceipt(long ticketId, BigDecimal amount, Instant receivedAt, String expressDocNo,
                                     String customerName, UserPrincipal actor) {
        requireRole(actor, EXPRESS_RECEIPT_ROLES);
        return recordSourcedReceipt(ticketId, amount, receivedAt, expressDocNo, customerName, actor, "EXPRESS",
            "ต้องมีเลขที่เอกสาร Express", "Express");
    }

    /**
     * Records the money of a confirmed round tax invoice ({@code source = 'TAX_INVOICE'}, receipt_ref = the invoice
     * number). The invoice issuer is a per-person grant, not a role, so there is NO role check here: the caller
     * ({@code DeliveryRequestService#confirmInvoice}) has already required the grant and decided {@code amount} (the part
     * of the invoice not already recorded, never above what the order still owes). Same kind rule, event, expected-payment
     * and reconciliation steps as an Express row, because both go through one body.
     */
    @Transactional
    public long recordTaxInvoiceReceipt(long ticketId, BigDecimal amount, java.time.LocalDate invoiceDate,
                                        String invoiceNumber, UserPrincipal actor) {
        Instant receivedAt = invoiceDate == null ? null : invoiceDate.atTime(12, 0).atZone(java.time.ZoneId.of("Asia/Bangkok")).toInstant();
        return recordSourcedReceipt(ticketId, amount, receivedAt, invoiceNumber, null, actor, "TAX_INVOICE",
            "ต้องมีเลขที่ใบกำกับภาษี", "ใบกำกับ");
    }

    private long recordSourcedReceipt(long ticketId, BigDecimal amount, Instant receivedAt, String docNo,
                                      String customerName, UserPrincipal actor, String source, String missingRefMessage,
                                      String eventLabel) {
        if (amount == null || amount.signum() <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดรับชำระต้องมากกว่า 0");
        }
        String ref = blankToNull(docNo);
        if (ref == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, missingRefMessage);
        }
        tickets.lockTicketForUpdate(ticketId);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            throw new ExpressReceiptRefusal(ExpressReceiptRefusal.Reason.DEAL_NOT_ACTIVE,
                "งานไม่ได้อยู่ในสถานะ ACTIVE จึงบันทึกรับเงินไม่ได้");
        }
        BigDecimal payable = payableAmount(ticket);
        BigDecimal paid = nullToZero(tickets.sumPaid(ticketId));
        if (paid.add(amount).compareTo(payable) > 0) {
            throw new ExpressReceiptRefusal(ExpressReceiptRefusal.Reason.OVERPAYMENT,
                "ยอดนี้เกินยอดที่งานต้องชำระ ให้ฝ่ายบัญชีตรวจสอบ");
        }
        boolean depositWasSettled = depositSettled(s);
        // A tax invoice is the money of a delivery, never the deposit: BALANCE whatever the deposit's state (M10).
        boolean taxInvoice = "TAX_INVOICE".equals(source);
        String kind = taxInvoice ? "BALANCE" : expressReceiptKind(ticketId, s, depositWasSettled);
        long receiptId;
        try {
            receiptId = tickets.insertSourcedReceipt(ticketId, kind, amount, actor.id(), receivedAt, ref,
                blankToNull(customerName), source);
        } catch (DataIntegrityViolationException e) {
            throw new ExpressReceiptRefusal(ExpressReceiptRefusal.Reason.DUPLICATE, taxInvoice
                ? "เลขที่ " + ref + " มีรายการรับเงินที่ฝ่ายบัญชีบันทึกเองไว้แล้วในงานนี้ ให้ฝ่ายบัญชีลบรายการนั้นก่อน แล้วยืนยันใบกำกับอีกครั้ง"
                : "เลขที่เอกสาร " + eventLabel + " นี้ถูกบันทึกแล้ว");
        }
        BigDecimal newPaid = paid.add(amount);
        tickets.addEventWithDocument(ticketId, actor.id(), actor.name(), TicketEventKind.PAYMENT_RECORDED,
            s.status(), s.status(),
            "kind=" + kind + ", amount=" + amount + ", paid=" + newPaid + ", payable=" + payable + " — " + eventLabel + " " + ref,
            RelatedDocumentType.PAYMENT_RECEIPT, receiptId);
        tickets.applyReceiptToExpectedPayments(ticketId, kind, amount, bangkokDate(receivedAt), receiptId);
        reconcilePaymentStatus(ticketId, actor, false);
        boolean settledNow = depositSettled(requireTicket(ticketId).summary());
        if (settledNow) {
            routeAllStockDealToDelivery(ticketId, actor);
        }
        // The issuer's confirm notifies the rep itself, and an invoice is never "the deposit was confirmed".
        if (taxInvoice) {
            return receiptId;
        }
        if (settledNow && !depositWasSettled) {
            notifyRepOfDepositConfirmed(requireTicket(ticketId).summary(), amount);
        } else if (depositWasSettled) {
            notifyRepOfPaymentReceived(requireTicket(ticketId).summary(), amount,
                payable.subtract(nullToZero(tickets.sumPaid(ticketId))), actor);
        }
        return receiptId;
    }

    /**
     * Removes the TAX_INVOICE receipt a round's confirm created (the round's void), and nothing else. The expected
     * payments move back by the deltas stored at confirm, and the payment track steps back when no money is left (the
     * same {@code paid > 0} test {@link #reconcilePaymentStatus} advances on, run the other way). The deal's STAGE is left
     * where it is. Returns the payment status it stepped back to, or null. The caller holds the ticket lock.
     */
    @Transactional
    public String removeTaxInvoiceReceipt(long ticketId, long receiptId, String expectedDeltasJson) {
        tickets.deleteTaxInvoiceReceipt(ticketId, receiptId, expectedDeltasJson);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        boolean advancedByMoney = PaymentTrack.DEPOSIT_PAID.equals(s.paymentStatus())
            || PaymentTrack.AWAITING_FINAL_PAYMENT.equals(s.paymentStatus());
        if (advancedByMoney && nullToZero(tickets.sumPaid(ticketId)).signum() <= 0) {
            boolean notice = !DepositPolicy.bypassesDepositNotice(s.depositPolicy())
                && tickets.latestIssuedDepositNotice(ticketId).isPresent();
            String back = notice ? PaymentTrack.DEPOSIT_NOTICE_ISSUED : PaymentTrack.CUSTOMER_CONFIRMED;
            tickets.retreatPaymentStatus(ticketId, s.paymentStatus(), back);
            return back;
        }
        return null;
    }

    /** The {@code /api/tickets} entrypoint: ceo only since the H1 lockdown (billing is out of scope for the finance page). */
    @Transactional
    public TicketDto setBilling(long ticketId, BillingRequest request, UserPrincipal actor) {
        requireRole(actor, CEO_ROLES);
        return setBillingInternal(ticketId, request, actor);
    }

    private TicketDto setBillingInternal(long ticketId, BillingRequest request, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        tickets.updateBilling(ticketId, request.billingDate(), request.dueDate(), request.creditTermDays(),
            request.lastFollowUpAt(), request.nextFollowUpAt());
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.BILLING_UPDATED,
            s.status(), s.status(), "billing_date=" + request.billingDate() + ", due_date=" + request.dueDate());
        return requireTicket(ticketId);
    }

    private TicketDto recordPaymentInternal(long ticketId, RecordPaymentRequest request, UserPrincipal actor,
                                            boolean confirmPossibleDuplicate) {
        // Re-checked here though every caller already checks (list scope stays the caller's).
        if (!isMoneyRecorder(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (request == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุข้อมูลรับชำระเงิน");
        }
        // Serializes concurrent payments so only one sees the deposit go unsettled→settled (one rep notice).
        tickets.lockTicketForUpdate(ticketId);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        String kind = request.kind() == null ? null : request.kind().trim().toUpperCase();
        if (!PAYMENT_RECEIPT_KINDS.contains(kind)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับประเภทการรับชำระเงิน '" + request.kind() + "'");
        }
        BigDecimal amount = request.amount();
        if (amount == null || amount.signum() <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดรับชำระต้องมากกว่า 0");
        }
        if (!"ADJUSTMENT".equals(kind) && !confirmPossibleDuplicate) {
            // Review H1, reverse order: the same payment may already be on the deal from an Express upload.
            String twin = tickets.findExpressTwin(ticketId, amount, bangkokDate(request.receivedAt()),
                th.co.glr.hr.salesboard.receipts.ReceiptImportRepository.TWIN_DAYS).orElse(null);
            if (twin != null) {
                throw new ApiException(HttpStatus.CONFLICT,
                    "อาจซ้ำกับ " + twin + " ที่อัปโหลดแล้ว — ยืนยันอีกครั้งถ้าเป็นเงินคนละรายการ",
                    Map.of("code", "POSSIBLE_DUPLICATE", "expressDocNo", twin));
            }
        }
        BigDecimal payable = payableAmount(ticket);
        BigDecimal paid = nullToZero(tickets.sumPaid(ticketId));
        BigDecimal newPaid = paid.add(signedPaymentAmount(kind, amount));
        if (newPaid.signum() < 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ยอดรับชำระสุทธิห้ามติดลบ");
        }
        boolean overpaid = newPaid.compareTo(payable) > 0;
        boolean allowOverpayment = Boolean.TRUE.equals(request.allowOverpayment());
        String note = blankToNull(request.note());
        if (overpaid && !allowOverpayment) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "ยอดรับชำระเกินยอดที่ต้องชำระ กรุณายืนยัน overpayment พร้อมเหตุผล");
        }
        if (overpaid && (note == null || note.isBlank())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "การรับชำระเกินยอดต้องระบุเหตุผล");
        }
        boolean depositWasSettled = depositSettled(s);
        boolean wasFullyPaid = PaymentTrack.FULLY_PAID.equals(s.paymentStatus());
        String receiptRef = blankToNull(request.receiptRef());
        long receiptId;
        try {
            receiptId = tickets.insertPaymentReceipt(ticketId, kind, amount, actor.id(), request.receivedAt(),
                note, request.depositNoticeId(), receiptRef);
        } catch (DataIntegrityViolationException e) {
            if (receiptRef != null) {
                throw new ApiException(HttpStatus.CONFLICT, "เลขอ้างอิงรับชำระซ้ำ");
            }
            throw e;
        }
        tickets.addEventWithDocument(ticketId, actor.id(), actor.name(), TicketEventKind.PAYMENT_RECORDED,
            s.status(), s.status(),
            "kind=" + kind + ", amount=" + amount + ", paid=" + newPaid + ", payable=" + payable
                + (note != null ? " — " + note : ""),
            RelatedDocumentType.PAYMENT_RECEIPT, receiptId);
        tickets.applyReceiptRecordingDeltas(ticketId, kind, amount, bangkokDate(request.receivedAt()), receiptId);
        reconcilePaymentStatus(ticketId, actor, true);
        // Deposit settled (a notice alone is not money): an all-stock deal is ready to deliver.
        boolean settledNow = depositSettled(requireTicket(ticketId).summary());
        if (settledNow) {
            routeAllStockDealToDelivery(ticketId, actor);
        }
        TicketDto result = requireTicket(ticketId); // post-route: the notice's next step reads fulfillmentStatus
        // Hand-off: only the payment that takes the deposit from unsettled to settled tells the rep.
        if (settledNow && !depositWasSettled) {
            notifyRepOfDepositConfirmed(result.summary(), amount);
            // The deposit notice carries the next step, but a payment that also clears the deal must say so too
            // (a later confirmFinalPayment is a no-op).
            if (!wasFullyPaid && PaymentTrack.FULLY_PAID.equals(result.summary().paymentStatus())) {
                notifyRepOfFullyPaid(result.summary(), payable, actor);
            }
        } else if (depositWasSettled && !"ADJUSTMENT".equals(kind)) {
            // A later payment -- ONE notice per payment action, fully-paid wins over received.
            boolean nowFullyPaid = PaymentTrack.FULLY_PAID.equals(result.summary().paymentStatus());
            if (nowFullyPaid && !wasFullyPaid) {
                notifyRepOfFullyPaid(result.summary(), payable, actor);
            } else if (!nowFullyPaid) {
                BigDecimal outstanding = payable.subtract(nullToZero(tickets.sumPaid(ticketId)));
                notifyRepOfPaymentReceived(result.summary(), amount, outstanding, actor);
            }
        }
        return result;
    }

    private void notifyRepOfPaymentReceived(TicketSummaryDto s, BigDecimal received, BigDecimal outstanding,
                                            UserPrincipal actor) {
        notifications.notifyEmployeeAtLink(s.createdById(), TicketEventKind.PAYMENT_RECEIVED,
            "ฝ่ายบัญชี (" + actor.name() + ") บันทึกรับชำระเงิน " + ThaiText.money(received) + " บาท แล้ว\n"
                + DealNoticeText.dealLabel(s.code(), s.customerName()) + " · ยอดค้างชำระ "
                + ThaiText.money(outstanding) + " บาท\n" + DealNoticeText.FYI,
            "/tickets/" + s.id());
    }

    private void notifyRepOfFullyPaid(TicketSummaryDto s, BigDecimal payable, UserPrincipal actor) {
        notifications.notifyEmployeeAtLink(s.createdById(), TicketEventKind.PAYMENT_FULLY_PAID,
            "ฝ่ายบัญชี (" + actor.name() + ") ยืนยันว่าลูกค้าชำระเงินครบแล้ว\n"
                + DealNoticeText.dealLabel(s.code(), s.customerName()) + " · ยอดรวม "
                + ThaiText.money(payable) + " บาท\n" + DealNoticeText.FYI,
            "/tickets/" + s.id());
    }

    /** What the rep does next: nothing to import (all stock), create the IR, or check the IRs already issued. */
    private void notifyRepOfDepositConfirmed(TicketSummaryDto s, BigDecimal amount) {
        String next = FulfilmentStatus.FROM_STOCK.equals(s.fulfillmentStatus())
            ? "สินค้ามาจากสต็อกทั้งหมด นัดวันส่งสินค้ากับลูกค้าได้เลย"
            : s.fulfillmentStatus() == null
                ? "สร้างใบขอซื้อ (IR) ส่งให้ฝ่ายนำเข้าสั่งซื้อสินค้า"
                : "ตรวจว่าออกใบขอซื้อ (IR) ครบทุกโรงงานแล้ว";
        notifications.notifyEmployeeAtLink(s.createdById(), TicketEventKind.DEPOSIT_PAYMENT_CONFIRMED,
            "ฝ่ายบัญชียืนยันรับเงินมัดจำ " + ThaiText.money(amount) + " บาท แล้ว\n"
                + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\nสิ่งที่ต้องทำต่อ: " + next,
            "/tickets/" + s.id());
    }

    /**
     * {@code allowFullyPaid = false} (an Express upload, {@link #recordExpressReceipt}) skips the FULLY_PAID walk — and
     * with it {@link #maybeAdvanceClosedPaid} — leaving only the deposit advance below.
     */
    private void reconcilePaymentStatus(long ticketId, UserPrincipal actor, boolean allowFullyPaid) {
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        BigDecimal payable = payableAmount(ticket);
        BigDecimal paid = nullToZero(tickets.sumPaid(ticketId));
        if (allowFullyPaid && payable.signum() > 0 && paid.compareTo(payable) >= 0) {
            // Rule 4/5 tightening: null may only advance to CUSTOMER_CONFIRMED. A payment recorded (by account) before the
            // customer was ever confirmed must not silently promote payment_status straight to FULLY_PAID — it stays null
            // until confirmCustomer eventually runs.
            if (s.paymentStatus() != null && !"FULLY_PAID".equals(s.paymentStatus())) {
                // The walk PERSISTS every hop, so a REQUIRED deal jumping from DEPOSIT_PAID goes through
                // AWAITING_FINAL_PAYMENT on the way. The final hop keeps its own FULLY_PAID event below, so intermediates are
                // every hop except the last.
                List<String> hops = PaymentTrack.stepsBetween(
                    s.depositPolicy(), s.paymentStatus(), PaymentTrack.FULLY_PAID);
                int rows = tickets.advancePaymentStatus(
                    ticketId, s.depositPolicy(), s.paymentStatus(), PaymentTrack.FULLY_PAID);
                requirePaymentAdvanced(rows);
                for (String hop : hops.subList(0, Math.max(0, hops.size() - 1))) {
                    if (PaymentTrack.AWAITING_FINAL_PAYMENT.equals(hop)) {
                        tickets.addEvent(ticketId, actor.id(), actor.name(),
                            TicketEventKind.AWAITING_FINAL_PAYMENT, s.status(), s.status(), null);
                    }
                }
                tickets.addEvent(ticketId, actor.id(), actor.name(),
                    TicketEventKind.FULLY_PAID, s.status(), s.status(), null);
                // One payment covering everything is also the deposit landing (feedback #93). Before CLOSED_PAID: both
                // compare against this pre-write summary, so the other order would move a closed deal back.
                autoAdvanceStage(s, DealStage.DEPOSIT_RECEIVED, actor);
                maybeAdvanceClosedPaid(s, true, actor);
            }
            return;
        }
        if (paid.signum() <= 0 || "FULLY_PAID".equals(s.paymentStatus())) {
            return;
        }
        // Rule 5: null is no longer a valid starting point for anything but CUSTOMER_CONFIRMED. Guarded explicitly
        // instead.
        boolean eligibleForDepositAdvance =
            s.paymentStatus() != null
                && ("CUSTOMER_CONFIRMED".equals(s.paymentStatus())
                    || "DEPOSIT_NOTICE_ISSUED".equals(s.paymentStatus())
                    || DepositPolicy.bypassesDepositNotice(s.depositPolicy()));
        // The idempotency guard MUST compare against the policy-resolved target, not the DEPOSIT_PAID literal. Found
        // by adversarial review; the pre-existing test records only ONE partial payment, which is why the suite was
        // green.
        String depositTarget = DepositPolicy.bypassesDepositNotice(s.depositPolicy())
            ? PaymentTrack.AWAITING_FINAL_PAYMENT
            : PaymentTrack.DEPOSIT_PAID;
        if (eligibleForDepositAdvance && !depositTarget.equals(s.paymentStatus())) {
            // ⚠ Semantic change (site 6): the bypass path has no DEPOSIT_PAID state at all — a bypass deal's first payment
            // now targets AWAITING_FINAL_PAYMENT, the corresponding state on that path, instead of the DEPOSIT_PAID
            // literal PaymentTrack now refuses for a bypass policy.
            int rows = tickets.advancePaymentStatus(
                ticketId, s.depositPolicy(), s.paymentStatus(), depositTarget);
            requirePaymentAdvanced(rows);
            tickets.addEvent(ticketId, actor.id(), actor.name(),
                TicketEventKind.DEPOSIT_PAID, s.status(), s.status(), null);
            autoAdvanceStage(s, DealStage.DEPOSIT_RECEIVED, actor);
            // Site 7: only reachable when site 6 targeted DEPOSIT_PAID.
            // A mixed deal already PARTIALLY_DELIVERED has the goods in too when the durable GOODS_RECEIVED event exists
            // (the rollup wrote it without a payment move while the deposit was still unpaid).
            if (PaymentTrack.DEPOSIT_PAID.equals(depositTarget)
                    && ("GOODS_RECEIVED".equals(s.fulfillmentStatus())
                        || (FulfilmentStatus.PARTIALLY_DELIVERED.equals(s.fulfillmentStatus()) && tickets.hasReceivedGoods(ticketId)))) {
                int rows2 = tickets.advancePaymentStatus(
                    ticketId, s.depositPolicy(), depositTarget, PaymentTrack.AWAITING_FINAL_PAYMENT);
                requirePaymentAdvanced(rows2);
                tickets.addEvent(ticketId, actor.id(), actor.name(),
                    TicketEventKind.AWAITING_FINAL_PAYMENT, s.status(), s.status(), null);
            }
        }
    }

    /**
     * An Express receipt is DEPOSIT money while the deal's latest ISSUED deposit notice is still owed (its total
     * payable above the DEPOSIT receipts so far) — not only until the first instalment settles the deposit on the
     * payment track (review N2, probe Q2). With no notice: DEPOSIT while a REQUIRED deposit is unsettled. Else BALANCE.
     */
    private String expressReceiptKind(long ticketId, TicketSummaryDto s, boolean depositSettled) {
        var notice = tickets.latestIssuedDepositNotice(ticketId).orElse(null);
        if (notice != null && notice.totalPayable() != null) {
            return notice.totalPayable().compareTo(tickets.sumDepositReceipts(ticketId)) > 0 ? "DEPOSIT" : "BALANCE";
        }
        return DepositPolicy.REQUIRED.equals(s.depositPolicy()) && !depositSettled ? "DEPOSIT" : "BALANCE";
    }

    /** The Asia/Bangkok calendar date of a receipt (now when it has no time). */
    static java.time.LocalDate bangkokDate(Instant at) {
        return (at == null ? Instant.now() : at).atZone(java.time.ZoneId.of("Asia/Bangkok")).toLocalDate();
    }

    private BigDecimal signedPaymentAmount(String kind, BigDecimal amount) {
        return "ADJUSTMENT".equals(kind) ? amount.negate() : amount;
    }

    /** Payment payable precedence for Phase 3: latest ACCEPTED quotation (BUYER, then OWNER, then any), latest
     * ISSUED/SENT quotation with the same recipient preference, latest issued deposit notice total, then approved
     * line totals. */
    private BigDecimal payableAmount(TicketDto ticket) {
        return nullToZero(tickets.payableAmount(ticket.summary().id()));
    }

    private static BigDecimal nullToZero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private static Map<Long, TicketItemDto> itemMap(List<TicketItemDto> items) {
        Map<Long, TicketItemDto> map = new LinkedHashMap<>();
        for (TicketItemDto item : items) {
            map.put(item.id(), item);
        }
        return map;
    }

    private TicketItemDto requireLineItem(Map<Long, TicketItemDto> itemsById, Long itemId) {
        if (itemId == null || !itemsById.containsKey(itemId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรายการนี้ในงาน");
        }
        return itemsById.get(itemId);
    }

    /** Per order line, the pieces that may still be delivered: deliverable quantity less delivered. A hint only. */
    public Map<Long, BigDecimal> availableToDeliver(long ticketId) {
        Map<Long, BigDecimal> out = new LinkedHashMap<>();
        for (TicketItemDto item : requireTicket(ticketId).items()) {
            out.put(item.id(), item.deliverableQty().subtract(nullToZero(item.qtyDelivered())).max(BigDecimal.ZERO));
        }
        return out;
    }

    // ── a line the factory never sent (V240) ─────────────────────────────────────────────────────────────────────────

    private static final Set<String> NOT_DELIVERED_ROLES = Set.of("sales_manager", "ceo");

    /**
     * Most of a line that may be marked not delivered: what has not arrived and is not on its way. The quantity less what
     * was delivered or is in the warehouse (a RECEIVED lot with received above 0), less stock coverage; a lot on a round that
     * has not yet received refuses, and so does a lot recorded as 0 received (it goes back to รอจัดรอบนำเข้า first). A line no
     * ISSUED IR line points at does not apply. Includes what is already marked (the mark replaces it).
     */
    private BigDecimal notDeliveredAllowed(TicketItemDto item) {
        TicketRepository.LineArrival a = tickets.lineArrival(item.ticketId(), item.id());
        if (a.irLines() == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "รายการนี้ไม่มีใบขอซื้อ (IR) ที่ออกเลขแล้ว จึงบันทึกว่าไม่ได้รับของไม่ได้");
        }
        if (a.inProgress().signum() > 0) {
            throw new ApiException(HttpStatus.CONFLICT, "มีสินค้าของรายการนี้อยู่ในรอบนำเข้าที่ยังดำเนินการอยู่ (" + qtyText(a.inProgress())
                + ") บันทึกว่าไม่ได้รับของไม่ได้ จนกว่ารอบนำเข้าจะถึงโกดังหรือเอาออกจากรอบนำเข้า");
        }
        if (a.zeroReceivedLots() > 0) {
            throw new ApiException(HttpStatus.CONFLICT, "มีล็อตที่บันทึกว่าถึงโกดัง 0 ให้กดกลับไปรอจัดรอบนำเข้าก่อนจึงจะบันทึกว่าไม่ได้รับของได้");
        }
        BigDecimal arrived = nullToZero(item.qtyFromStock()).add(a.received()).max(nullToZero(item.qtyDelivered()));
        return nullToZero(item.qty()).subtract(arrived).max(BigDecimal.ZERO);
    }

    /** The most a line may be marked not delivered, for the sheet's default (sales manager / CEO). */
    public BigDecimal notDeliveredAllowed(long ticketId, long itemId, UserPrincipal actor) {
        requireRole(actor, NOT_DELIVERED_ROLES);
        TicketDto ticket = requireTicket(ticketId);
        return notDeliveredAllowed(requireLineItem(itemMap(ticket.items()), itemId));
    }

    /**
     * Marks {@code qty} of a deal line "ไม่ได้รับของ" (sales manager / CEO, ACTIVE deal, ticket row lock taken by the caller
     * after the round and IR locks). Changes no amount. Writes the event and tells the rep and account (bell only).
     */
    @Transactional
    public TicketDto markLineNotDelivered(long ticketId, long itemId, MarkNotDeliveredRequest request, UserPrincipal actor) {
        requireRole(actor, NOT_DELIVERED_ROLES);
        tickets.lockTicketForUpdate(ticketId);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        TicketItemDto item = requireLineItem(itemMap(ticket.items()), itemId);
        String reason = request == null || request.reason() == null ? "" : request.reason().trim();
        BigDecimal qty = request == null || request.qty() == null ? BigDecimal.ZERO : request.qty().setScale(2, java.math.RoundingMode.HALF_UP);
        if (qty.signum() <= 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "จำนวนต้องมากกว่า 0");
        }
        if (reason.isEmpty() || reason.length() > 255) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุเหตุผล (ไม่เกิน 255 ตัวอักษร)");
        }
        BigDecimal allowed = notDeliveredAllowed(item);
        if (qty.compareTo(allowed) > 0) {
            throw new ApiException(HttpStatus.CONFLICT, "บันทึกว่าไม่ได้รับของได้ไม่เกิน " + qtyText(allowed) + " (ส่วนที่ยังไม่ถึงโกดังและไม่ได้อยู่ระหว่างขนส่ง)");
        }
        // the same rule as clearing: goods-received cannot be taken back, so the marked quantity cannot shrink after it
        if (qty.compareTo(nullToZero(item.qtyNotDelivered())) < 0 && (s.closeConfirmedAt() != null || DealStage.CLOSED_PAID.equals(s.salesStage()))) {
            throw new ApiException(HttpStatus.CONFLICT, "ยืนยันปิดงานหรือรับเงินครบแล้ว จึงลดจำนวนที่บันทึกไม่ได้รับของไม่ได้");
        }
        if (qty.compareTo(nullToZero(item.qtyNotDelivered())) < 0 && tickets.hasReceivedGoods(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้บันทึกรับสินค้าครบแล้ว จึงลดจำนวนที่บันทึกไม่ได้รับของไม่ได้");
        }
        if (tickets.setNotDelivered(ticketId, itemId, qty, reason, actor.id()) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "จำนวนที่ส่งแล้วเปลี่ยนไป กรุณาโหลดใหม่");
        }
        reopenIfNoLongerComplete(ticketId, s, actor);
        String line = deliveryLineName(item) + " " + qtyText(qty);
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.LINE_NOT_DELIVERED, s.status(), s.status(),
            "ไม่ได้รับของ: " + line + " · เหตุผล: " + reason);
        String text = actor.name() + " บันทึกว่าไม่ได้รับของ: " + line + "\nเหตุผล: " + reason + "\n"
            + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\nยอดเงินไม่เปลี่ยนอัตโนมัติ ฝ่ายบัญชีจัดการคืนเงินหรือเครดิตตามปกติ";
        notifications.notifyEmployeeBellOnly(s.createdById(), TicketEventKind.LINE_NOT_DELIVERED, text, "/tickets/" + ticketId + "?tab=ship");
        notifications.notifyByRoleBellOnly("account", TicketEventKind.LINE_NOT_DELIVERED, text, "/finance/deals/" + ticketId);
        return requireTicket(ticketId);
    }

    /** Takes the mark off a line (sales manager / CEO). Refused once the deal is closed. */
    @Transactional
    public TicketDto clearLineNotDelivered(long ticketId, long itemId, UserPrincipal actor) {
        requireRole(actor, NOT_DELIVERED_ROLES);
        tickets.lockTicketForUpdate(ticketId);
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        if (DealLifecycle.COMPLETED.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, "ปิดงานแล้ว ยกเลิกการบันทึกไม่ได้รับของไม่ได้");
        }
        requireActive(s);
        if (s.closeConfirmedAt() != null || DealStage.CLOSED_PAID.equals(s.salesStage())) { // commission may already be recorded
            throw new ApiException(HttpStatus.CONFLICT, "ยืนยันปิดงานหรือรับเงินครบแล้ว จึงยกเลิกการบันทึกไม่ได้รับของไม่ได้");
        }
        // Goods-received cannot be taken back, and it would let the un-arrived quantity be delivered as if it had come.
        if (tickets.hasReceivedGoods(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้บันทึกรับสินค้าครบแล้ว จึงยกเลิกการบันทึกไม่ได้รับของไม่ได้");
        }
        TicketItemDto item = requireLineItem(itemMap(ticket.items()), itemId);
        if (tickets.clearNotDelivered(ticketId, itemId) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "รายการนี้ไม่ได้ถูกบันทึกว่าไม่ได้รับของ");
        }
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.LINE_NOT_DELIVERED_CLEARED, s.status(), s.status(),
            "ยกเลิกการบันทึกไม่ได้รับของ: " + deliveryLineName(item));
        reopenIfNoLongerComplete(ticketId, s, actor);
        return requireTicket(ticketId);
    }

    /** The deal was complete only because of a mark that was cleared or lowered: it is open again. */
    private void reopenIfNoLongerComplete(long ticketId, TicketSummaryDto s, UserPrincipal actor) {
        if (FulfilmentStatus.FULLY_DELIVERED.equals(s.fulfillmentStatus())
            && !requireTicket(ticketId).items().stream().allMatch(i -> nullToZero(i.qtyDelivered()).compareTo(i.deliverableQty()) >= 0)) {
            tickets.updateFulfillmentStatus(ticketId, FulfilmentStatus.PARTIALLY_DELIVERED);
            // delivery is open again, so the stage cannot stay past it
            if (DealStage.DELIVERED.equals(s.salesStage())) {
                tickets.updateSalesStage(ticketId, DealStage.DELIVERY_SCHEDULING);
                tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.STAGE_CHANGED, s.salesStage(), DealStage.DELIVERY_SCHEDULING,
                    "กลับมารอส่งของ: จำนวนที่บันทึกไม่ได้รับของลดลง");
            }
        }
    }

    /**
     * Marking the last open quantity completes delivery the way the last delivery does: FULLY_DELIVERED, the stage, the
     * closed-paid check and account's hand-off, once (nothing when the deal is already FULLY_DELIVERED or something is open).
     */
    @Transactional
    public TicketDto completeDeliveryIfDone(long ticketId, UserPrincipal actor) {
        return completeDeliveryIfDone(ticketId, actor, "ส่งมอบครบ: ส่วนที่ไม่ได้รับของถูกบันทึกแล้ว", " (มีรายการที่ไม่ได้รับของ)");
    }

    public String fulfilmentStatusOf(long ticketId) {
        return requireTicket(ticketId).summary().fulfillmentStatus();
    }

    /** The IR goods that held the deal open were linked or dropped: an already delivered deal completes now. */
    @Transactional
    public void completeDeliveryAfterIrRevision(long ticketId, UserPrincipal actor) {
        requireTicketLocked(ticketId);
        completeDeliveryIfDone(ticketId, actor, "ส่งมอบครบ: ไม่มีสินค้าใน IR ที่ค้างนอกรายการของงานแล้ว", "");
    }

    private TicketDto completeDeliveryIfDone(long ticketId, UserPrincipal actor, String eventNote, String noticeNote) {
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle()) || FulfilmentStatus.FULLY_DELIVERED.equals(s.fulfillmentStatus())
            || ticket.items().isEmpty()
            || !ticket.items().stream().allMatch(i -> nullToZero(i.qtyDelivered()).compareTo(i.deliverableQty()) >= 0)
            || !tickets.unlinkedGoods(ticketId).isEmpty()) {
            return ticket;
        }
        tickets.updateFulfillmentStatus(ticketId, FulfilmentStatus.FULLY_DELIVERED);
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.DELIVERY_COMPLETED, s.status(), s.status(),
            eventNote);
        autoAdvanceStage(s, DealStage.DELIVERED, actor);
        TicketSummaryDto after = requireTicket(ticketId).summary();
        maybeAdvanceClosedPaid(after, "FULLY_PAID".equals(after.paymentStatus()), actor);
        BigDecimal outstanding = after.amountOutstanding();
        boolean owed = outstanding != null && outstanding.signum() > 0;
        notifications.notifyByRoleAtLink("account", TicketEventKind.DELIVERY_COMPLETED,
            actor.name() + " บันทึกส่งสินค้าครบทุกรายการแล้ว" + noticeNote + "\n"
                + DealNoticeText.dealLabel(after.code(), after.customerName()) + " · "
                + (owed ? "ยอดค้างชำระ " + ThaiText.money(outstanding) + " บาท" : "ลูกค้าชำระเงินครบแล้ว")
                + "\nสิ่งที่ต้องทำต่อ: " + (owed ? "ติดตามรับชำระยอดที่เหลือ แล้วยืนยันพร้อมปิดงาน" : "ยืนยันพร้อมปิดงานเพื่อส่งให้ CEO ตรวจสอบ"),
            "/finance/deals/" + ticketId);
        return requireTicket(ticketId);
    }

    /** Role gate of the not-delivered actions, for callers that lock before calling them. */
    public void requireNotDeliveredRole(UserPrincipal actor) {
        requireRole(actor, NOT_DELIVERED_ROLES);
    }

    /** Per line, what the warehouse may still deliver now: deliverable less delivered (never below 0).
     * Read by whoever may record a delivery (the deal's sales side, any warehouse staff); the dialogs default to it. */
    public Map<Long, BigDecimal> warehouseRemaining(long ticketId, UserPrincipal actor) {
        TicketDto ticket = requireTicket(ticketId);
        requireRoundDeliveryAccess(ticket.summary(), actor);
        return availableToDeliver(ticketId);
    }

    private static String unlinkedGoodsMessage(List<TicketRepository.UnlinkedGoods> goods) {
        return "ยังส่งมอบครบไม่ได้ เพราะสินค้าใน IR ยังไม่อยู่ในรายการของงาน: "
            + goods.stream().map(g -> g.product() + " " + qtyText(g.qty()) + (g.unit() == null ? "" : " " + g.unit()) + " (" + g.docNumber() + ")")
                .collect(java.util.stream.Collectors.joining(", "))
            + " · สินค้านี้ถูกพักไว้ ยังส่งมอบครบไม่ได้ — ติดต่อฝ่ายนำเข้าหรือผู้ดูแลระบบ";
    }

    /** Whether ส่งมอบครบ would pass the source caps, for the lines completeRound would take: the oldest invoiced round's
     * remaining lines when there is one, else every open line of the deal. */
    private boolean canCompleteWholeDelivery(TicketDto ticket) {
        TicketSummaryDto s = ticket.summary();
        java.util.Set<Long> unchecked = tickets.uncheckedOutsideRoundIds(s.id());
        List<TicketRepository.InvoicedRound> open = tickets.findInvoicedRounds(s.id()).stream()
            .filter(TicketRepository.InvoicedRound::hasRemaining).toList();
        TicketRepository.InvoicedRound round = open.stream().filter(r -> !unchecked.contains(r.id())).findFirst().orElse(null);
        if (round == null && !open.isEmpty()) {
            return false; // only a flagged round the warehouse has not checked is left (spec 0028)
        }
        Map<Long, TicketItemDto> itemsById = itemMap(ticket.items());
        // item -> the total delivered once completed
        Map<Long, BigDecimal> need = new LinkedHashMap<>();
        if (round != null) {
            round.lines().stream().filter(l -> l.remaining().signum() > 0 && itemsById.containsKey(l.itemId()))
                .forEach(l -> need.put(l.itemId(), nullToZero(itemsById.get(l.itemId()).qtyDelivered()).add(l.remaining())));
        } else {
            ticket.items().stream().filter(item -> item.deliverableQty().compareTo(nullToZero(item.qtyDelivered())) > 0)
                .forEach(item -> need.put(item.id(), item.deliverableQty()));
        }
        if (need.isEmpty()) {
            return false;
        }
        boolean finishesDeal = ticket.items().stream().allMatch(item ->
            need.getOrDefault(item.id(), nullToZero(item.qtyDelivered())).compareTo(item.deliverableQty()) >= 0);
        if (finishesDeal && !tickets.unlinkedGoods(s.id()).isEmpty()) {
            return false;
        }
        return true;
    }

    private static boolean hasRemainingDelivery(TicketDto ticket) {
        return ticket.items().stream()
            .anyMatch(item -> item.deliverableQty().compareTo(nullToZero(item.qtyDelivered())) > 0);
    }

    /** brand model size, as the delivery history shows it; "รายการ <id>" when all three are blank. */
    private static String deliveryLineName(TicketItemDto item) {
        String name = Stream.of(item.brand(), item.model(), item.size())
            .filter(part -> part != null && !part.isBlank()).collect(Collectors.joining(" "));
        return name.isEmpty() ? "รายการ " + item.id() : name;
    }

    private static String deliveryMessage(List<TicketItemDto> updatedItems, List<RecordDeliveryRequest.Line> lines) {
        Map<Long, TicketItemDto> itemsById = itemMap(updatedItems);
        return lines.stream()
            .map(line -> {
                TicketItemDto item = itemsById.get(line.itemId());
                if (item == null) {
                    return "รายการ " + line.itemId() + ": +" + line.qty().stripTrailingZeros().toPlainString();
                }
                return deliveryLineName(item) + ": "
                    + nullToZero(item.qtyDelivered()).stripTrailingZeros().toPlainString()
                    + "/" + nullToZero(item.qty()).stripTrailingZeros().toPlainString();
            })
            .toList()
            .toString();
    }

    private boolean canConfirmFinalPaymentNow(TicketSummaryDto s) {
        // Rule 4/5 (payment-track state machine): null may only advance to CUSTOMER_CONFIRMED — it no longer qualifies
        // as "deposit bypassed" here, even on a bypass policy. Deliberate behaviour change; see the branch report.
        boolean depositBypassed = DepositPolicy.bypassesDepositNotice(s.depositPolicy())
            && "CUSTOMER_CONFIRMED".equals(s.paymentStatus());
        // Owner ruling 2026-11-07: closed until money-milestone 3 is done (DELIVERY_SCHEDULING or later).
        // A null/unknown stage indexes -1, so it fails closed.
        boolean pastProcurement = DealStage.indexOf(s.salesStage()) >= DealStage.indexOf(DealStage.DELIVERY_SCHEDULING);
        return pastProcurement && ("AWAITING_FINAL_PAYMENT".equals(s.paymentStatus())
            || "DEPOSIT_PAID".equals(s.paymentStatus())
            || depositBypassed);
    }

    // Deal pipeline (V50): 14-stage journey on the ticket itself ────────── NOTE on sales_manager: handoff 58 made
    // it read+comment-only on the ticket's OPERATIONAL actions, and that stands. Never extend it beyond these
    // three methods.

    // The three target-stage sets live in DealStage (SALES_TARGET_STAGES / ACCOUNT_TARGET_STAGES
    // / IMPORT_TARGET_STAGES) so that the gate a client is TOLD about and the gate that is
    // ENFORCED are the same object. They are a permission surface and
    // requireStageWriteAccess keys off exactly them.

    /** The /api/tickets entrypoint. H1 lockdown: refuses account outright -- account moves a money stage through
     * #financeUpdateStage, on deals inside its list scope only. */
    @Transactional
    public TicketDto updateStage(long ticketId, String targetStage, String note, UserPrincipal actor) {
        if ("account".equals(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        return updateStageInternal(ticketId, targetStage, note, actor);
    }

    /** The finance entrypoint: account or ceo, a MONEY stage only (DealStage#ACCOUNT_TARGET_STAGES:
     * DEPOSIT_RECEIVED / CLOSED_PAID), account row-scoped. The stage rules themselves -- write gate, fact gates,
     * note rule, tracking readiness -- are the untouched #updateStageInternal. */
    @Transactional
    public TicketDto financeUpdateStage(long ticketId, String targetStage, String note, UserPrincipal actor) {
        requireRole(actor, ACCOUNT_ROLES);
        if (!DealStage.isValid(targetStage)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับสถานะขั้นตอนการขาย '" + targetStage + "'");
        }
        if (!DealStage.ACCOUNT_TARGET_STAGES.contains(targetStage)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        requireAccountScope(ticketId, actor);
        return updateStageInternal(ticketId, targetStage, note, actor);
    }

    private TicketDto updateStageInternal(long ticketId, String targetStage, String note, UserPrincipal actor) {
        if (!DealStage.isValid(targetStage)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับสถานะขั้นตอนการขาย '" + targetStage + "'");
        }
        TicketSummaryDto s = requireTicket(ticketId).summary();
        // Account only ever moves a money stage FORWARD. Account reaches this
        // method only through financeUpdateStage (updateStage refuses it).
        if ("account".equals(actor.role()) && DealStage.indexOf(targetStage) < DealStage.indexOf(s.salesStage())) {
            throw new ApiException(HttpStatus.CONFLICT, "ฝ่ายบัญชีเลื่อนขั้นได้เฉพาะไปข้างหน้า ย้อนขั้นไม่ได้");
        }
        requireStageMoveAllowed(s, targetStage, actor);
        // ONE decision, two messages. DealStage.requiresJustification owns both directions, so
        // there is no second mechanism to keep in step. (A raw `indexOf(target) -
        // indexOf(current) > 1` skip check would demand a written justification for three of the
        // business's four normal routes: an owner buying direct skips S3/S4/S7/S8; a
        // contractor arriving with a BOQ starts at S8; an in-stock deal skips PROCUREMENT.)
        boolean backward = DealStage.indexOf(targetStage) < DealStage.indexOf(s.salesStage());
        if (DealStage.requiresJustification(s.salesStage(), targetStage)
                && (note == null || note.isBlank())) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                backward ? "การย้อนสถานะกลับต้องระบุเหตุผล" : "การข้ามขั้นตอนต้องระบุเหตุผล");
        }
        // "Kill the weekly report" gate: real forward progress on a MANUAL
        // updateStage — genuinely advancing (target index strictly greater than current) — is
        // blocked unless the rep has kept the deal's tracking fields current. Deliberately keyed
        // off a strictly-greater index and nothing else: `backward` above is purely a message
        // selector (the routine-backward-move exception lives inside
        // DealStage.requiresJustification), so this gate must not be expressed as "!backward" —
        // that would flip the routine QUOTE_DESIGN_SIDE -> SPEC_APPROVED move into the gate. It is
        // index-wise backward and therefore not forward progress, which is exactly what excludes
        // it here. autoAdvanceStage (the system-driven path) is a separate method entirely and
        // never runs through here, so it is never gated by this block.
        if (DealStage.indexOf(targetStage) > DealStage.indexOf(s.salesStage())) {
            requireStageAdvanceReadiness(s, tickets.hasActivitySinceLastStageChange(ticketId));
        }
        tickets.updateSalesStage(ticketId, targetStage);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.STAGE_CHANGED, s.salesStage(), targetStage, blankToNull(note));
        return requireTicket(ticketId);
    }

    /**
     * Every gate a manual stage move must clear that does not depend on the note, in the order
     * {@link #updateStage} runs them.
     *
     * <p>Separate so that {@link #stageDecisions} can ask the question by <em>calling this and
     * catching</em> rather than by re-deriving it: a client that renders "may I move there?" and
     * a server that answers it must not be two implementations (a client-side copy of the write
     * gate or the note rule goes stale and demands a written reason for routes the server
     * accepts without one).
     *
     * <p>The note rule ({@link DealStage#requiresJustification}) is deliberately NOT here: it is
     * not a question of whether the move is permitted, only of what must accompany it, and it
     * surfaces on the decision as {@code requiresReason} rather than as a refusal. The forward
     * readiness gate is not here either, because {@link #updateStage} runs it AFTER the note rule
     * and moving it earlier would change which of two 400s a caller sees; see
     * {@link #requireStageAdvanceReadiness}.
     */
    private void requireStageMoveAllowed(TicketSummaryDto s, String targetStage, UserPrincipal actor) {
        requireStageWriteAccess(s, targetStage, actor);
        // Keyed on the lifecycle, not on lost_reason: since V58 the reason SURVIVES a reopen, so a live reopened deal
        // still carries one. Checked before requireActive so a lost deal gets this specific message.
        if (DealLifecycle.CLOSED_LOST.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานถูกทำเครื่องหมายเสียงานแล้ว — เปิดงานอีกครั้งก่อนแก้ไขสถานะ");
        }
        requireActive(s);
        if (targetStage.equals(s.salesStage())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้อยู่ในขั้นตอน " + targetStage + " อยู่แล้ว");
        }
        // Once the order is confirmed (the deal is at or past ขั้น 10) a manual
        // move may not rewind below ORDER_RECEIVED. Keyed on the CURRENT stage only: no repository call here.
        if (DealStage.indexOf(s.salesStage()) >= DealStage.indexOf(DealStage.ORDER_RECEIVED)
                && DealStage.indexOf(targetStage) < DealStage.indexOf(DealStage.ORDER_RECEIVED)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ย้อนสถานะกลับก่อนขั้นรับคำสั่งซื้อไม่ได้ — ยืนยันคำสั่งซื้อไปแล้ว");
        }
        // Rung 6 of the precedence ladder: the deal's ENTRY-CHANNEL route. Checked
        // BEFORE the facts because an off-route target's actionable remedy is the channel, not the
        // fact. Identical outcome for every reachable input: only S4–S8 can be off-route
        // (DealRoute.ROUTE_VARIABLE) and S6/S7 carry no fact gate.
        //
        // ⚠️ Tests the TARGET only, NEVER s.salesStage(). A deal may legitimately be SITTING on an
        // off-route stage (it got there before someone corrected the channel); gating the current
        // stage would strand it with no legal move. Reads the channel off the already-loaded
        // summary: no repository call may be added to any gate (see stageDecisions' Javadoc — it
        // would turn one query into fifteen). UNSPECIFIED / DESIGNER_LED / unknown / null have an
        // EMPTY off-route set, so this is a no-op for them (DealRoute's class Javadoc).
        if (!DealRoute.isOnRoute(s.entryChannel(), targetStage)) {
            throw new ApiException(HttpStatus.CONFLICT,
                DealRoute.refusalMessage(s.entryChannel(), targetStage));
        }
        // Validate stage facts before notes and tracking fields so missing business prerequisites are reported first.
        requireStageFactsHold(s, targetStage);
    }

    /**
     * The "kill the weekly report" readiness gate, separate for the same reason as
     * {@link #requireStageMoveAllowed} — {@link #stageDecisions} calls it and catches.
     *
     * <p>{@code hasRecentActivity} is passed in rather than read here so the decision builder can
     * make the repository round-trip <strong>once</strong> for all fifteen stages instead of
     * fifteen times; it is the same {@code tickets.hasActivitySinceLastStageChange(ticketId)}
     * value either way. Deliberately independent of the target stage: the gate asks about the
     * deal's own bookkeeping, not about where it is going, so every forward target shares one
     * answer.
     */
    private void requireStageAdvanceReadiness(TicketSummaryDto s, boolean hasRecentActivity) {
        if (s.nextFollowUpAt() == null || !hasRecentActivity) {
            throw new ApiException(HttpStatus.BAD_REQUEST,
                "เลื่อนสถานะไม่ได้: ต้องระบุวันติดตามครั้งถัดไป และบันทึกกิจกรรมอย่างน้อย 1 รายการหลังเปลี่ยนสถานะล่าสุด");
        }
    }

    /** Per-stage verdicts for this caller on this deal — one entry for every stage in DealStage#ORDER, including
     * the deal's current one. This is the client's answer to "where may I move this deal, and what will it cost
     * me?", and it is produced by running the real gates. */
    private List<StageDecisionDto> stageDecisions(TicketSummaryDto s, UserPrincipal actor) {
        boolean hasRecentActivity = tickets.hasActivitySinceLastStageChange(s.id());
        List<StageDecisionDto> decisions = new ArrayList<>(DealStage.ORDER.size());
        for (String target : DealStage.ORDER) {
            String blockedReason = null;
            try {
                requireStageMoveAllowed(s, target, actor);
                if (DealStage.indexOf(target) > DealStage.indexOf(s.salesStage())) {
                    requireStageAdvanceReadiness(s, hasRecentActivity);
                }
            } catch (ApiException e) {
                blockedReason = e.getMessage();
            }
            decisions.add(new StageDecisionDto(target, DealStage.displayNoOf(target),
                blockedReason == null,
                DealStage.requiresJustification(s.salesStage(), target),
                blockedReason, DealRoute.isOnRoute(s.entryChannel(), target)));
        }
        return decisions;
    }

    /**
     * The four back-half stages a MANUAL {@link #updateStage} may not claim unless the deal's own
     * recorded fact already holds.
     *
     * <p><strong>Why a fact gate and not a transition table.</strong> Validating membership only
     * ({@link DealStage#isValid}) would let any stage reach any other — {@code
     * LEAD_APPROACH -> CLOSED_PAID} in one call would cost a note, a follow-up date and one
     * logged activity, with nothing about the deal's actual state consulted. A transition table
     * cannot fix that: the business's real routes branch heavily (the owner buys direct and S3/S4/S7/S8
     * never happen; a contractor arrives with a BOQ and the deal OPENS at S8; everything ships from
     * stock and PROCUREMENT is skipped), so a table faithful to them has to permit almost every
     * forward edge in the front half, including the long jumps. Gating on the fact behind the stage
     * does what the table cannot, and stays correct when the next route is discovered.
     *
     * <p><strong>Exactly four stages, and only these four.</strong> Each already auto-advances FROM
     * its fact, so the fact is recorded state, not a new concept:
     *
     * <ul>
     *   <li>{@link DealStage#ORDER_RECEIVED} — {@link #confirmCustomer} writes {@code
     *       CUSTOMER_CONFIRMED}, see {@link #customerOrderVerified};
     *   <li>{@link DealStage#DEPOSIT_RECEIVED} — {@code reconcilePaymentStatus} advances the
     *       payment track when money first lands, see {@link #depositReceived};
     *   <li>{@link DealStage#DELIVERED} — {@code recordDeliveryInternal} advances on
     *       {@code FULLY_DELIVERED}, i.e. {@link #deliveryGateComplete};
     *   <li>{@link DealStage#CLOSED_PAID} — {@code FULLY_PAID} <em>and</em> {@code FULLY_DELIVERED},
     *       see {@link #closedPaidFactsHold}.
     * </ul>
     *
     * <p><strong>Each gate is the same bar its automatic counterpart clears — never a lower one.</strong>
     * {@link #maybeAdvanceClosedPaid} requires payment AND delivery, so this does too; a manual path
     * able to claim a stage the automatic path would refuse would invert the whole point.
     *
     * <p>{@link DealStage#NEGOTIATION}, {@link DealStage#PROCUREMENT} and {@link
     * DealStage#DELIVERY_SCHEDULING} stay ungated on purpose: they are operational stages where the
     * manual fallback is genuinely useful and a wrong value misreports nothing financial. The four
     * above are the ones where a wrong stage misstates revenue or fulfilment.
     *
     * <p><strong>{@link #autoAdvanceStage} is NOT routed through here</strong>, and must never be:
     * it is the path that fires <em>because</em> the fact just became true, so gating it would be
     * circular and would break every automatic advance. Only the manual path is affected.
     *
     * <p><strong>Keyed on the TARGET only, in both directions.</strong> Landing on {@code DELIVERED}
     * with nothing delivered misstates fulfilment whether the deal arrived from below or is being
     * corrected from above, so this does not consult {@code from}. A deal that needs walking back
     * out of a wrong stage can still be moved to any of the eleven ungated ones.
     *
     * <p><strong>Accepted cost:</strong> the manual fallback for these four stages is gone. A deal
     * whose automation genuinely did not fire can no longer be nudged into them by hand — the
     * underlying fact has to be recorded first. That is the intended trade, and there is
     * deliberately no CEO break-glass override: it would be a new capability rather than a
     * repair.
     */
    private void requireStageFactsHold(TicketSummaryDto s, String targetStage) {
        String refusal = stageFactRefusal(s.paymentStatus(), s.fulfillmentStatus(), s.quotedRecipients(), targetStage);
        if (refusal != null) {
            throw new ApiException(HttpStatus.CONFLICT, refusal);
        }
    }

    /**
     * The stage-fact gate as a pure, non-throwing function of the three facts it reads (see
     * {@link #requireStageFactsHold}, which is now a thin throw around this): null when {@code targetStage}'s fact
     * holds, else the refusal message. Public so the one-time pipeline import (salesboard/pipelineimport) evaluates
     * the SAME gate — for a deal it is about to create, every fact is absent ({@code null, null, Set.of()}) — instead
     * of a second copy that could drift.
     */
    public static String stageFactRefusal(String paymentStatus, String fulfillmentStatus, Set<String> quotedRecipients,
                                          String targetStage) {
        if (DealStage.ORDER_RECEIVED.equals(targetStage) && !PaymentTrack.isValid(paymentStatus)) {
            return "เลื่อนไปขั้นตอน ORDER_RECEIVED ไม่ได้: ยังไม่ได้ยืนยันคำสั่งซื้อของลูกค้า";
        }
        if (DealStage.DEPOSIT_RECEIVED.equals(targetStage)
                && !(paymentStatus != null && DEPOSIT_RECEIVED_STATES.contains(paymentStatus))) {
            return "เลื่อนไปขั้นตอน DEPOSIT_RECEIVED ไม่ได้: ยังไม่ได้รับชำระมัดจำ";
        }
        boolean fullyDelivered = FulfilmentStatus.FULLY_DELIVERED.equals(fulfillmentStatus);
        if (DealStage.DELIVERED.equals(targetStage) && !fullyDelivered) {
            return "เลื่อนไปขั้นตอน DELIVERED ไม่ได้: ยังส่งมอบสินค้าไม่ครบ";
        }
        if (DealStage.CLOSED_PAID.equals(targetStage)
                && !(PaymentTrack.FULLY_PAID.equals(paymentStatus) && fullyDelivered)) {
            return "เลื่อนไปขั้นตอน CLOSED_PAID ไม่ได้: ต้องรับชำระเงินครบและส่งมอบสินค้าครบก่อน";
        }
        // The three quote stages. ขั้น 4/5/8 claim "this party has been
        // quoted", so their fact is a quotation on the deal addressed to that party. A 409 ("there
        // is nothing to be on this stage for"), never a 403 — which is why the stages stay in
        // SALES_TARGET_STAGES: once the document exists the rep may correct the stage by hand.
        //
        // Not circular: creating the quotation moves the deal via #autoAdvanceStage, which never
        // reaches this method (StageFactGateIntegrationTest#theQuoteStagesStillArriveAutomatically).
        String quotedRecipient = quotationRecipientForStage(targetStage);
        if (quotedRecipient != null && (quotedRecipients == null || !quotedRecipients.contains(quotedRecipient))) {
            return "เลื่อนไปขั้นตอน " + targetStage + " ไม่ได้: ยังไม่มีใบเสนอราคาถึง"
                + QuotationRecipient.thaiLabel(quotedRecipient)
                + " — ขั้นนี้อัปเดตอัตโนมัติเมื่อสร้างใบเสนอราคาถึงผู้รับรายนี้";
        }
        return null;
    }

    /**
     * The fact behind {@link DealStage#ORDER_RECEIVED} (S10): the customer's order is verified.
     *
     * <p>{@link #canConfirmCustomer} asks the opposite
     * question ("may this deal still BE confirmed?"), so this is derived from the write the
     * auto-advance itself keys off: {@link #confirmCustomer} is the one method that both advances
     * the deal to ORDER_RECEIVED and moves {@code payment_status} to {@code CUSTOMER_CONFIRMED}.
     *
     * <p>A non-null payment track is therefore the fact, not merely a correlate of it:
     * {@code payment_status} starts NULL (V6/V39/V44) and {@link PaymentTrack#canTransition}
     * admits exactly one edge out of null — to {@code CUSTOMER_CONFIRMED} — on either policy path,
     * a rule {@code reconcilePaymentStatus} re-states explicitly so a payment recorded before the
     * customer was confirmed cannot promote the column either. Deliberately expressed through
     * {@link PaymentTrack#isValid} rather than a bare {@code != null} so that only the five real
     * states count.
     */
    private static boolean customerOrderVerified(TicketSummaryDto s) {
        return PaymentTrack.isValid(s.paymentStatus());
    }

    /**
     * The fact behind {@link DealStage#CLOSED_PAID} (S20), and deliberately the SAME test {@link
     * #maybeAdvanceClosedPaid} makes: paid in full <em>and</em> the goods actually delivered to the
     * customer.
     *
     * <p>Both halves are required because both halves are what the stage claims. Testing
     * {@code FULLY_PAID} alone would let the manual path claim a stage the automatic path
     * refuses — a fully-paid deal with goods still undelivered. A manual move must clear the bar
     * the automatic move clears, never a lower one.
     *
     * <p>The delivery half is {@link #deliveryGateComplete}, reused rather than re-tested against
     * the status literal, so this and {@link #requireClosePrerequisites}'s close gate cannot drift
     * apart on what "delivered" means.
     */
    private boolean closedPaidFactsHold(TicketSummaryDto s) {
        return PaymentTrack.FULLY_PAID.equals(s.paymentStatus()) && deliveryGateComplete(s);
    }

    /** The payment-track states that mean the deposit (or, on a bypass policy, the first money against the deal)
     * has actually been received — the fact behind DealStage#DEPOSIT_RECEIVED (S11). */
    private static final Set<String> DEPOSIT_RECEIVED_STATES = Set.of(
        PaymentTrack.DEPOSIT_PAID, PaymentTrack.AWAITING_FINAL_PAYMENT, PaymentTrack.FULLY_PAID);

    /** See #DEPOSIT_RECEIVED_STATES. Null-checked before the lookup: Set.of(...) is an immutable set whose
     * contains(null) throws NPE rather than returning false — the same trap DealStage#requiresJustification
     * documents for List.of().indexOf. */
    private static boolean depositReceived(TicketSummaryDto s) {
        return s.paymentStatus() != null && DEPOSIT_RECEIVED_STATES.contains(s.paymentStatus());
    }

    // ── Deal tracking + activity (V83, "kill the weekly report") ─────────────────────────────

    /**
     * Records follow-ups even on inactive deals so their history remains explainable.
     *
     * <p>Slice 6.4: an optional {@code nextFollowUpAt} (the call dialog's ตามครั้งถัดไป) also writes ONLY
     * {@code sales.ticket.next_follow_up_at}, in this transaction. Setting the date is held to exactly what setting it
     * through {@link #updateTracking} takes — requireDealOwnership (already checked here for the activity) plus
     * requireActive — and the date must be today or later in Asia/Bangkok. Every check runs before any write, so a
     * refused request writes neither the date nor the activity. Never routed through updateTracking: that is a full
     * replace and would wipe the designer/owner/buyer names.
     *
     * <p>Slice 6d: ส่งตัวอย่าง ({@link DealActivityKind#SAMPLE_SENT}) takes this same path and rule; its note — what was
     * sent — must not be blank ({@link DealActivityKind#requiresNote}), checked with the kind, before anything is read.
     */
    @Transactional
    public DealActivityDto addActivity(long ticketId, DealActivityRequest request, UserPrincipal actor) {
        if (!DealActivityKind.isValid(request.kind())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับประเภทกิจกรรม '" + request.kind() + "'");
        }
        if (DealActivityKind.requiresNote(request.kind()) && blankToNull(request.note()) == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ระบุว่าส่งอะไรไป (เช่น ตัวอย่างกระเบื้อง 3 สี)");
        }
        // #1353: with a date, the deal's row lock first — before the deal is read and the ACTIVE check runs. Every kind
        // takes this path, SAMPLE_SENT (slice 6d) included; the body checks above read no row, so they may come first.
        if (request.nextFollowUpAt() != null) {
            tickets.lockTicketForUpdate(ticketId); // so requireActiveForFollowUp reads the locked row
        }
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        LocalDate nextFollowUpAt = request.nextFollowUpAt();
        if (nextFollowUpAt != null) {
            // updateTracking's requireActive, with a message that says it is the DATE that cannot be set (fix round 1,
            // M1): the same activity without a date is still accepted on a non-ACTIVE deal.
            requireActiveForFollowUp(s, "งานนี้ไม่ได้อยู่ระหว่างดำเนินการ จึงตั้งวันตามครั้งถัดไปไม่ได้ — บันทึกได้โดยไม่ใส่วัน");
            requireFollowUpNotPast(nextFollowUpAt, bangkokToday());
        }
        long id = tickets.insertDealActivity(ticketId, request.activityDate(), request.kind(),
            blankToNull(request.note()), actor.id());
        if (nextFollowUpAt != null) {
            tickets.updateNextFollowUpAt(ticketId, nextFollowUpAt);
        }
        return tickets.findActivitiesByTicket(ticketId).stream()
            .filter(a -> a.id() == id)
            .findFirst()
            .orElseThrow();
    }

    /**
     * The deal's sales-side write check, for callers outside this class (VisitService hangs a visit on a deal):
     * 404 when the deal does not exist, 403 unless the actor is its owner/keyer with the sales role, or is
     * sales_manager / ceo — the same {@link #requireDealOwnership} that guards {@link #addActivity}. Returns the
     * deal's summary so the caller can check its lifecycle.
     */
    public TicketSummaryDto requireDealWriteAccess(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        return s;
    }

    /**
     * Writes the SITE_VISIT activity for a visit that was ticked done, attributed to {@code visitOwnerId} — the
     * person who went. No actor check here: VisitService has already verified the caller may write the VISIT (its
     * owner, or sales_manager / ceo). With {@code onlyIfStillOwner}, nothing is written unless the visit's owner is
     * the deal's current owner ({@code created_by}) — NOT merely its keyer: a reassignment through
     * TicketRepository#moveOwnerToSalesRep leaves the ex-owner as keyer (review NEW-A). An ex-owner's tick must not
     * reset the quiet clock on, or add history to, the deal now held by someone else; the tick stays on the visit.
     * Returns whether it wrote.
     * Only VisitService calls this; the deal write check stays on visit creation.
     */
    @Transactional
    public boolean recordVisitActivity(long ticketId, java.time.LocalDate activityDate, String note, long visitOwnerId,
                                       boolean onlyIfStillOwner) {
        return recordVisitActivity(ticketId, activityDate, note, visitOwnerId, onlyIfStillOwner, null);
    }

    /**
     * As above; when it writes the activity and {@code nextFollowUpAt} is set, it also writes ONLY
     * {@code next_follow_up_at} (slice 6.4). The caller must have run {@link #requireVisitFollowUpWritable} first —
     * this never writes the date without writing the activity, so it can never land where the activity does not.
     *
     * <p>Fix round 1 (the reassignment race): with a date, the owner is RE-CHECKED under the deal's row lock
     * ({@link TicketRepository#lockTicketForUpdate}, the lock the deal-party and quotation writes take), in the
     * caller's transaction. A deal reassigned between the caller's check and this write is refused (403) rather than
     * returning "not written" — the date was asked for and cannot land — so the caller's transaction rolls back the
     * visit's tick with it. The activity and the date are then written together under that lock.
     */
    @Transactional
    public boolean recordVisitActivity(long ticketId, LocalDate activityDate, String note, long visitOwnerId,
                                       boolean onlyIfStillOwner, LocalDate nextFollowUpAt) {
        if (nextFollowUpAt != null) {
            tickets.lockTicketForUpdate(ticketId);
        }
        TicketSummaryDto s = requireTicket(ticketId).summary();
        if (onlyIfStillOwner && s.createdById() != visitOwnerId) {
            if (nextFollowUpAt != null) {
                throw visitFollowUpNotOnDeal();
            }
            return false;
        }
        tickets.insertDealActivity(ticketId, activityDate, DealActivityKind.SITE_VISIT, note, visitOwnerId);
        if (nextFollowUpAt != null) {
            tickets.updateNextFollowUpAt(ticketId, nextFollowUpAt);
        }
        return true;
    }

    /**
     * Slice 6.4: may a visit's ตามต่อ set this deal's next follow-up date? Only where three EXISTING rules all hold, so it
     * is never looser than any path that sets the date today:
     * <ol>
     *   <li>the visit's SITE_VISIT activity lands on the deal — {@link #recordVisitActivity}'s rule: the visit's owner
     *       is the deal's current owner ({@code created_by}), not merely its keyer. A visit whose tick stays on the
     *       visit (deal moved, a keyer's or a manager's own visit) cannot move the deal's date either; 403;</li>
     *   <li>the caller passes {@link #requireDealOwnership} — the gate {@link #updateTracking} and {@link #addActivity}
     *       use; 403;</li>
     *   <li>the deal is ACTIVE — updateTracking's requireActive; 409;</li>
     * </ol>
     * and the date is today or later on the Asia/Bangkok calendar ({@code bangkokToday} is the visit service's own
     * clock); 400. Takes the deal's row lock (must run inside the caller's transaction), so the owner/ACTIVE checks read
     * the deal as it is under the lock; still writes nothing.
     */
    public void requireVisitFollowUpWritable(long ticketId, long visitOwnerId, LocalDate nextFollowUpAt,
                                             LocalDate bangkokToday, UserPrincipal actor) {
        tickets.lockTicketForUpdate(ticketId);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        if (s.createdById() != visitOwnerId) {
            throw visitFollowUpNotOnDeal();
        }
        requireDealOwnership(s, actor);
        requireActiveForFollowUp(s, "งานนี้ไม่ได้อยู่ระหว่างดำเนินการ จึงตั้งวันตามต่อไม่ได้ — บันทึกเข้าพบได้โดยไม่ใส่วัน");
        requireFollowUpNotPast(nextFollowUpAt, bangkokToday);
    }

    /**
     * Fix round 1 (M3): a one-step visit log de-duplicated within a minute (VisitService#create) carries a date the
     * first log did not apply — write it, as a fresh log would have. The caller has already run
     * {@link #requireVisitFollowUpWritable}; the owner is re-checked under the deal's row lock exactly as in
     * {@link #recordVisitActivity}. No second activity: the first log's activity is the record.
     */
    @Transactional
    public void recordVisitFollowUp(long ticketId, long visitOwnerId, LocalDate nextFollowUpAt) {
        tickets.lockTicketForUpdate(ticketId);
        if (requireTicket(ticketId).summary().createdById() != visitOwnerId) {
            throw visitFollowUpNotOnDeal();
        }
        tickets.updateNextFollowUpAt(ticketId, nextFollowUpAt);
    }

    private static ApiException visitFollowUpNotOnDeal() {
        return new ApiException(HttpStatus.FORBIDDEN, "การเข้าพบนี้ไม่ได้บันทึกลงงาน จึงตั้งวันตามต่อของงานไม่ได้");
    }

    /** requireActive's rule (409 unless ACTIVE) with a message naming the follow-up date as what is refused. */
    private static void requireActiveForFollowUp(TicketSummaryDto s, String message) {
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, message);
        }
    }

    /** The one date rule for a follow-up set from a call or a visit: today or later in Asia/Bangkok. No upper bound —
     * the tracking path that already sets this date has none. */
    public static void requireFollowUpNotPast(LocalDate nextFollowUpAt, LocalDate bangkokToday) {
        if (nextFollowUpAt != null && nextFollowUpAt.isBefore(bangkokToday)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันตามครั้งถัดไปต้องเป็นวันนี้หรือหลังจากนี้");
        }
    }

    /**
     * The whole-deal read rule of {@link #get} without the read: import refused, then {@link #requireViewAccess}
     * (viewer role; account refused; a sales rep only their own/keyed deal). 404 when the deal does not exist. For
     * callers outside this class that serve something hanging off a deal to whoever may open it (slice 6.5's planned
     * visits) — one definition, so the two cannot drift.
     */
    public void requireDealReadAccess(long ticketId, UserPrincipal actor) {
        refuseImportWholeDealRead(actor);
        requireViewAccess(ticketId, actor);
    }

    /** The READ gate of a deal's expected payments (ExpectedPaymentService): the deal's sales side as before
     * ({@link #requireDealWriteAccess}, never widened), or an oversight reader, who reads and writes nothing. */
    public void requireExpectedPaymentsRead(long ticketId, UserPrincipal actor) {
        if (oversightReader(actor)) {
            requireViewAccess(ticketId, actor);
        } else {
            requireDealWriteAccess(ticketId, actor);
        }
    }

    /** True when {@code actor} reads this deal ONLY through the read-all grant (not as owner/keyer, sales_manager or ceo).
     * Such a reader does not see the sales side's private DRAFT delivery rounds (same rule as warehouse staff). */
    public boolean readsOnlyByGrant(TicketSummaryDto s, UserPrincipal actor) {
        return !"sales_manager".equals(actor.role()) && !"ceo".equals(actor.role())
            && OversightReader.holder(actor, employeeAuth::canReadAllSales) && !ownsDealOrHolder(s, actor);
    }

    public List<DealActivityDto> listActivities(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        if (oversightReader(actor)) {
            // Its own READ gate: requireDealOwnership also guards twelve writes and is never widened.
            requireViewAccess(ticketId, actor);
        } else {
            requireDealOwnership(s, actor);
        }
        return tickets.findActivitiesByTicket(ticketId);
    }

    /**
     * Sets the rep-facing tracking fields (win% override, counterparty names, next follow-up).
     *
     * <p>The next follow-up date is KEPT when absent (set when sent, cleared by clearNextFollowUpAt), so a stale form
     * no longer overwrites a date a call or visit set in the meantime.
     */
    @Transactional
    public TicketDto updateTracking(long ticketId, TrackingUpdateRequest request, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        requireActive(s);
        tickets.updateTracking(ticketId, request.winProbability(), blankToNull(request.designerName()),
            blankToNull(request.ownerName()), blankToNull(request.buyerName()));
        if (Boolean.TRUE.equals(request.clearNextFollowUpAt())) {
            tickets.updateNextFollowUpAt(ticketId, null);
        } else if (request.nextFollowUpAt() != null) {
            tickets.updateNextFollowUpAt(ticketId, request.nextFollowUpAt());
        }
        if (request.expectedQuarter() != null) { // null = keep (see TrackingUpdateRequest); "" = clear
            tickets.updateExpectedQuarter(ticketId, blankToNull(request.expectedQuarter()));
        }
        // V220 มูลค่าโดยประมาณ: kept when absent, like expectedQuarter; clearEstimatedValue clears it. Same gate as every
        // other tracking field (requireDealOwnership + requireActive above, unchanged).
        if (Boolean.TRUE.equals(request.clearEstimatedValue())) {
            tickets.updateEstimatedValue(ticketId, null);
        } else if (request.estimatedValue() != null) {
            if (request.estimatedValue().signum() <= 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "มูลค่าโดยประมาณต้องมากกว่า 0");
            }
            tickets.updateEstimatedValue(ticketId, request.estimatedValue());
        }
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.POLICY_CHANGED, s.salesStage(), s.salesStage(), "tracking fields updated");
        return requireTicket(ticketId);
    }

    /**
     * Re-points the deal at another customer/project/contact (a typo fix before anything has been
     * sent for approval). Refused once any quotation of the deal has left DRAFT, or while the deal
     * has a live pricing request (its recipient contact would go stale).
     *
     * <p>Serialised on the deal's advisory lock (the one create/submit/approve/cancel take), so the
     * "nothing has been sent" check below cannot be overtaken by a submit between the check and the
     * writes.
     *
     * <p>Every DRAFT quotation of the deal has its printed header (customer block, project,
     * ผู้สั่งซื้อ) re-snapshotted to the new customer in this same transaction, so no reader sees a
     * draft that disagrees with its deal. CANCELLED rows are left as they were cancelled.
     */
    @Transactional
    public TicketDto changeCustomer(long ticketId, ChangeCustomerRequest request, UserPrincipal actor) {
        requireDealOwnership(requireTicket(ticketId).summary(), actor);
        dealQuotations.lockTicket(ticketId);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        if (tickets.hasNonDraftQuotation(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "เปลี่ยนลูกค้าไม่ได้ เนื่องจากมีใบเสนอราคาที่ส่งขออนุมัติแล้ว");
        }
        if (pricingRequests.hasOpenForTicket(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT, "เปลี่ยนลูกค้าไม่ได้ เนื่องจากงานนี้มีคำขอราคาอยู่");
        }
        CustomerDto customer = customers.findById(request.customerId())
            .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบลูกค้าที่เลือก"));
        ProjectDto project = projects.findById(request.projectId())
            .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบโครงการที่เลือก"));
        if (project.customerId() != customer.id()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "โครงการนี้ไม่ได้อยู่ภายใต้ลูกค้าที่เลือก");
        }
        if (request.contactId() != null) {
            ContactDto contact = contacts.findById(request.contactId())
                .orElseThrow(() -> new ApiException(HttpStatus.BAD_REQUEST, "ไม่พบผู้ติดต่อที่เลือก"));
            if (contact.customerId() != customer.id()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ผู้ติดต่อนี้ไม่ได้อยู่ภายใต้ลูกค้าที่เลือก");
            }
        }
        tickets.updateCustomer(ticketId, customer.id(), request.projectId(), request.contactId(), customer.name());
        dealQuotations.resnapshotDraftsForDealCustomerChange(ticketId,
            new CustomerSnapshot(customer.name(), customer.address(), customer.taxId(), customer.phone()),
            project.name(), request.contactId());
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.EDITED, s.salesStage(), s.salesStage(), "เปลี่ยนลูกค้าเป็น " + customer.name());
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto markLost(long ticketId, String reason, String note, UserPrincipal actor) {
        if (!DealLostReason.isValid(reason)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับเหตุผลการเสียงาน '" + reason + "'");
        }
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        requireActive(s);
        // Lifecycle, not lost_reason — a reopened deal is ACTIVE and still carries the reason it was lost for last
        // time; it must be losable again.
        if (DealLifecycle.CLOSED_LOST.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ถูกทำเครื่องหมายเสียงานไปแล้ว");
        }
        tickets.markDealLost(ticketId, reason);
        // Stage untouched by design: reopening resumes exactly where the deal was.
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.MARKED_LOST, s.salesStage(), s.salesStage(),
            "เสียงาน (" + reason + ")" + noteSuffix(note));
        notifyDealLifecycle(s, actor, TicketEventKind.DEAL_LOST,
            actor.name() + " บันทึกว่าเสียงาน (" + DealLostReason.label(reason) + ")" + noteSuffix(note),
            IMPORT_STOP, ACCOUNT_REFUND);
        // Terminal deal state: a lost deal can never receive Import's pricing, so any pricing request still open on it
        // (DRAFT/SUBMITTED/IMPORT_REVIEWING/ MORE_INFO_REQUIRED) is cancelled here too rather than stranded in a queue
        // forever. placeOnHold/markDormant deliberately do NOT do this — see those methods.
        CancelOpenForTicketResult cancelResult = pricingRequests.cancelOpenForTicket(ticketId, reason, DeadDealCause.LOST, actor);
        if (cancelResult.hasAbandoned()) {
            // cancelOpenForTicket already logged the per-row detail; this ties the abandonment back to the deal action
            // that triggered it, for whoever is grepping logs after the fact. The deal's own lost-marking above still
            // committed — an abandoned pricing request must never roll that back.
            log.warn("markLost: ticket {} left {} pricing request(s) still open after the cascade: {}",
                ticketId, cancelResult.abandonedCount(), cancelResult.abandonedIds());
        }
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto reopenDeal(long ticketId, String note, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        if (!DealLifecycle.CLOSED_LOST.equals(s.lifecycle()) || s.lostReason() == null) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ยังไม่ได้ถูกทำเครื่องหมายเสียงาน");
        }
        tickets.clearDealLost(ticketId);
        tickets.lockTicketForUpdate(ticketId);
        importReconciler.accept(ticketId, actor);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.REOPENED, s.salesStage(), s.salesStage(), blankToNull(note));
        notifyDealLifecycle(s, actor, TicketEventKind.DEAL_REOPENED,
            actor.name() + " เปิดงานที่บันทึกว่าเสียงานกลับมาอีกครั้ง" + noteSuffix(note), DealNoticeText.FYI, DealNoticeText.FYI);
        return requireTicket(ticketId);
    }

    /**
     * Customer quotation issuance: the EXACT stage-advance
     * {@link #generateQuotation} already performs for a recipient-scoped quotation, exposed as a
     * public entry point so {@code th.co.glr.hr.customerquotation.CustomerQuotationService} can
     * reuse it at issue time instead of inventing a second stage-transition path. Delegates to
     * the same private {@link #autoAdvanceStage}, so both flows share one implementation and can
     * never drift apart on which recipient maps to which stage.
     */
    @Transactional
    public void advanceStageForCustomerQuotationIssue(long ticketId, String recipientType, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        String stage = stageForQuotationRecipient(recipientType);
        if (stage != null) {
            autoAdvanceStage(s, stage, actor);
        }
    }

    /**
     * Where a quotation with no named recipient (UNSPECIFIED — legacy rows and their revisions/reorders) puts a deal.
     * Round-2 N1, following the owner-approved V204 reading that a direct quotation is addressed to a buyer: it
     * advances like a BUYER quotation — QUOTE_BUYER when that is on the deal's route, else the nearest on-route stage
     * before it (DealStage.ORDER walked backwards). QUOTE_BUYER is on every route today, so the fallback is
     * defensive. Never null: LEAD_APPROACH is on every route. V210's backfill restates this in SQL; its integration
     * test pins the two together for every channel.
     */
    public static String stageForUnspecifiedRecipient(String entryChannel) {
        return nearestOnRouteAtOrBefore(stageForQuotationRecipient(QuotationRecipient.BUYER),
            stage -> DealRoute.isOnRoute(entryChannel, stage));
    }

    /** The latest stage at or before {@code stage} in {@link DealStage#ORDER} that {@code onRoute} accepts. */
    static String nearestOnRouteAtOrBefore(String stage, java.util.function.Predicate<String> onRoute) {
        for (int i = DealStage.indexOf(stage); i >= 0; i--) {
            String candidate = DealStage.ORDER.get(i);
            if (onRoute.test(candidate)) {
                return candidate;
            }
        }
        return null;
    }

    /**
     * A quotation that reached the customer (DEAL_DIRECT approval, PRICING_REQUEST-origin issue) fills its deal
     * (spec 2026-11-15 §7.2, corrected by review H1/H2). The stage advances forward-only onto the recipient's stage,
     * or for an UNSPECIFIED recipient onto {@link #stageForUnspecifiedRecipient} (like a BUYER one, though it fills no buyer_name). A party name is
     * written only from a source that names that party ({@link TicketRepository#partyNameFromQuotation}) and only into
     * a blank column — designer_name from the D.Co. for any recipient (round-2 N3):
     * a name the rep typed is never overwritten, and the bill-to customer is never taken for the designer. A
     * non-ACTIVE deal is left untouched.
     */
    public void applyApprovedQuotation(long ticketId, long quotationId, String recipientType, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            return;
        }
        if (QuotationRecipient.isAddressable(recipientType)) {
            advanceStageForCustomerQuotationIssue(ticketId, recipientType, actor);
        } else {
            String target = stageForUnspecifiedRecipient(s.entryChannel());
            if (target != null) {
                autoAdvanceStage(s, target, actor);
            }
        }
        // Round-2 N3: the quotation's D.Co. (unit_code) names the project's designer whoever the document is addressed
        // to, so designer_name fills from the directory for ANY recipient. buyer_name only for a document ADDRESSED to
        // a buyer: an UNSPECIFIED one advances like a buyer's (above) but names nobody, because the BUYER party V204
        // gave it is the deal's bill-to customer, and the bill-to is never a name source (final review).
        // owner_name has no real source and is never filled.
        tickets.partyNameFromQuotation(quotationId, QuotationRecipient.DESIGNER)
            .ifPresent(name -> tickets.fillPartyNameIfBlank(ticketId, QuotationRecipient.DESIGNER, name));
        if (QuotationRecipient.BUYER.equals(recipientType)) {
            tickets.partyNameFromQuotation(quotationId, QuotationRecipient.BUYER)
                .ifPresent(name -> tickets.fillPartyNameIfBlank(ticketId, QuotationRecipient.BUYER, name));
        }
    }

    /**
     * The one recipient → {@link DealStage} mapping, shared by {@link #generateQuotation} and
     * {@link #advanceStageForCustomerQuotationIssue}, so the two cannot drift apart (duplicated
     * literals would).
     *
     * <p>Recipients map as {@code DESIGNER -> S4},
     * {@code OWNER -> S5}, {@code BUYER -> S8}. Returns {@code null} for {@code UNSPECIFIED} and
     * for anything unrecognised — "advance nothing".
     */
    private static String stageForQuotationRecipient(String recipientType) {
        if (QuotationRecipient.DESIGNER.equals(recipientType)) {
            return DealStage.QUOTE_DESIGN_SIDE;
        }
        if (QuotationRecipient.OWNER.equals(recipientType)) {
            return DealStage.QUOTE_OWNER;
        }
        if (QuotationRecipient.BUYER.equals(recipientType)) {
            return DealStage.QUOTE_BUYER;
        }
        return null;
    }

    /**
     * A direct quotation may not be addressed to a party OFF the deal's route (owner ruling 2026-11-07): 409 with
     * {@link DealRoute#refusalMessage}, the same sentence a manual move into that stage gets. A channel with no
     * route (UNSPECIFIED / unknown / null) and a recipient with no stage refuse nothing. Callers gate only
     * brand-new documents and a CHANGED recipient on a DRAFT; revisions, reorders and the pricing-request path
     * keep what they have.
     */
    public static void requireQuotationRecipientOnRoute(String entryChannel, String recipientType) {
        String stage = stageForQuotationRecipient(recipientType);
        if (stage != null && !DealRoute.isOnRoute(entryChannel, stage)) {
            throw new ApiException(HttpStatus.CONFLICT, DealRoute.refusalMessage(entryChannel, stage));
        }
    }

    /**
     * The inverse of {@link #stageForQuotationRecipient}: the recipient a quote stage claims has
     * been quoted, or {@code null} for every stage that claims nothing of the kind.
     *
     * <p>Derived from that method rather than written out a second time, because a hand-copied
     * inverse is exactly the pair that drifts. One literal, one direction, inverted here.
     */
    static String quotationRecipientForStage(String stage) {
        for (String recipient : QuotationRecipient.ADDRESSABLE) {
            if (stage.equals(stageForQuotationRecipient(recipient))) {
                return recipient;
            }
        }
        return null;
    }

    /**
     * A deal whose every line is covered from stock (non-empty, covered >= qty) has no import journey:
     * fulfilment becomes FROM_STOCK and the stage goes straight to DELIVERY_SCHEDULING (S18), not
     * PROCUREMENT. Shared by reserveStock, the deposit confirmation and the 0%-deposit order
     * confirmation. {@code coveredByItemId} is the per-line stock cover to judge.
     *
     * @return true when the deal is all-stock and not already on the import axis
     */
    private boolean routeAllStockDealToDelivery(TicketSummaryDto s, List<TicketItemDto> items,
                                                Map<Long, BigDecimal> coveredByItemId, UserPrincipal actor) {
        boolean allCovered = !items.isEmpty()
            && items.stream()
                .allMatch(item -> nullToZero(coveredByItemId.get(item.id())).compareTo(nullToZero(item.qty())) >= 0);
        boolean leavesTheImportAxis = allCovered
            && (s.fulfillmentStatus() == null || FulfilmentStatus.FROM_STOCK.equals(s.fulfillmentStatus()));
        if (leavesTheImportAxis) {
            tickets.updateFulfillmentStatus(s.id(), FulfilmentStatus.FROM_STOCK);
            autoAdvanceStage(s, DealStage.DELIVERY_SCHEDULING, actor);
        }
        return leavesTheImportAxis;
    }

    /** {@link #routeAllStockDealToDelivery(TicketSummaryDto, List, Map, UserPrincipal)} on a fresh read of the deal. */
    private void routeAllStockDealToDelivery(long ticketId, UserPrincipal actor) {
        TicketDto ticket = requireTicket(ticketId);
        Map<Long, BigDecimal> covered = new LinkedHashMap<>();
        ticket.items().forEach(item -> covered.put(item.id(), nullToZero(item.qtyFromStock())));
        routeAllStockDealToDelivery(ticket.summary(), ticket.items(), covered, actor);
    }

    /**
     * Same-transaction stage advance from the deal's own operational transitions — and
     * from a quotation being addressed to a recipient. No-throw by construction:
     * a no-op when the deal is not ACTIVE, when the target is not strictly forward (monotonic, so
     * re-running a transition can never regress) or when the target is off the deal's route.
     *
     * <p>Deliberately does NOT route through {@link #requireStageMoveAllowed}, and that is what
     * makes {@link #requireStageFactsHold}'s gates safe rather than circular: each one fires
     * <em>because</em> the fact just became true, so re-checking the fact here would refuse the
     * very transition that recorded it.
     */
    private void autoAdvanceStage(TicketSummaryDto s, String targetStage, UserPrincipal actor) {
        // ACTIVE is the whole test. The old `lostReason != null` clause would now silently disable auto-advance on
        // every reopened deal, since V58 keeps the reason after a reopen.
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle())) {
            return;
        }
        if (DealStage.indexOf(targetStage) <= DealStage.indexOf(s.salesStage())) {
            return;
        }
        // An off-route target is a silent no-op, exactly like a non-forward one above — never a
        // throw, which would fail an unrelated caller. A direct quotation to an off-route party is refused up front
        // (requireQuotationRecipientOnRoute); what reaches here is the pricing-request path and a deal whose
        // channel was corrected after the quotation was addressed. Reachable ONLY for
        // party-axis stages: DealRoute.ROUTE_VARIABLE (S4–S8) is the only set an off-route table
        // may contain, so an OPERATIONAL advance (ORDER_RECEIVED, DEPOSIT_RECEIVED, PROCUREMENT,
        // DELIVERY_SCHEDULING, DELIVERED, CLOSED_PAID) can never vanish here with its fact already
        // written. DealRouteTest pins that invariant; do not weaken it without revisiting this.
        if (!DealRoute.isOnRoute(s.entryChannel(), targetStage)) {
            return;
        }
        tickets.updateSalesStage(s.id(), targetStage);
        tickets.addEvent(s.id(), actor.id(), actor.name(),
            TicketEventKind.STAGE_CHANGED, s.salesStage(), targetStage, TicketRepository.AUTO_STAGE_NOTE);
    }

    @Transactional
    public TicketDto placeOnHold(long ticketId, String note, UserPrincipal actor) {
        return placeOnHold(ticketId, note, null, actor);
    }

    /** {@link #placeOnHold} with the optional วันที่จะกลับมาดู (V220). The authorization checks are the method's
     * existing two, unchanged and in the same order; the date is validated only after them, so a caller who may not
     * pause the deal is told 403, never a date error. */
    @Transactional
    public TicketDto placeOnHold(long ticketId, String note, LocalDate pauseReturnOn, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        // Fix round 1, ruling 5: hold on a deal ALREADY on hold changes only its return date (and logs the note) —
        // no lifecycle change, no notification, no second ON_HOLD event. Same permission check, above, first.
        if (DealLifecycle.ON_HOLD.equals(s.lifecycle())) {
            return changePauseReturnOn(s, note, pauseReturnOn, actor);
        }
        requireActive(s);
        requireReturnDateNotPast(pauseReturnOn);
        tickets.updateLifecycle(ticketId, DealLifecycle.ON_HOLD);
        tickets.updatePauseReturnOn(ticketId, pauseReturnOn);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.ON_HOLD, s.salesStage(), s.salesStage(), blankToNull(note));
        notifyDealLifecycle(s, actor, TicketEventKind.DEAL_ON_HOLD,
            actor.name() + " พักงานไว้ชั่วคราว" + noteSuffix(note), IMPORT_PAUSE, ACCOUNT_WAIT);
        // Deliberately does NOT call pricingRequests.cancelOpenForTicket, unlike markLost/cancel. Do not "fix" this
        // into symmetry with the terminal-state methods.
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto markDormant(long ticketId, String note, UserPrincipal actor) {
        return markDormant(ticketId, note, null, actor);
    }

    /** {@link #markDormant} with the optional วันที่จะกลับมาดู (V220); the existing checks run first, unchanged. On an
     * ON_HOLD deal this is also the "re-pause with a new date" the owner ruling names: the new date (or none)
     * replaces the old one. */
    @Transactional
    public TicketDto markDormant(long ticketId, String note, LocalDate pauseReturnOn, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        // Fix round 1, ruling 5: dormant on a deal ALREADY dormant changes only its return date (see placeOnHold).
        if (DealLifecycle.DORMANT.equals(s.lifecycle())) {
            return changePauseReturnOn(s, note, pauseReturnOn, actor);
        }
        if (!DealLifecycle.ACTIVE.equals(s.lifecycle()) && !DealLifecycle.ON_HOLD.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, "พัก dormant ได้เฉพาะงานที่ active หรือ on hold");
        }
        requireReturnDateNotPast(pauseReturnOn);
        tickets.updateLifecycle(ticketId, DealLifecycle.DORMANT);
        tickets.updatePauseReturnOn(ticketId, pauseReturnOn);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.DORMANT, s.salesStage(), s.salesStage(), blankToNull(note));
        notifyDealLifecycle(s, actor, TicketEventKind.DEAL_DORMANT,
            actor.name() + " พักงานไว้ระยะยาว (dormant)" + noteSuffix(note), IMPORT_PAUSE, ACCOUNT_WAIT);
        // Same deliberate asymmetry as placeOnHold: DORMANT is temporary (resume() returns it to ACTIVE), so no
        // pricingRequests.cancelOpenForTicket call here either. Do not "fix" this into symmetry with markLost/cancel.
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto resume(long ticketId, String note, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        if (!DealLifecycle.ON_HOLD.equals(s.lifecycle()) && !DealLifecycle.DORMANT.equals(s.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT, "ดำเนินการต่อได้เฉพาะงานที่พักไว้");
        }
        tickets.updateLifecycle(ticketId, DealLifecycle.ACTIVE);
        // V220: a resumed deal has no return date to come back on.
        tickets.updatePauseReturnOn(ticketId, null);
        tickets.lockTicketForUpdate(ticketId);
        importReconciler.accept(ticketId, actor);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.RESUMED, s.salesStage(), s.salesStage(), blankToNull(note));
        notifyDealLifecycle(s, actor, TicketEventKind.DEAL_RESUMED,
            actor.name() + " ให้งานกลับมาดำเนินการต่อ" + noteSuffix(note), DealNoticeText.FYI, DealNoticeText.FYI);
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto setTenderRequirement(long ticketId, String value, UserPrincipal actor) {
        if (!TenderRequirement.isValid(value)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับเงื่อนไขการประมูล '" + value + "'");
        }
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        requireActive(s);
        tickets.updateTenderRequirement(ticketId, value);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.POLICY_CHANGED, s.salesStage(), s.salesStage(),
            "tender_requirement → " + value);
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto setEntryChannel(long ticketId, String value, String note, UserPrincipal actor) {
        // UNSPECIFIED is valid as STORED but never as INPUT: once a channel has been stated it must not be possible to
        // un-state it. Same guard shape as generateQuotation's QuotationRecipient.UNSPECIFIED check above — see
        // EntryChannel's Javadoc and V144.
        if (!EntryChannel.isValid(value) || EntryChannel.UNSPECIFIED.equals(value)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับช่องทางรับงาน '" + value + "'");
        }
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireDealOwnership(s, actor);
        requireActive(s);
        // "Changing a STATED channel needs a reason." Both DESIGNER_LED and UNSPECIFIED count as unstated here and
        // neither requires a note: UNSPECIFIED is the V144 default, and DESIGNER_LED is the pre-V144 default that was
        // never backfilled, so an untouched deal reads one or the other purely by age.
        boolean changingExistingNonDefault =
            entryChannelIsStated(s) && !s.entryChannel().equals(value);
        if (changingExistingNonDefault && (note == null || note.isBlank())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "การเปลี่ยน entry channel ต้องระบุเหตุผล");
        }
        tickets.updateEntryChannel(ticketId, value);
        // Do not inline this back into setEntryChannel: addPolicyActions reads the SAME predicate to tell the client
        // whether SET_ENTRY_CHANNEL needs a note, so the advertisement and the 400 cannot disagree. See
        // entryChannelIsStated.
        String message = "entry_channel → " + value
            + (note != null && !note.isBlank() ? " — " + note.trim() : "");
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.POLICY_CHANGED, s.salesStage(), s.salesStage(), message);
        return requireTicket(ticketId);
    }

    @Transactional
    public TicketDto waiveDeposit(long ticketId, String policy, String reason, UserPrincipal actor) {
        if (!DepositPolicy.NON_REQUIRED.contains(policy)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับนโยบายยกเว้นมัดจำ '" + policy + "'");
        }
        if (reason == null || reason.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุเหตุผลนโยบายมัดจำ");
        }
        // CEO only since spec 0034: setting the policy by hand takes the deal out of the import request rule, so it
        // cannot stay with the rep. A rep asks through the waiver request instead.
        requireRole(actor, CEO_ONLY);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        // Rule 4: once a deposit invoice has actually been issued, waiving the deposit policy after the fact is no
        // longer a policy change a rep/account can make retroactively — the customer already has a real document in
        // hand quoting a deposit; undoing that is a credit note, not a policy flip.
        if (s.paymentStatus() != null && !PaymentTrack.CUSTOMER_CONFIRMED.equals(s.paymentStatus())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ยกเลิกนโยบายมัดจำไม่ได้: มีการออกใบแจ้งรับมัดจำแล้ว — การแก้ไขต้องออกเป็นใบลดหนี้ ไม่ใช่การเปลี่ยนนโยบาย");
        }
        tickets.updateDepositPolicy(ticketId, policy, reason.trim(), actor.id());
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.POLICY_CHANGED, s.salesStage(), s.salesStage(),
            "deposit_policy → " + policy + " — " + reason.trim());
        // Nothing left to wait for: an all-stock deal at CUSTOMER_CONFIRMED goes straight to delivery.
        if (PaymentTrack.CUSTOMER_CONFIRMED.equals(s.paymentStatus())) {
            routeAllStockDealToDelivery(ticketId, actor);
        }
        return requireTicket(ticketId);
    }

    // ── Import request waits for the deposit, unless the CEO approves (#143): docs/specs/0034 ──

    private static final Set<String> CEO_ONLY = Set.of("ceo");
    private static final Set<String> DEPOSIT_IN =
        Set.of(PaymentTrack.DEPOSIT_PAID, PaymentTrack.AWAITING_FINAL_PAYMENT, PaymentTrack.FULLY_PAID);
    private static final String IR_NEEDS_DEPOSIT =
        "ออกใบขอซื้อ (IR) ได้เมื่อบัญชียืนยันรับมัดจำแล้ว หรือ CEO อนุมัติให้สั่งก่อนรับมัดจำ";

    /** The deal asks for a deposit and accounting has confirmed none. An issued deposit notice is not money. */
    private static boolean awaitsDepositForImport(TicketSummaryDto s) {
        // Set.of refuses a null lookup: an order that is not confirmed has no payment status.
        return DepositPolicy.REQUIRED.equals(s.depositPolicy())
            && (s.paymentStatus() == null || !DEPOSIT_IN.contains(s.paymentStatus()));
    }

    /** The one rule both import request write paths and the deal page read. No role skips it, the CEO included. */
    public boolean importRequestBlocked(TicketSummaryDto s) {
        return awaitsDepositForImport(s) && !tickets.hasApprovedIrBeforeDeposit(s.id());
    }

    public void requireDepositInForImportRequest(TicketSummaryDto s) {
        if (importRequestBlocked(s)) {
            throw new ApiException(HttpStatus.CONFLICT, IR_NEEDS_DEPOSIT);
        }
    }

    /**
     * What the deal page shows and what can be asked or approved: the deal is active, the rule blocks it, and an
     * import request made now would really wait for a deposit. Narrower than the rule on purpose, so a new lead or a
     * closed deal shows no card and rings no CEO; the rule itself ({@link #importRequestBlocked}) stays strict.
     */
    private boolean importRequestHeld(TicketSummaryDto s) {
        return DealLifecycle.ACTIVE.equals(s.lifecycle()) && importRequestBlocked(s)
            && (s.paymentStatus() != null || tickets.unconfirmedDealWouldOweDeposit(s.id()));
    }

    /** Whether the import request is blocked right now, and the latest request to order before the deposit. */
    public record IrBeforeDepositView(boolean blocked, IrBeforeDepositDto request) {}

    public IrBeforeDepositView getIrBeforeDeposit(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = requireViewAccess(ticketId, actor).summary();
        return new IrBeforeDepositView(importRequestHeld(s), tickets.latestIrBeforeDeposit(ticketId).orElse(null));
    }

    /** Whoever may create the import request (owner rep, grant holder, CEO), or a sales manager. */
    private boolean canAskIrBeforeDeposit(TicketSummaryDto s, UserPrincipal actor) {
        return canSetDepositPolicy(s, actor) || "ceo".equals(actor.role());
    }

    private Optional<IrBeforeDepositDto> pendingIrBeforeDeposit(long ticketId) {
        return tickets.latestIrBeforeDeposit(ticketId).filter(r -> "PENDING".equals(r.status()));
    }

    @Transactional
    public TicketDto requestIrBeforeDeposit(long ticketId, String reason, UserPrincipal actor) {
        requireViewAccess(ticketId, actor);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        if (!canAskIrBeforeDeposit(s, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        requireActive(s);
        String why = requireReason(reason);
        if (!importRequestHeld(s)) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้สร้างใบขอซื้อ (IR) ได้อยู่แล้ว ไม่ต้องขออนุมัติ");
        }
        if (pendingIrBeforeDeposit(ticketId).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "มีคำขอที่รออนุมัติอยู่แล้ว");
        }
        tickets.insertIrBeforeDeposit(ticketId, why, actor.id());
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED,
            s.salesStage(), s.salesStage(), "ขอสั่งของก่อนรับมัดจำ (รอ CEO อนุมัติ) — " + why);
        // Bell only, no mail (spec 0034, Q4).
        notifications.notifyByRoleBellOnly("ceo", "IR_BEFORE_DEPOSIT_REQUESTED",
            actor.name() + " ขอสั่งของก่อนรับมัดจำ รออนุมัติ\n"
                + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\nเหตุผล: " + why,
            "/tickets/" + ticketId);
        return requireTicket(ticketId);
    }

    /**
     * CEO only. {@code requestId} names the request the CEO read; null is the CEO approving a blocked deal that nobody
     * asked about, with {@code note} as the reason. The deposit policy, notice and payment status are not touched.
     */
    @Transactional
    public TicketDto decideIrBeforeDeposit(long ticketId, Long requestId, boolean approve, String note, UserPrincipal actor) {
        requireRole(actor, CEO_ONLY);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        requireActive(s);
        Optional<IrBeforeDepositDto> pending = pendingIrBeforeDeposit(ticketId);
        if (approve && !importRequestHeld(s)) {
            throw new ApiException(HttpStatus.CONFLICT, "อนุมัติไม่ได้: งานนี้สร้างใบขอซื้อ (IR) ได้อยู่แล้ว");
        }
        if (requestId == null) {
            if (!approve) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุคำขอที่จะไม่อนุมัติ");
            }
            if (pending.isPresent()) {
                throw new ApiException(HttpStatus.CONFLICT, "มีคำขอที่รออนุมัติอยู่ กรุณาตัดสินคำขอนั้น");
            }
            String why = requireReason(note);
            tickets.insertApprovedIrBeforeDeposit(ticketId, why, actor.id());
            tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED,
                s.salesStage(), s.salesStage(), "อนุมัติให้สั่งก่อนรับมัดจำ — " + why);
            if (s.createdById() != actor.id()) {
                notifications.notifyEmployeeBellOnly(s.createdById(), "IR_BEFORE_DEPOSIT_APPROVED",
                    "อนุมัติให้สั่งก่อนรับมัดจำ\n" + DealNoticeText.dealLabel(s.code(), s.customerName()) + noteSuffix(why),
                    "/tickets/" + ticketId);
            }
            return requireTicket(ticketId);
        }
        IrBeforeDepositDto request = pending
            .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "ไม่มีคำขอที่รออนุมัติ"));
        // The CEO decides the request they read, not one asked since.
        if (request.id() != requestId) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอเปลี่ยนไปแล้ว กรุณาตรวจสอบคำขอล่าสุดก่อนตัดสิน");
        }
        if (!approve) {
            requireReason(note);
        }
        if (tickets.decideIrBeforeDeposit(request.id(), approve ? "APPROVED" : "REJECTED", actor.id(), blankToNull(note)) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอเปลี่ยนไปแล้ว กรุณาตรวจสอบคำขอล่าสุดก่อนตัดสิน");
        }
        String outcome = approve ? "อนุมัติให้สั่งก่อนรับมัดจำ" : "ไม่อนุมัติให้สั่งก่อนรับมัดจำ";
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED,
            s.salesStage(), s.salesStage(), outcome + noteSuffix(note));
        String message = outcome + "\n" + DealNoticeText.dealLabel(s.code(), s.customerName()) + noteSuffix(note);
        String type = approve ? "IR_BEFORE_DEPOSIT_APPROVED" : "IR_BEFORE_DEPOSIT_REJECTED";
        notifications.notifyEmployeeBellOnly(request.requestedBy(), type, message, "/tickets/" + ticketId);
        if (s.createdById() != request.requestedBy() && s.createdById() != actor.id()) {
            notifications.notifyEmployeeBellOnly(s.createdById(), type, message, "/tickets/" + ticketId);
        }
        return requireTicket(ticketId);
    }

    /** The requester takes back a request that is still waiting. */
    @Transactional
    public TicketDto cancelIrBeforeDeposit(long ticketId, long requestId, UserPrincipal actor) {
        requireViewAccess(ticketId, actor);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        IrBeforeDepositDto request = pendingIrBeforeDeposit(ticketId).filter(r -> r.id() == requestId)
            .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "ไม่มีคำขอที่รออนุมัติ"));
        if (request.requestedBy() != actor.id()) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ยกเลิกได้เฉพาะผู้ที่ส่งคำขอ");
        }
        if (tickets.decideIrBeforeDeposit(request.id(), "CANCELLED", actor.id(), null) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "ไม่มีคำขอที่รออนุมัติ");
        }
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED,
            s.salesStage(), s.salesStage(), "ยกเลิกคำขอสั่งของก่อนรับมัดจำ");
        return requireTicket(ticketId);
    }

    // ── No deposit by approval (#105) and goods that need no order (#107): docs/specs/0008 ──

    /** Stage corrections (spec 0009). */
    private static final Set<String> WAIVER_APPROVERS = Set.of("sales_manager", "ceo");
    /** CEO only since spec 0034: a waived deal is not held by the import request rule, so a waiver must not be a way
     * around the CEO. */
    private static final Set<String> DEPOSIT_WAIVER_APPROVERS = CEO_ONLY;

    public DepositWaiverDto getDepositWaiver(long ticketId, UserPrincipal actor) {
        requireViewAccess(ticketId, actor);
        return tickets.latestDepositWaiver(ticketId).orElse(null);
    }

    /** The rep (or a sales manager) asks for no deposit; the quotation is not touched. */
    @Transactional
    public TicketDto requestDepositWaiver(long ticketId, String reason, UserPrincipal actor) {
        requireDepositPolicyWriteAccess(requireTicket(ticketId).summary(), actor);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        requireDepositPolicyWriteAccess(s, actor);
        requireActive(s);
        String why = requireReason(reason);
        if (!depositWaiverRequestable(s)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ขอไม่เก็บมัดจำไม่ได้: ต้องมีใบเสนอราคาแล้ว ยังเก็บมัดจำอยู่ และยังไม่ได้ออกใบแจ้งรับมัดจำ");
        }
        if (pendingDepositWaiver(ticketId).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "มีคำขอที่รออนุมัติอยู่แล้ว");
        }
        tickets.insertDepositWaiver(ticketId, why, actor.id());
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED,
            s.salesStage(), s.salesStage(), "ขอไม่เก็บมัดจำ (รออนุมัติ) — " + why);
        String message = actor.name() + " ขอไม่เก็บมัดจำ รออนุมัติ\n"
            + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\nเหตุผล: " + why;
        notifications.notifyByRoleAtLink("ceo", "DEPOSIT_WAIVER_REQUESTED", message, "/tickets/" + ticketId, actor.id());
        return requireTicket(ticketId);
    }

    /**
     * CEO only (spec 0034). Approval sets WAIVED; a confirmed order moves to รอส่ง (ขั้น DELIVERY_SCHEDULING, CEO ruling),
     * an unconfirmed one moves there when it is confirmed ({@link #applyCustomerConfirmation}).
     */
    @Transactional
    public TicketDto decideDepositWaiver(long ticketId, long requestId, boolean approve, String note, UserPrincipal actor) {
        requireRole(actor, DEPOSIT_WAIVER_APPROVERS);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        requireActive(s);
        DepositWaiverDto request = pendingDepositWaiver(ticketId)
            .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "ไม่มีคำขอที่รออนุมัติ"));
        // The approver decides the request they read, not one asked since.
        if (request.id() != requestId) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอเปลี่ยนไปแล้ว กรุณาตรวจสอบคำขอล่าสุดก่อนตัดสิน");
        }
        if (!approve) {
            requireReason(note);
        } else if (s.paymentStatus() != null && !PaymentTrack.CUSTOMER_CONFIRMED.equals(s.paymentStatus())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "อนุมัติไม่ได้: มีการออกใบแจ้งรับมัดจำแล้ว — การแก้ไขต้องออกเป็นใบลดหนี้");
        } else if (s.paymentStatus() == null && !tickets.hasQuotationOut(ticketId)) {
            // The quotation the request was made against may have been cancelled since.
            throw new ApiException(HttpStatus.CONFLICT, "อนุมัติไม่ได้: งานนี้ไม่มีใบเสนอราคาที่ออกแล้ว");
        }
        tickets.decideDepositWaiver(request.id(), approve ? "APPROVED" : "REJECTED", actor.id(), blankToNull(note));
        String outcome = approve ? "อนุมัติไม่เก็บมัดจำ" : "ไม่อนุมัติคำขอไม่เก็บมัดจำ";
        if (approve) {
            tickets.updateDepositPolicy(ticketId, DepositPolicy.WAIVED, request.reason(), actor.id());
        }
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED,
            s.salesStage(), s.salesStage(),
            (approve ? "deposit_policy → WAIVED — " : "") + outcome + noteSuffix(note));
        String label = DealNoticeText.dealLabel(s.code(), s.customerName());
        notifications.notifyEmployeeAtLink(request.requestedBy(),
            approve ? "DEPOSIT_WAIVER_APPROVED" : "DEPOSIT_WAIVER_REJECTED",
            outcome + "\n" + label + noteSuffix(note), "/tickets/" + ticketId);
        if (approve && PaymentTrack.CUSTOMER_CONFIRMED.equals(s.paymentStatus())) {
            notifications.notifyByRoleAtLink("account", TicketEventKind.ORDER_CONFIRMED_NO_DEPOSIT,
                "งานนี้ได้รับอนุมัติไม่เก็บมัดจำ จึงจะไม่มีใบแจ้งรับมัดจำ\n" + label
                    + "\nแจ้งเพื่อทราบ ยอดเต็มจะเรียกเก็บด้วยใบแจ้งหนี้เมื่อสินค้าพร้อมส่ง",
                "/finance/deals/" + ticketId);
            routeAllStockDealToDelivery(ticketId, actor);
            autoAdvanceStage(requireTicket(ticketId).summary(), DealStage.DELIVERY_SCHEDULING, actor);
        }
        return requireTicket(ticketId);
    }

    /** The goods have arrived and nothing is ordered for this deal (someone else's order brought them): to รอส่ง. */
    @Transactional
    public TicketDto receiveGoodsWithoutOrder(long ticketId, String reason, UserPrincipal actor) {
        requireDealOwnership(requireTicket(ticketId).summary(), actor);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        requireDealOwnership(s, actor);
        requireActive(s);
        String why = requireReason(reason);
        if (!goodsWithoutOrderAllowed(s)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ข้ามไปรอส่งไม่ได้: ต้องยืนยันคำสั่งซื้อแล้ว และยังไม่มีคำขอซื้อหรือสถานะนำเข้าของงานนี้");
        }
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED,
            s.salesStage(), s.salesStage(), "สินค้าถึงแล้ว ไม่ต้องสั่งซื้อ — " + why);
        applyGoodsReceived(s, actor);
        notifications.notifyByRoleAtLink("sales_manager", "NO_ORDER_NEEDED",
            actor.name() + " แจ้งว่าสินค้าถึงแล้วโดยไม่ต้องสั่งซื้อ\n"
                + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\nเหตุผล: " + why,
            "/tickets/" + ticketId, actor.id());
        return requireTicket(ticketId);
    }

    // ── Bring an old deal up to its real stage or rep, by approval: docs/specs/0009 ──

    /** Target stage per case; D moves the owner and keeps the stage. */
    private static final Map<String, String> CORRECTION_STAGE = Map.of(
        "A", DealStage.CLOSED_PAID, "E", DealStage.DELIVERED,
        "B", DealStage.DELIVERY_SCHEDULING, "C", DealStage.DELIVERY_SCHEDULING);
    private static final Map<String, String> CORRECTION_LABEL = Map.of(
        "A", "ส่งสินค้าแล้ว และจ่ายคอมมิชชันแล้ว", "E", "ส่งสินค้าแล้ว ยังไม่จ่ายคอมมิชชัน",
        "B", "รับมัดจำแล้ว ไม่ต้องออก IR (รอส่ง)", "C", "ลูกค้าได้รับยกเว้นมัดจำ (รอส่ง)",
        "D", "ย้ายงานให้พนักงานขายตัวจริง");

    public StageCorrectionDto getStageCorrection(long ticketId, UserPrincipal actor) {
        requireViewAccess(ticketId, actor);
        return tickets.latestStageCorrection(ticketId).orElse(null);
    }

    /** The approved request that can still be moved back, if any. */
    public StageCorrectionDto getRevertibleStageCorrection(long ticketId, UserPrincipal actor) {
        requireViewAccess(ticketId, actor);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        return tickets.latestApprovedStageCorrection(ticketId).filter(c -> correctionStillHolds(c, s) && !commissionBlocksRevert(c, s)).orElse(null);
    }

    @Transactional
    public TicketDto requestStageCorrection(long ticketId, String kase, Long newOwnerId, String reason,
                                            UserPrincipal actor) {
        requireDepositPolicyWriteAccess(requireTicket(ticketId).summary(), actor);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        requireDepositPolicyWriteAccess(s, actor); // same pair as the waiver: owner or sales_manager
        requireActive(s);
        String why = requireReason(reason);
        if (kase == null || !CORRECTION_LABEL.containsKey(kase)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับกรณีที่เลือก");
        }
        String target = CORRECTION_STAGE.getOrDefault(kase, s.salesStage());
        Long toOwner = null;
        if ("D".equals(kase)) {
            if (newOwnerId == null || newOwnerId == s.createdById()
                    || !dealQuotations.isEligibleQuotationDisplayName(newOwnerId, DivisionAccessPolicy.SALES_DIVISION_CODE)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาเลือกพนักงานขายตัวจริง (คนละคนกับเจ้าของงานปัจจุบัน)");
            }
            toOwner = newOwnerId;
        } else if (DealStage.indexOf(target) <= DealStage.indexOf(s.salesStage())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานอยู่ในขั้นนั้นหรือเลยไปแล้ว");
        }
        if (tickets.latestStageCorrection(ticketId).filter(c -> "PENDING".equals(c.status())).isPresent()) {
            throw new ApiException(HttpStatus.CONFLICT, "มีคำขอที่รออนุมัติอยู่แล้ว");
        }
        tickets.insertStageCorrection(ticketId, kase, s.salesStage(), target, s.createdById(), toOwner, why, actor.id());
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.EDITED, null, null,
            "ขอปรับสถานะให้ตรงกับความจริง (รออนุมัติ): " + CORRECTION_LABEL.get(kase) + " — " + why);
        String message = actor.name() + " ขอปรับสถานะงาน รออนุมัติ\n"
            + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\n" + CORRECTION_LABEL.get(kase)
            + "\nเหตุผล: " + why;
        for (String role : List.of("sales_manager", "ceo")) {
            notifications.notifyByRoleAtLink(role, "STAGE_CORRECTION_REQUESTED", message, "/tickets/" + ticketId, actor.id());
        }
        return requireTicket(ticketId);
    }

    /** Sales manager or CEO. Approval writes the stage (or the owner) only, bypassing the stage gates. */
    @Transactional
    public TicketDto decideStageCorrection(long ticketId, long requestId, boolean approve, String note,
                                           UserPrincipal actor) {
        requireRole(actor, WAIVER_APPROVERS);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        requireActive(s);
        StageCorrectionDto request = tickets.latestStageCorrection(ticketId)
            .filter(c -> "PENDING".equals(c.status()) && c.id() == requestId)
            .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "คำขอเปลี่ยนไปแล้ว กรุณาตรวจสอบคำขอล่าสุด"));
        if (!approve) {
            requireReason(note);
        } else if (!request.fromStage().equals(s.salesStage()) || request.fromOwnerId() != s.createdById()) {
            throw new ApiException(HttpStatus.CONFLICT, "งานเปลี่ยนไปหลังส่งคำขอ กรุณาให้ส่งคำขอใหม่");
        } else if (request.toOwnerId() != null && !dealQuotations.isEligibleQuotationDisplayName(
                request.toOwnerId(), DivisionAccessPolicy.SALES_DIVISION_CODE)) {
            throw new ApiException(HttpStatus.CONFLICT, "พนักงานขายที่ระบุใช้งานไม่ได้แล้ว กรุณาให้ส่งคำขอใหม่");
        }
        tickets.decideStageCorrection(requestId, approve ? "APPROVED" : "REJECTED", actor.id(), blankToNull(note));
        String outcome = approve ? "อนุมัติปรับสถานะ" : "ไม่อนุมัติคำขอปรับสถานะ";
        String detail = outcome + " (เคส " + request.kase() + ": " + CORRECTION_LABEL.get(request.kase()) + ") ผู้ขอ "
            + request.requestedByName() + " ผู้อนุมัติ " + actor.name() + noteSuffix(note);
        if (approve && request.toOwnerId() != null) {
            moveOwnerByCorrection(s, request.toOwnerId(), detail, actor);
        } else if (approve) {
            tickets.updateSalesStage(ticketId, request.toStage());
            tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.STAGE_CHANGED,
                s.salesStage(), request.toStage(), detail);
        } else {
            tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.EDITED, null, null, detail);
        }
        notifications.notifyEmployeeAtLink(request.requestedBy(),
            approve ? "STAGE_CORRECTION_APPROVED" : "STAGE_CORRECTION_REJECTED",
            outcome + "\n" + DealNoticeText.dealLabel(s.code(), s.customerName()) + noteSuffix(note),
            "/tickets/" + ticketId);
        return requireTicket(ticketId);
    }

    /** Sales manager or CEO takes an approved correction back, while the deal is still where it left it. */
    @Transactional
    public TicketDto revertStageCorrection(long ticketId, long requestId, String reason, UserPrincipal actor) {
        requireRole(actor, WAIVER_APPROVERS);
        TicketSummaryDto s = requireTicketLocked(ticketId).summary();
        requireActive(s);
        String why = requireReason(reason);
        StageCorrectionDto request = tickets.latestApprovedStageCorrection(ticketId)
            .filter(c -> c.id() == requestId)
            .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "คำขอเปลี่ยนไปแล้ว กรุณาตรวจสอบคำขอล่าสุด"));
        if (!correctionStillHolds(request, s)) {
            throw new ApiException(HttpStatus.CONFLICT, "ย้อนกลับไม่ได้: งานเดินต่อไปแล้ว");
        }
        if (commissionBlocksRevert(request, s)) { // the row is locked
            throw new ApiException(HttpStatus.CONFLICT, "ย้อนกลับไม่ได้: งานนี้มีรายการคอมมิชชันแล้ว");
        }
        tickets.decideStageCorrection(requestId, "REVERTED", actor.id(), why);
        String detail = "ย้อนการปรับสถานะ (เคส " + request.kase() + ") โดย " + actor.name() + " — " + why;
        if (request.toOwnerId() != null) {
            moveOwnerByCorrection(s, request.fromOwnerId(), detail, actor);
        } else {
            tickets.updateSalesStage(ticketId, request.fromStage());
            tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.STAGE_CHANGED,
                s.salesStage(), request.fromStage(), detail);
        }
        return requireTicket(ticketId);
    }

    private static boolean correctionStillHolds(StageCorrectionDto c, TicketSummaryDto s) {
        return c.toOwnerId() != null ? c.toOwnerId() == s.createdById() : c.toStage().equals(s.salesStage());
    }

    /**
     * A commission needs its deal at CLOSED_PAID, so the stage stays while one is live; an owner never moves once any
     * commission record exists ({@link TicketRepository#moveOwnerToSalesRep}).
     */
    private boolean commissionBlocksRevert(StageCorrectionDto c, TicketSummaryDto s) {
        return c.toOwnerId() != null ? tickets.hasAnyCommissionRecord(s.id()) : s.commissionRecorded();
    }

    /** The same writes and guards as a quotation's พนักงานขาย moving the owner. */
    private void moveOwnerByCorrection(TicketSummaryDto s, long newOwnerId, String detail, UserPrincipal actor) {
        if (tickets.moveOwnerToSalesRep(s.id(), newOwnerId) == 0) {
            throw new ApiException(HttpStatus.CONFLICT, "ย้ายเจ้าของงานไม่ได้: งานจบแล้ว หรือมีรายการคอมมิชชันแล้ว");
        }
        dealQuotations.moveSalesRep(s.id(), newOwnerId);
        String newOwner = dealQuotations.findEmployeeNameAndPhone(newOwnerId)
            .map(DealQuotationRepository.RepInfo::name).orElse("#" + newOwnerId);
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.EDITED, null, null,
            TicketRepository.OWNER_CHANGED_MESSAGE_PREFIX + s.createdByName() + " → " + newOwner + " — " + detail);
        if (newOwnerId != actor.id()) {
            notifications.notifyEmployeeAtLink(newOwnerId, TicketEventKind.DEAL_OWNER_CHANGED,
                "คุณได้รับงาน " + s.code() + " เป็นเจ้าของงาน", "/tickets/" + s.id());
        }
    }

    private static String requireReason(String reason) {
        if (reason == null || reason.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ต้องระบุเหตุผล");
        }
        return reason.trim();
    }

    private java.util.Optional<DepositWaiverDto> pendingDepositWaiver(long ticketId) {
        return tickets.latestDepositWaiver(ticketId).filter(w -> "PENDING".equals(w.status()));
    }

    /** A quotation is out (or the order confirmed), a deposit is still asked for, and no deposit notice exists. */
    private boolean depositWaiverRequestable(TicketSummaryDto s) {
        return DepositPolicy.REQUIRED.equals(s.depositPolicy())
            && (s.paymentStatus() == null || PaymentTrack.CUSTOMER_CONFIRMED.equals(s.paymentStatus()))
            // The stage can be moved by hand, so it proves no quotation.
            && (PaymentTrack.CUSTOMER_CONFIRMED.equals(s.paymentStatus()) || tickets.hasQuotationOut(s.id()));
    }

    private boolean goodsWithoutOrderAllowed(TicketSummaryDto s) {
        return s.paymentStatus() != null && s.fulfillmentStatus() == null
            // A draft import request counts too: issued later, it would order goods already marked received.
            && !tickets.hasLiveImportRequests(s.id()) && !tickets.hasLivePurchaseOrders(s.id());
    }

    private void requireStageWriteAccess(TicketSummaryDto s, String targetStage, UserPrincipal actor) {
        String role = actor.role();
        if ("ceo".equals(role)) {
            return;
        }
        if (DealStage.SALES_TARGET_STAGES.contains(targetStage)) {
            if ("sales_manager".equals(role)) {
                return;
            }
            if (ownsDeal(s, actor)) {
                return;
            }
        } else if (DealStage.ACCOUNT_TARGET_STAGES.contains(targetStage)) {
            if ("account".equals(role)) {
                return;
            }
        } else if (DealStage.IMPORT_TARGET_STAGES.contains(targetStage)) {
            if (IMPORT_ROLES.contains(role)) {
                return;
            }
        }
        throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
    }

    private static final String REOPENED_AFTER_CANCEL =
        "สิ่งที่ต้องทำต่อ: งานกลับมาแล้ว ดำเนินการต่อได้ ไม่ต้องทำตามที่แจ้งตอนยกเลิก";
    private static final String IMPORT_STOP =
        "สิ่งที่ต้องทำต่อ: หากสั่งซื้อกับโรงงานไปแล้ว กรุณาแจ้งโรงงานให้หยุดหรือยกเลิกคำสั่งซื้อ";
    private static final String ACCOUNT_REFUND =
        "สิ่งที่ต้องทำต่อ: ตรวจสอบเงินมัดจำที่รับไว้ และแจ้งผู้เกี่ยวข้องหากต้องคืนเงินลูกค้า";
    private static final String IMPORT_PAUSE =
        "สิ่งที่ต้องทำต่อ: หากสั่งซื้อกับโรงงานไปแล้ว กรุณาแจ้งโรงงานว่างานถูกพักไว้";
    private static final String ACCOUNT_WAIT =
        "สิ่งที่ต้องทำต่อ: ตรวจสอบเงินมัดจำที่รับไว้ แล้วรอจนกว่างานจะกลับมาดำเนินการ";

    private static String noteSuffix(String note) {
        return note == null || note.isBlank() ? "" : " — " + note.trim();
    }

    /**
     * A deal lifecycle change (lost / cancelled / on hold / dormant / resumed / reopened). The sales
     * manager and CEO always hear it; import only when the deal has an ISSUED ใบขอซื้อ (IR) in flight; account only
     * when a deposit notice is ISSUED. The actor is never told about their own action.
     */
    private void notifyDealLifecycle(TicketSummaryDto s, UserPrincipal actor, String type, String line1,
                                     String importLine3, String accountLine3) {
        String head = line1 + "\n" + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\n";
        String link = "/tickets/" + s.id();
        // The rep hears it as an employee notice when somebody else did it, so the role fan-outs skip the rep too
        // (a rep who is also in a role would otherwise get it twice).
        long rep = s.createdById();
        for (String role : List.of("sales_manager", "ceo")) {
            notifications.notifyByRoleAtLink(role, type, head + DealNoticeText.FYI, link, actor.id(), rep);
        }
        if (tickets.hasIssuedImportRequest(s.id())) {
            notifications.notifyByRoleAtLink("import", type, head + importLine3, "/import/deals/" + s.id(), actor.id(), rep);
        }
        if (tickets.latestIssuedDepositNotice(s.id()).isPresent()) {
            notifications.notifyByRoleAtLink("account", type, head + accountLine3, "/finance/deals/" + s.id(), actor.id(), rep);
        }
        if (rep != actor.id()) {
            notifications.notifyEmployeeAtLink(rep, type, head + DealNoticeText.FYI, link);
        }
    }

    /** The sales-owner gate: owner/keyer in a sales role, or a live {@code MANAGE_ALL_SALES_DOCUMENTS} holder (acts as owner of every deal). */
    private boolean ownsDeal(TicketSummaryDto s, UserPrincipal actor) {
        return (SALES_ROLES.contains(actor.role()) && DealOwnership.isOwnerOrKeyer(s, actor.id()))
            || employeeAuth.canManageAllSalesDocuments(actor);
    }

    /** {@link DealOwnership#isOwnerOrKeyer} plus the live holder grant (for sites with no role prefix). */
    private boolean ownsDealOrHolder(TicketSummaryDto s, UserPrincipal actor) {
        return DealOwnership.isOwnerOrKeyer(s, actor.id()) || employeeAuth.canManageAllSalesDocuments(actor);
    }

    /** Lost/reopen belong to the sales side: deal owner, sales_manager, or ceo. */
    private void requireDealOwnership(TicketSummaryDto s, UserPrincipal actor) {
        String role = actor.role();
        boolean isOwner = ownsDeal(s, actor);
        if (!isOwner && !"sales_manager".equals(role) && !"ceo".equals(role)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private void requireQuotationWriteAccess(TicketSummaryDto s, UserPrincipal actor) {
        if (!canManageQuotation(s, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    /**
     * Who may write {@code sales.ticket.deposit_policy} — the OWNING sales rep, OR
     * {@code sales_manager} as a backup. Account, ceo and every non-owning sales rep are
     * refused. account/ceo keep READ access (the summary field is never hidden), just not the
     * write.
     *
     * <p>The {@code sales_manager} clause is reused VERBATIM from {@link #requireDealOwnership} /
     * {@link #canDealOwnership} — a bare {@code "sales_manager".equals(role)} check with no
     * team/division scoping, so this grant is global across every sales_manager, not limited to
     * whichever team owns the deal. Do not invent a narrower team-scoped variant here; if
     * sales_manager scoping is ever tightened, it must happen in the one shared clause, not here.
     *
     * <p>Single decision shared by {@link #waiveDeposit}'s write gate and (together with the
     * Rule-4 {@code paymentStatus} check) {@link #addPolicyActions}'s {@code WAIVE_DEPOSIT}
     * advertisement. The two are NOT quite the same predicate: the advertisement also
     * requires {@code paymentStatus} to still be null/{@code CUSTOMER_CONFIRMED}, because once a
     * deposit notice exists {@link #waiveDeposit} 409s (Rule 4) rather than 403s — advertising the
     * action there would offer a button that dies on click, the same "never offer a dead action"
     * discipline the other action predicates documents for its own 409 case.
     */
    private boolean canSetDepositPolicy(TicketSummaryDto s, UserPrincipal actor) {
        String role = actor.role();
        return (ownsDeal(s, actor))
            || "sales_manager".equals(role);
    }

    private void requireDepositPolicyWriteAccess(TicketSummaryDto s, UserPrincipal actor) {
        if (!canSetDepositPolicy(s, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }

    /**
     * Cancel a deal, recording why the opportunity went away.
     *
     * The reason is mandatory, matching {@link #markLost}: an optional one is
     * skipped in practice and the gap it was added to close stays open.
     *
     * Ownership is the only gate — cancel deliberately has no requireRole.
     * Tickets are created by sales, so the owner is a sales rep; tightening this
     * is an authz decision, not a side effect of the reason column.
     */
    @Transactional
    public TicketDto cancel(long ticketId, String reason, String note, UserPrincipal actor) {
        if (!DealCancelReason.isValid(reason)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ไม่รองรับเหตุผลการยกเลิก '" + reason + "'");
        }
        TicketDto ticket = requireTicket(ticketId);
        String currentStatus = ticket.summary().status();
        if (TicketStatus.CLOSED.equals(currentStatus) || TicketStatus.CANCELLED.equals(currentStatus)) {
            throw new ApiException(HttpStatus.CONFLICT, "ไม่สามารถยกเลิกงานที่ปิดหรือถูกยกเลิกไปแล้วได้");
        }
        if (!ownsDealOrHolder(ticket.summary(), actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        // Before anything changes: what the status write and the cascade below are about to overwrite.
        tickets.saveCancelSnapshot(ticketId, ticket.summary().lifecycle());
        tickets.cancelDeal(ticketId, reason);
        String message = blankToNull(note) == null
            ? "ยกเลิกงาน (" + reason + ")"
            : "ยกเลิกงาน (" + reason + ") — " + note.trim();
        // The guard above already excluded the two terminal statuses, which are the only two TicketStatus.ALLOWED does
        // not let reach CANCELLED.
        requireStatusAdvanced(
            tickets.transitionStatus(ticketId, currentStatus, TicketStatus.CANCELLED));
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.CANCELLED, currentStatus, TicketStatus.CANCELLED, message);
        tickets.updateLifecycle(ticketId, DealLifecycle.CANCELLED);
        notifyDealLifecycle(ticket.summary(), actor, TicketEventKind.DEAL_CANCELLED,
            actor.name() + " ยกเลิกงาน (" + DealCancelReason.label(reason) + ")" + noteSuffix(note),
            IMPORT_STOP, ACCOUNT_REFUND);
        // Terminal deal state: same cascade as markLost above — a cancelled deal can never receive Import's pricing,
        // so any pricing request still open on it is cancelled too.
        CancelOpenForTicketResult cancelResult = pricingRequests.cancelOpenForTicket(ticketId, reason, DeadDealCause.CANCELLED, actor);
        if (cancelResult.hasAbandoned()) {
            log.warn("cancel: ticket {} left {} pricing request(s) still open after the cascade: {}",
                ticketId, cancelResult.abandonedCount(), cancelResult.abandonedIds());
        }
        return requireTicket(ticketId);
    }

    /** Reasons for taking a cancel back (drawing UC1). */
    private static final Map<String, String> CANCEL_UNDO_REASONS = Map.of(
        "CANCELLED_BY_MISTAKE", "ยกเลิกผิดงาน",
        "CUSTOMER_RETURNED", "ลูกค้ากลับมาสั่ง",
        "OTHER", "อื่น ๆ");

    /** What the เปิดงานอีกครั้ง dialog says will come back, and what will not. */
    public record CancelUndoPreview(String salesStage, String lifecycle, int unrestoredPricingRequests) {}

    public CancelUndoPreview cancelUndoPreview(long ticketId, UserPrincipal actor) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireUndoableCancel(s, actor);
        return new CancelUndoPreview(s.salesStage(), tickets.lifecycleBeforeCancel(ticketId),
            tickets.countUnrestorablePricingRequests(ticketId));
    }

    /** Who may cancel may take it back; returns the status to go back to. */
    private String requireUndoableCancel(TicketSummaryDto s, UserPrincipal actor) {
        if (!ownsDealOrHolder(s, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        if (!TicketStatus.CANCELLED.equals(s.status())) {
            throw new ApiException(HttpStatus.CONFLICT, "งานนี้ไม่ได้ถูกยกเลิก");
        }
        return tickets.statusBeforeCancel(s.id()).orElseThrow(() -> new ApiException(HttpStatus.CONFLICT,
            "งานนี้ระบบยกเลิกให้เองจากผลประมูลหรือการรวมงาน จึงเปิดกลับไม่ได้"));
    }

    /**
     * Take a cancel back (owner rulings 2026-12-27: no approval, whoever may cancel the job). The ticket goes back
     * to the status and lifecycle it had, and everything the cancel cascade overwrote is restored from the V309
     * snapshot. A job cancelled before V309 reopens with its price requests left cancelled.
     */
    @Transactional
    public TicketDto undoCancel(long ticketId, String reason, String note, UserPrincipal actor) {
        if (reason == null || !CANCEL_UNDO_REASONS.containsKey(reason)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "กรุณาเลือกเหตุผลที่เปิดงานอีกครั้ง");
        }
        tickets.lockTicketForUpdate(ticketId); // two clicks at once: the second reads the reopened job and is refused
        TicketSummaryDto s = requireTicket(ticketId).summary();
        String status = requireUndoableCancel(s, actor);
        if (tickets.hasRequestNewerThanCancel(ticketId)) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานนี้มีคำขอราคาใหม่หลังจากยกเลิก ยกเลิกคำขอราคานั้นก่อนแล้วเปิดงานอีกครั้ง");
        }
        String lifecycle = tickets.lifecycleBeforeCancel(ticketId);
        List<Long> restored = tickets.restoreCancelSnapshot(ticketId).stream()
            .map(TicketRepository.RestoredRequest::id).toList();
        if (tickets.restoreCancelledTicket(ticketId, status, lifecycle) != 1) {
            throw new ApiException(HttpStatus.CONFLICT, "สถานะงานถูกเปลี่ยนโดยผู้ใช้อื่น กรุณาโหลดข้อมูลใหม่");
        }
        importReconciler.accept(ticketId, actor); // as reopenDeal: a shipment may have completed meanwhile
        // "(reason, stage)" is read back by DealHistoryPanel, like the cancel's own "(CODE)".
        tickets.addEvent(ticketId, actor.id(), actor.name(), TicketEventKind.CANCEL_UNDONE,
            TicketStatus.CANCELLED, status,
            "เปิดงานที่ยกเลิก (" + reason + ", " + s.salesStage() + ")" + noteSuffix(note));
        audit.record(actor, "UNDO_CANCEL_TICKET", "ticket", ticketId,
            Map.of("status", s.status(), "lifecycle", s.lifecycle(), "cancelReason", String.valueOf(s.cancelReason())),
            Map.of("status", status, "lifecycle", lifecycle, "reason", reason, "restoredPricingRequests", restored));
        notifyDealLifecycle(s, actor, TicketEventKind.DEAL_CANCEL_UNDONE,
            actor.name() + " เปิดงานที่ยกเลิกอีกครั้ง (" + CANCEL_UNDO_REASONS.get(reason) + ")" + noteSuffix(note),
            REOPENED_AFTER_CANCEL, REOPENED_AFTER_CANCEL);
        pricingRequests.notifyRestored(restored, actor);
        return requireTicket(ticketId);
    }

    /** The customer ordered from direct quotation {@code quotationNumber}: every price request still open on the deal is
     * cancelled and import told (request #129). All or nothing: a request left open could later write its own lines into
     * the confirmed order. No authorization of its own; the one caller is DealQuotationService's order confirmation. */
    @Transactional
    public void cancelPricingRequestsForConfirmedOrder(long ticketId, String quotationNumber, UserPrincipal actor) {
        CancelOpenForTicketResult result = pricingRequests.cancelOpenForTicket(ticketId,
            "ลูกค้ายืนยันคำสั่งซื้อจากใบเสนอราคา " + quotationNumber + " แล้ว", DeadDealCause.ORDER_CONFIRMED, actor);
        if (result.hasAbandoned()) {
            throw new ApiException(HttpStatus.CONFLICT, "คำขอราคาของงานนี้เพิ่งถูกเปลี่ยนแปลง กรุณาโหลดข้อมูลใหม่แล้วลองอีกครั้ง");
        }
    }

    @Transactional
    public TicketDto editItems(long ticketId, EditItemsRequest request, UserPrincipal actor) {
        TicketDto ticket = requireTicket(ticketId);
        TicketSummaryDto s = ticket.summary();
        requireActive(s);
        String st = s.status();
        boolean isOwner = ownsDealOrHolder(s, actor);

        // DRAFT included since V50: a lightweight lead-stage deal gets its product items here before submit().
        boolean salesCanEdit = SALES_ROLES.contains(actor.role()) && isOwner
            && Set.of(TicketStatus.DRAFT, TicketStatus.SUBMITTED, TicketStatus.IN_REVIEW,
                      TicketStatus.PRICE_PROPOSED).contains(st);

        if (!salesCanEdit) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์แก้ไขรายการสินค้าในสถานะนี้");
        }
        // Quotation <-> deal linking: while a LIVE direct quotation exists the deal's lines
        // live on it (ticket_item is written from it when the order is confirmed), so they are not
        // typed in here — see DirectQuotationLocks. AFTER the 403 above on purpose.
        DirectQuotationLocks.requireNoLiveDirectQuotation(tickets, ticketId);
        // Sales editing items (brand/model/qty/etc.) must NOT be able to clobber import's proposed price or CEO's
        // approved/manual price — only proposePrice (import) is allowed to replace pricing wholesale.
        List<TicketItemDto> merged = mergeEditedItemsPreservingPricing(ticketId, ticket.items(), request.items());
        tickets.replaceItemsPreservingPricing(ticketId, merged);
        tickets.setHasEdits(ticketId, true);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.EDITED, st, st, request.note());
        return requireTicket(ticketId);
    }

    private List<TicketItemDto> mergeEditedItemsPreservingPricing(
            long ticketId, List<TicketItemDto> existingItems, List<TicketItemRequest> requestItems) {
        List<TicketItemDto> merged = new ArrayList<>(requestItems.size());
        for (int i = 0; i < requestItems.size(); i++) {
            TicketItemRequest r = requestItems.get(i);
            TicketItemDto prior = i < existingItems.size() ? existingItems.get(i) : null;
            // Request wins; a request that omits unitBasis inherits the prior item's basis (an API edit must not silently
            // flip an SQM item back to PIECE).
            String unitBasis = (r.unitBasis() != null && !r.unitBasis().isBlank())
                ? r.unitBasis()
                : (prior != null && prior.unitBasis() != null ? prior.unitBasis() : "PIECE");
            // "currency" (display currency, distinct from rawCurrency) is pricing-adjacent metadata, not a descriptive
            // field the request is meant to drive — carry it over like the other pricing fields, falling back to the
            // request/THB only for brand-new rows that have no prior item to inherit from.
            String currency = prior != null
                ? prior.currency()
                : ((r.currency() != null && !r.currency().isBlank()) ? r.currency() : "THB");
            // sourcedFromStock is a sales decision made at deal-entry/edit time -- the request WINS, with
            // the same null-safe fallback as unitBasis: a request that says nothing about it inherits the
            // prior row's flag. The sales-typed stockSalePrice is gone (walk 4): the deal shows the
            // CEO-approved price, so whatever a client sends is dropped and the column stays NULL.
            boolean sourcedFromStock = r.sourcedFromStock() != null
                ? r.sourcedFromStock()
                : (prior != null && prior.sourcedFromStock());
            BigDecimal stockSalePrice = null;
            merged.add(new TicketItemDto(
                prior != null ? prior.id() : 0L,
                ticketId,
                r.brand(), r.model(), r.color(), r.texture(), r.size(), r.factory(),
                r.qty(), r.qtySqm(),
                r.rawPrice(), r.rawCurrency(), r.rawUnit(),
                prior != null ? prior.proposedPrice() : null,
                prior != null ? prior.approvedPrice() : null,
                currency,
                i,
                prior != null ? prior.calcedCost() : null,
                prior != null ? prior.calcedPrice() : null,
                prior != null ? prior.calcConfigVersion() : null,
                unitBasis,
                prior != null ? prior.manualPrice() : null,
                prior != null ? prior.manualOverrideReason() : null,
                // Pricing fields above are guarded (request can never overwrite them — see this method's own comment above).
                BigDecimal.ZERO, BigDecimal.ZERO, null,
                r.catalogPriceId(), r.catalogProductCode(),
                // source/catalogPrice/catalogCurrency/catalogPriceUnit/sqmPerPiece are read-path-only (resolved by
                // findItemsByTicketId's LEFT JOIN, never written back) — same derivation the compat constructors use.
                r.catalogPriceId() != null ? "catalog" : "custom", null, null, null, null,
                // V148: weightMultiplier is a sales_manager/CEO decision (setItemWeightMultipliers), never something this
                // sales/import item-edit request carries an opinion on -- same "guarded, prior wins" treatment as
                // proposedPrice/approvedPrice/calcedCost above, not the "request wins" treatment brand/model/qty get.
                prior != null ? prior.weightMultiplier() : 1,
                sourcedFromStock, stockSalePrice
            ));
        }
        return merged;
    }

    @Transactional
    public TicketDto comment(long ticketId, CommentRequest request, UserPrincipal actor) {
        // Same access rule as GET /tickets/{id} — commenting returns the full ticket,
        // so it must not be a side door around the read scoping (nor around the import
        // quotation projection — the ticket is re-fetched below to
        // pick up the new event, so it must be re-projected too).
        // Import's comment path is row-scoped to its import scope
        // — the same predicate as its worklist and GET /api/import/deals/{id}. Checked BEFORE
        // requireViewAccess so a missing deal and an out-of-scope deal are both a plain 403 (no
        // existence oracle). The scope is applied here, NOT in requireViewAccess, so import's other
        // shared-gate reads (actions, listDeliveries) are not narrowed.
        if (IMPORT_ROLES.contains(actor.role()) && !tickets.isInImportScope(ticketId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        requireViewAccess(ticketId, actor, false);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.COMMENTED, null, null, request.message());
        TicketDto ticket = requireTicket(ticketId);
        if (Boolean.TRUE.equals(request.toImport()) && !IMPORT_ROLES.contains(actor.role()) && tickets.isInImportScope(ticketId)) {
            TicketSummaryDto s = ticket.summary();
            notifications.notifyByRoleAtLink("import", "IMPORT_MESSAGE",
                actor.name() + " ส่งข้อความถึงฝ่ายนำเข้า\n" + DealNoticeText.dealLabel(s.code(), s.customerName()) + "\n" + request.message().trim(),
                "/import/deals/" + ticketId, actor.id());
        }
        return projectForRole(ticket, actor.role());
    }

    /** The finance entrypoint for a deal comment: account or ceo, account row-scoped. Writes the same COMMENTED
     * event as #comment; the caller (FinanceDealService) returns the finance view, never the full ticket. */
    @Transactional
    public void financeComment(long ticketId, CommentRequest request, UserPrincipal actor) {
        requireRole(actor, ACCOUNT_ROLES);
        requireAccountScope(ticketId, actor);
        requireTicket(ticketId);
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.COMMENTED, null, null, request.message());
    }

    /** Deprecated: manual price override for a legacy ticket_item row. Superseded by editing sale price on the
     * PricingDecision aggregate — see th.co.glr.hr.pricingdecision.PricingDecisionService#update. Reachable only
     * for legacy tickets stuck at price_proposed; no controller route exposes this anymore. */
    @Deprecated
    @Transactional
    public TicketDto overrideItemPrice(long ticketId, long itemId, OverridePriceRequest request, UserPrincipal actor) {
        requireRole(actor, CEO_ROLES);
        TicketSummaryDto s = requireTicket(ticketId).summary();
        requireActive(s);
        if (!TicketStatus.PRICE_PROPOSED.equals(s.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "override ราคาได้เฉพาะ ticket ที่มีสถานะ price_proposed");
        }
        boolean itemExists = requireTicket(ticketId).items().stream()
            .anyMatch(it -> it.id() == itemId);
        if (!itemExists) {
            throw new ApiException(HttpStatus.NOT_FOUND, "ไม่พบรายการนี้ในงาน");
        }
        tickets.updateItemManualPrice(itemId, request.manualPrice(), request.reason());
        // Audit trail: an override must not silently change an item's price with no
        // ticket_event.
        String note = "Item #" + itemId + ": ราคา manual override = " + request.manualPrice()
            + (request.reason() != null && !request.reason().isBlank() ? " — เหตุผล: " + request.reason() : "");
        tickets.addEvent(ticketId, actor.id(), actor.name(),
            TicketEventKind.PRICE_OVERRIDDEN, s.status(), s.status(), note);
        return requireTicket(ticketId);
    }

    // --- helpers ---

    // assertFactoryEmailAllowed (the gate for the now-deleted POST /tickets/{id}/factory-emails/ send) was removed
    // alongside that route: factory RFQ email is manual-only now, recorded via FactoryQuoteService.send, which is
    // gated by its own IMPORT_ROLES check — see that class.

    public TicketActionsResponse actions(long ticketId, UserPrincipal actor) {
        return buildActions(requireViewAccess(ticketId, actor), actor);
    }

    /** The finance entrypoint for the action list: account or ceo (account row-scoped). Runs the SAME #buildActions
     * as #actions -- one readiness rule, no second copy -- without the ticket view-access check that refuses
     * account. FinanceDealService narrows the result to money actions. */
    public TicketActionsResponse financeActions(long ticketId, UserPrincipal actor) {
        requireRole(actor, ACCOUNT_ROLES);
        TicketDto ticket = requireTicket(ticketId);
        requireAccountScope(ticketId, actor);
        return buildActions(ticket, actor);
    }

    /** #financeActions minus the account row-scope re-check, for a caller that has ALREADY authorised and scoped
     * the request (FinanceDealService). Role is still enforced. */
    public TicketActionsResponse financeActionsAlreadyScoped(long ticketId, UserPrincipal actor) {
        if (!isMoneyRecorder(actor)) {
            requireRole(actor, ACCOUNT_ROLES);
        }
        return buildActions(requireTicket(ticketId), actor);
    }

    private TicketActionsResponse buildActions(TicketDto ticket, UserPrincipal actor) {
        TicketSummaryDto s = ticket.summary();
        List<TicketActionDto> actions = new ArrayList<>();
        List<StageDecisionDto> decisions = stageDecisions(s, actor);
        boolean active = DealLifecycle.ACTIVE.equals(s.lifecycle());
        if (active) {
            addOperationalActions(actions, ticket, actor);
            addStageActions(actions, decisions);
            addPolicyActions(actions, s, actor);
            // MARK_QUOTATION_SENT/ACCEPTED/REJECTED are not advertised — those verbs pointed at
            // retired /{id}/quotations/{quotationId}/{sent,accepted,rejected} routes; see
            // markQuotationSent/Accepted/Rejected's own @Deprecated Javadoc for the
            // CustomerQuotationService replacement.
            if (canDealOwnership(s, actor)) {
                actions.add(new TicketActionDto("MARK_LOST", "lifecycle", "เสียงาน", List.of("reason")));
                actions.add(new TicketActionDto("PLACE_ON_HOLD", "lifecycle", "พักงานไว้"));
                actions.add(new TicketActionDto("MARK_DORMANT", "lifecycle", "พัก dormant"));
            }
        } else if ((DealLifecycle.ON_HOLD.equals(s.lifecycle()) || DealLifecycle.DORMANT.equals(s.lifecycle()))
                && canDealOwnership(s, actor)) {
            actions.add(new TicketActionDto("RESUME", "lifecycle", "ดำเนินการต่อ"));
            if (DealLifecycle.ON_HOLD.equals(s.lifecycle())) {
                actions.add(new TicketActionDto("MARK_DORMANT", "lifecycle", "พัก dormant"));
            }
        } else if (DealLifecycle.CLOSED_LOST.equals(s.lifecycle()) && canDealOwnership(s, actor)) {
            actions.add(new TicketActionDto("REOPEN", "lifecycle", "เปิดงานอีกครั้ง"));
        } else if (TicketStatus.CANCELLED.equals(s.status()) && ownsDealOrHolder(s, actor)
                && tickets.statusBeforeCancel(s.id()).isPresent()) {
            actions.add(new TicketActionDto("REOPEN_CANCELLED", "lifecycle", "เปิดงานอีกครั้ง", List.of("reason")));
        }
        TicketActionState state = new TicketActionState(s.lifecycle(), s.salesStage(), s.paymentStatus(),
            s.fulfillmentStatus(), s.status());
        return new TicketActionsResponse(state, actions, decisions);
    }

    private void addOperationalActions(List<TicketActionDto> actions, TicketDto ticket, UserPrincipal actor) {
        TicketSummaryDto s = ticket.summary();
        boolean recorder = isMoneyRecorder(actor); // one grant read per build
        // PICKUP/PROPOSE_PRICE/APPROVE/REJECT/CALCULATE_PRICES/
        // OVERRIDE_ITEM_PRICE/GENERATE_QUOTATION are not advertised here — every one of them
        // points at a route TicketController no longer exposes (see the corresponding
        // TicketService method's own @Deprecated Javadoc for the PCR/PricingDecision/
        // CustomerQuotationService replacement). Advertising a dead action to a client that
        // would immediately 404 on click is worse than not offering it — same reasoning as
        // the "actions_neverOffersSubmit" guarantee for SUBMIT. Only the three
        // stranded pre-redesign tickets (submitted/in_review/price_proposed) could ever have
        // surfaced these anyway.
        if (canConfirmCustomer(s, actor)) actions.add(new TicketActionDto("CONFIRM_CUSTOMER", "payment", "ลูกค้ายืนยัน"));
        if (canCreateDepositNotice(s, actor)) actions.add(new TicketActionDto("ISSUE_DEPOSIT_NOTICE", "doc", "ออกใบแจ้งมัดจำ"));
        if (recorder
                && ("DEPOSIT_NOTICE_ISSUED".equals(s.paymentStatus())
                    || ("CUSTOMER_CONFIRMED".equals(s.paymentStatus()) && !DepositPolicy.bypassesDepositNotice(s.depositPolicy())))) {
            actions.add(new TicketActionDto("DEPOSIT_PAID", "payment", "รับมัดจำ"));
        }
        if (canRecordPayment(s, recorder)) {
            actions.add(new TicketActionDto("RECORD_PAYMENT", "payment", "บันทึกรับชำระเงิน",
                List.of("kind", "amount")));
        }
        if (ACCOUNT_ROLES.contains(actor.role())) {
            actions.add(new TicketActionDto("SET_BILLING", "payment", "ตั้งค่าการวางบิล",
                List.of("dueDate")));
        }
        // V184: once the deal is tracked per-factory (>= 1 ISSUED sales.import_request row), these
        // three deal-level buttons all 409 (see markIrSent/markShipping/markGoodsReceived's own
        // hasLiveImportRequests guard) — advertising a dead action is worse than not offering it,
        // the same "never advertise a dead action" discipline.
        boolean irTracked = tickets.hasLiveImportRequests(s.id());
        if (FULFILMENT_ROLES.contains(actor.role()) && !irTracked
                && FulfilmentStatus.IR_ISSUED.equals(s.fulfillmentStatus())) {
            actions.add(new TicketActionDto("IR_SENT", "fulfillment", "ส่ง IR"));
        }
        if (FULFILMENT_ROLES.contains(actor.role()) && !irTracked
                && FulfilmentStatus.IR_SENT.equals(s.fulfillmentStatus())) {
            actions.add(new TicketActionDto("SHIPPING", "fulfillment", "สินค้าเดินทาง"));
        }
        if (FULFILMENT_ROLES.contains(actor.role()) && !irTracked
                && FulfilmentStatus.SHIPPING.equals(s.fulfillmentStatus())) {
            actions.add(new TicketActionDto("GOODS_RECEIVED", "fulfillment", "รับสินค้า"));
        }
        if (canSetItemWeightMultiplier(s, actor)) {
            actions.add(new TicketActionDto("SET_ITEM_WEIGHT_MULTIPLIER", "fulfillment",
                "ตั้งน้ำหนักคอมมิชชั่นต่อรายการ", List.of("lines")));
        }
        if (canRecordDelivery(ticket, actor)) {
            actions.add(new TicketActionDto("RECORD_PARTIAL_DELIVERY", "fulfillment", "บันทึกการส่งสินค้า",
                List.of("source", "lines")));
            if (canCompleteWholeDelivery(ticket)) {
                actions.add(new TicketActionDto("COMPLETE_DELIVERY", "fulfillment", "ส่งมอบครบ"));
            }
        }
        if (recorder && canConfirmFinalPaymentNow(s)) {
            actions.add(new TicketActionDto("FINAL_PAYMENT", "payment", "รับเงินครบ"));
        }
        if (canConfirmClose(s, actor)) {
            actions.add(new TicketActionDto("CONFIRM_CLOSE", "operational", "ยืนยันพร้อมปิดงาน"));
        }
        if (canRevokeCloseConfirmation(s, actor)) {
            actions.add(new TicketActionDto("REVOKE_CLOSE_CONFIRM", "operational", "ยกเลิกการยืนยันปิดงาน"));
        }
        if (canVerifyClose(s, actor)) {
            actions.add(new TicketActionDto("VERIFY_CLOSE", "operational", "ตรวจสอบและปิดงาน"));
        }
        if (canCancel(s, actor)) actions.add(new TicketActionDto("CANCEL", "operational", "ยกเลิก"));
        if (canEditItems(s, actor)) actions.add(new TicketActionDto("EDIT_ITEMS", "operational", "แก้ไขรายการ"));
        // reserveStock's own gate, advertised only before the deal is on the import axis (or already FROM_STOCK).
        // Lifecycle is already ACTIVE here: buildActions only calls this method for an ACTIVE deal.
        if (CEO_ROLES.contains(actor.role()) && s.fulfillmentStatus() == null) {
            actions.add(new TicketActionDto("RESERVE_STOCK", "operational", "ระบุสินค้าจากสต็อก"));
        }
    }

    /**
     * ADVANCE_STAGE / UPDATE_STAGE, derived from {@link #stageDecisions} rather than from a second
     * reading of the gates.
     *
     * <p>Consulting {@code canSetStage} alone — the write gate and nothing else — would advertise
     * ADVANCE_STAGE into all four fact-gated stages regardless of whether the fact held, and
     * clicking one would 409 on {@code requireStageFactsHold}. Advertising an action that dies
     * on click is worse than not offering it, the same discipline {@link #addOperationalActions}
     * documents for the removed legacy actions; deriving both verbs from the decisions makes it
     * structural instead of remembered.
     */
    private void addStageActions(List<TicketActionDto> actions, List<StageDecisionDto> decisions) {
        boolean any = false;
        for (StageDecisionDto decision : decisions) {
            if (decision.allowed()) {
                actions.add(new TicketActionDto("ADVANCE_STAGE", "stage", "เลื่อนสถานะ", decision.stage()));
                any = true;
            }
        }
        if (any) {
            actions.add(new TicketActionDto("UPDATE_STAGE", "stage", "แก้ไขสถานะ", List.of("stage")));
        }
    }

    /** "A channel has actually been STATED on this deal" — the state half of #setEntryChannel's
     * changingExistingNonDefault rule, extracted so the rule has exactly one definition. */
    private static boolean entryChannelIsStated(TicketSummaryDto s) {
        return s.entryChannel() != null
            && !EntryChannel.DESIGNER_LED.equals(s.entryChannel())
            && !EntryChannel.UNSPECIFIED.equals(s.entryChannel());
    }

    private void addPolicyActions(List<TicketActionDto> actions, TicketSummaryDto s, UserPrincipal actor) {
        if (canDealOwnership(s, actor)) {
            actions.add(new TicketActionDto("SET_TENDER_REQUIREMENT", "policy", "ตั้งค่าสถานะประมูล", List.of("value")));
            // requiredFields is how this action tells the client what setEntryChannel will demand.
            // A deal whose channel was never stated (UNSPECIFIED, or the pre-V144 DESIGNER_LED
            // default) may be corrected without a reason; changing a channel someone actually chose
            // needs one. Advertising it means the UI does not need — and must not keep — its own
            // copy of that rule.
            actions.add(new TicketActionDto("SET_ENTRY_CHANNEL", "policy", "ตั้งค่า entry channel",
                entryChannelIsStated(s) ? List.of("value", "note") : List.of("value")));
        }
        // Owning sales rep or sales_manager — see canSetDepositPolicy's own Javadoc. Also
        // gated on paymentStatus, matching Rule 4: once a deposit notice has actually been issued
        // (or paid, or further), waiveDeposit 409s instead of writing, so advertising the action
        // past that point would offer a button that dies on click.
        boolean depositWaivableNow = s.paymentStatus() == null
            || PaymentTrack.CUSTOMER_CONFIRMED.equals(s.paymentStatus());
        if ("ceo".equals(actor.role()) && depositWaivableNow) {
            actions.add(new TicketActionDto("WAIVE_DEPOSIT", "policy", "นโยบายมัดจำ", List.of("policy", "reason")));
        }
        boolean waiverAskable = canSetDepositPolicy(s, actor) && depositWaiverRequestable(s);
        boolean approver = WAIVER_APPROVERS.contains(actor.role());
        boolean waiverApprover = DEPOSIT_WAIVER_APPROVERS.contains(actor.role());
        if (waiverAskable || waiverApprover) {
            boolean pending = pendingDepositWaiver(s.id()).isPresent();
            if (waiverAskable && !pending) {
                actions.add(new TicketActionDto("REQUEST_DEPOSIT_WAIVER", "policy", "ขอไม่เก็บมัดจำ", List.of("reason")));
            }
            if (waiverApprover && pending) {
                actions.add(new TicketActionDto("DECIDE_DEPOSIT_WAIVER", "policy", "อนุมัติไม่เก็บมัดจำ", List.of("approve")));
            }
        }
        // Spec 0034: the reads are skipped for every deal that does not wait for a deposit.
        if (awaitsDepositForImport(s) && importRequestHeld(s)) {
            Optional<IrBeforeDepositDto> waiting = pendingIrBeforeDeposit(s.id());
            if ("ceo".equals(actor.role())) {
                actions.add(new TicketActionDto("DECIDE_IR_BEFORE_DEPOSIT", "policy", "อนุมัติให้สั่งก่อนรับมัดจำ", List.of("approve")));
            } else if (waiting.isEmpty() && canAskIrBeforeDeposit(s, actor)) {
                actions.add(new TicketActionDto("REQUEST_IR_BEFORE_DEPOSIT", "policy", "ขอ CEO อนุมัติสั่งก่อนรับมัดจำ", List.of("reason")));
            }
            if (waiting.filter(r -> r.requestedBy() == actor.id()).isPresent()) {
                actions.add(new TicketActionDto("CANCEL_IR_BEFORE_DEPOSIT", "policy", "ยกเลิกคำขอ", List.of()));
            }
        }
        boolean correctionAskable = canSetDepositPolicy(s, actor);
        if (correctionAskable || approver) {
            Optional<StageCorrectionDto> latest = tickets.latestStageCorrection(s.id());
            boolean pending = latest.filter(c -> "PENDING".equals(c.status())).isPresent();
            if (correctionAskable && !pending) {
                actions.add(new TicketActionDto("REQUEST_STAGE_CORRECTION", "policy", "ปรับสถานะให้ตรงกับความจริง",
                    List.of("kase", "reason")));
            }
            if (approver && pending) {
                actions.add(new TicketActionDto("DECIDE_STAGE_CORRECTION", "policy", "อนุมัติปรับสถานะ", List.of("approve")));
            }
            if (approver && tickets.latestApprovedStageCorrection(s.id()).filter(c -> correctionStillHolds(c, s) && !commissionBlocksRevert(c, s)).isPresent()) {
                actions.add(new TicketActionDto("REVERT_STAGE_CORRECTION", "policy", "ย้อนการปรับสถานะ", List.of("reason")));
            }
        }
        if (canDealOwnership(s, actor) && goodsWithoutOrderAllowed(s)) {
            actions.add(new TicketActionDto("GOODS_WITHOUT_ORDER", "operational", "สินค้าถึงแล้ว ไม่ต้องสั่งซื้อ", List.of("reason")));
        }
    }

    private boolean canManageQuotation(TicketSummaryDto s, UserPrincipal actor) {
        return CEO_ROLES.contains(actor.role())
            || (ownsDeal(s, actor));
    }

    private boolean canConfirmCustomer(TicketSummaryDto s, UserPrincipal actor) {
        return ownsDeal(s, actor)
            && TicketStatus.QUOTATION_ISSUED.equals(s.status())
            && (s.paymentStatus() == null || "CUSTOMER_CONFIRMED".equals(s.paymentStatus()));
    }

    private boolean canCreateDepositNotice(TicketSummaryDto s, UserPrincipal actor) {
        return ownsDeal(s, actor)
            && TicketStatus.QUOTATION_ISSUED.equals(s.status())
            && s.paymentStatus() != null;
    }

    private boolean canRecordPayment(TicketSummaryDto s, boolean recorder) {
        return recorder
            && s.amountPayable() != null
            && s.amountPayable().signum() > 0
            // A waiting slip on a paid-up deal (a second tax invoice) must still be receivable, as an overpayment.
            && (!PaymentStage.FULLY_PAID.equals(s.paymentStage()) || tickets.hasPendingPaymentSlip(s.id()));
    }

    /**
     * Who may declare stock coverage on THIS deal — the per-row gate of {@link #decideProcurementSource}
     * and {@link #reserveStock} (the latter additionally CEO-only, which is also what {@link #actions}
     * checks before advertising RESERVE_STOCK).
     *
     * <p><strong>S18 is Sales's, not Import's.</strong> Scheduling delivery / declaring stock
     * coverage (S18 จัดตารางส่งมอบ) belongs to the owning sales rep — or the CEO as
     * oversight/override — and no one else. This is the S18 counterpart to
     * delivery-recording (S19, {@link #canWriteDelivery}) belonging to Sales: Import keeps the
     * import axis (per-factory PROCUREMENT / {@code ImportRequestService}), Sales owns the
     * delivery axis end to end.
     *
     * <p>Ownership is expressed exactly as {@link #requireDealOwnership}, {@link
     * #canManageQuotation} and {@link #canConfirmCustomer} express it: a {@code sales} role that
     * created this deal. {@code sales_manager} is deliberately NOT included even though {@link
     * #requireDealOwnership} grants it — the rule is "Sales declares", and the declaration feeds
     * the owning rep's own STOCK_BONUS input, so letting oversight write another rep's commission
     * input is a wider grant than intended. A holder of the all-documents grant (Sales Support) is
     * the exception: she declares on every deal, as its owner would. {@code ceo} has access through {@link #CEO_ROLES}
     * as an oversight/override, not through ownership — the same shape as {@link #canWriteDelivery}.
     */
    private boolean canDeclareStockCoverage(TicketSummaryDto s, UserPrincipal actor) {
        // A MANAGE_ALL_SALES_DOCUMENTS holder (Sales Support) declares on every deal, as its owner would (Ploy 2026-12-14,
        // replacing the 2026-11-19 limit to her own deals). The grant read admits only the sales and sales_manager roles.
        return CEO_ROLES.contains(actor.role()) || ownsDeal(s, actor);
    }

    /**
     * Stages 13–14 (ส่งมอบสินค้า) belong to Sales, the counterpart to
     * stage 12 (PROCUREMENT) belonging to Import.
     *
     * <p>The owning rep and the CEO record deliveries; Import does not — it owns the import
     * axis (per-factory PROCUREMENT, {@code ImportRequestService}), Sales owns delivery (V184).
     *
     * <p>Identical in shape to {@link #canDeclareStockCoverage} (S18): both are "CEO, or the owning
     * sales rep", import excluded. They stay SEPARATE methods on purpose (so S19 and S18 can
     * diverge again without one silently dragging the other). Do NOT re-merge them into one
     * predicate.
     *
     * <p><strong>{@code sales_manager} is deliberately absent</strong>, and for a stated rule rather
     * than an analogy: {@code ROLE_PERMISSIONS} in {@code frontend/src/api/routes.js} records that
     * sales_manager "is read+comment oversight ONLY (a project-manager-style follow-up role for the
     * sales team) — it must never be added to" the write permissions. Recording a delivery is a
     * write. Note the asymmetry this creates on purpose: {@code requireStageWriteAccess} DOES let
     * sales_manager set {@code DELIVERY_SCHEDULING}/{@code DELIVERED} by hand, because that is the
     * manual stage-correction fallback, not the operational act. Oversight may correct the pipeline;
     * it may not record that goods went out.
     *
     * <p>The single source of truth for BOTH {@code recordPartialDelivery}/{@code completeDelivery}'s
     * gate AND whether {@link #actions} advertises RECORD_PARTIAL_DELIVERY/COMPLETE_DELIVERY, so the
     * two cannot drift into offering an action that immediately 403s — the discipline
     * {@link #canDeclareStockCoverage} already documents.
     */
    private boolean canWriteDelivery(TicketSummaryDto s, UserPrincipal actor) {
        return CEO_ROLES.contains(actor.role())
            || (ownsDeal(s, actor));
    }

    /** Sales-side writes on a deal's delivery rounds (DeliveryRequestService): the delivery-write rule, one predicate. */
    public boolean canWriteDeliveryRounds(TicketSummaryDto s, UserPrincipal actor) {
        return canWriteDelivery(s, actor);
    }

    /**
     * Request #141 (owner ruling 2026-12-16): recording that goods left is the warehouse manager's act alone ({@link
     * WarehouseStaff#isPlanner}); sales, the CEO and the other warehouse staff read the status and never record. The ONE
     * predicate of every record path (the round route, the legacy ticket routes, the pickup handover, the actions and the
     * viewer flag). {@link #canWriteDeliveryRounds} (sales creating and sending requests) is a different right and stays.
     */
    public boolean canRecordGoods(UserPrincipal actor) {
        return WarehouseStaff.isPlanner(actor, employeeAuth);
    }

    private void requireDeliveryAccess(TicketSummaryDto s, UserPrincipal actor) {
        if (!canRecordGoods(actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private boolean canRecordDelivery(TicketDto ticket, UserPrincipal actor) {
        return canRecordGoods(actor) && hasRemainingDelivery(ticket);
    }

    /**
     * The deposit is in hand: paid (or later), or a no-deposit policy that has reached CUSTOMER_CONFIRMED.
     * A deposit NOTICE alone is not money.
     */
    private static boolean depositSettled(TicketSummaryDto s) {
        String ps = s.paymentStatus();
        return PaymentTrack.DEPOSIT_PAID.equals(ps) || PaymentTrack.AWAITING_FINAL_PAYMENT.equals(ps)
            || PaymentTrack.FULLY_PAID.equals(ps)
            || (DepositPolicy.bypassesDepositNotice(s.depositPolicy()) && PaymentTrack.CUSTOMER_CONFIRMED.equals(ps));
    }

    /** Prerequisites only — the role checks live on each action below. */
    private boolean closeReady(TicketSummaryDto s) {
        try {
            requireClosePrerequisites(s);
            return true;
        } catch (ApiException e) {
            return false;
        }
    }

    private boolean canConfirmClose(TicketSummaryDto s, UserPrincipal actor) {
        return CLOSE_CONFIRM_ROLES.contains(actor.role())
            && DealLifecycle.ACTIVE.equals(s.lifecycle())
            && s.closeConfirmedAt() == null
            && closeReady(s);
    }

    private boolean canRevokeCloseConfirmation(TicketSummaryDto s, UserPrincipal actor) {
        return ACCOUNT_ROLES.contains(actor.role())
            && DealLifecycle.ACTIVE.equals(s.lifecycle())
            && s.closeConfirmedAt() != null;
    }

    private boolean canVerifyClose(TicketSummaryDto s, UserPrincipal actor) {
        return CEO_ROLES.contains(actor.role())
            && DealLifecycle.ACTIVE.equals(s.lifecycle())
            && s.closeConfirmedAt() != null
            && closeReady(s);
    }

    /**
     * The delivery half of the manual {@link #close} gate: the customer must actually
     * have the goods.
     *
     * GOODS_RECEIVED with no delivery records does NOT count: legacy tickets close through
     * the {@code legacyOk} branch (status=DOCUMENT_ISSUED), which never consults this
     * predicate, and for modern dual-track deals (status=QUOTATION_ISSUED) GOODS_RECEIVED means
     * the goods reached GLR's own warehouse (S17); the customer has received nothing.
     * A fully-paid deal in that state must not be closeable to COMPLETED with zero delivered
     * units.
     *
     * Aligned with {@link #maybeAdvanceClosedPaid}, so the manual and automatic
     * paths agree on what "delivered" means.
     */
    private boolean deliveryGateComplete(TicketSummaryDto s) {
        return FulfilmentStatus.FULLY_DELIVERED.equals(s.fulfillmentStatus());
    }

    /**
     * Advance to CLOSED_PAID only when BOTH gates are satisfied — payment is fully
     * paid AND the goods have actually been delivered to the customer
     * (FULLY_DELIVERED). CLOSED_PAID (S20) must not be reachable on payment alone
     * while goods are still undelivered.
     *
     * This matches {@link #deliveryGateComplete} (used by the manual
     * {@link #close}): both require FULLY_DELIVERED.
     * {@code paymentFullyPaid} is passed explicitly because
     * the in-hand summary at the payment call sites was loaded before the FULLY_PAID
     * write in the same transaction; fulfilment status is read live from s.
     */
    private void maybeAdvanceClosedPaid(TicketSummaryDto s, boolean paymentFullyPaid, UserPrincipal actor) {
        if (paymentFullyPaid && FulfilmentStatus.FULLY_DELIVERED.equals(s.fulfillmentStatus())) {
            autoAdvanceStage(s, DealStage.CLOSED_PAID, actor);
        }
    }

    private boolean canCancel(TicketSummaryDto s, UserPrincipal actor) {
        return ownsDealOrHolder(s, actor)
            && !TicketStatus.CLOSED.equals(s.status())
            && !TicketStatus.CANCELLED.equals(s.status());
    }

    private boolean canEditItems(TicketSummaryDto s, UserPrincipal actor) {
        return ownsDeal(s, actor)
            && Set.of(TicketStatus.DRAFT, TicketStatus.SUBMITTED, TicketStatus.IN_REVIEW,
                      TicketStatus.PRICE_PROPOSED).contains(s.status());
    }

    // canSetStage(s, targetStage, actor) — a try/catch around requireStageWriteAccess — is gone. stageDecisions
    // runs the full gate chain by the same try/catch technique and addStageActions now reads it.

    /** {@link #requireTicket} under the deal's row lock, for a writer that acts on what it reads. */
    private TicketDto requireTicketLocked(long id) {
        tickets.lockTicketForUpdate(id);
        return requireTicket(id);
    }

    private TicketDto requireTicket(long id) {
        return tickets.findById(id)
            .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "ไม่พบงานนี้"));
    }

    private TicketSummaryDto loadAndVerifyStatus(long ticketId, String expectedStatus) {
        TicketSummaryDto s = requireTicket(ticketId).summary();
        if (!expectedStatus.equals(s.status())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "ต้องการสถานะ '" + expectedStatus + "' แต่งานนี้อยู่ในสถานะ '" + s.status() + "'");
        }
        return s;
    }

    /** The clock the return-date check reads; the system clock in the app. Tests fix it to an instant at which the
     * Bangkok and UTC calendar dates differ (00:00–06:59 Bangkok). */
    private java.time.Clock clock = java.time.Clock.systemUTC();

    void useClock(java.time.Clock clock) {
        this.clock = clock;
    }

    /** Today on the Asia/Bangkok calendar, from {@link #clock}. */
    private LocalDate bangkokToday() {
        return LocalDate.ofInstant(clock.instant(), java.time.ZoneId.of("Asia/Bangkok"));
    }

    /** {@link #get}'s import refusal: import reads its own projected deal page, never the whole deal. */
    private void refuseImportWholeDealRead(UserPrincipal actor) {
        if (IMPORT_ROLES.contains(actor.role())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    /** วันที่จะกลับมาดู may be today or later on the Asia/Bangkok calendar (QuietRule#returningSql reads the same
     * date) — whatever zone the clock carries; null means "no date". */
    private void requireReturnDateNotPast(LocalDate pauseReturnOn) {
        LocalDate bangkokToday = LocalDate.ofInstant(clock.instant(), java.time.ZoneId.of("Asia/Bangkok"));
        if (pauseReturnOn != null && pauseReturnOn.isBefore(bangkokToday)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "วันที่จะกลับมาดูต้องเป็นวันนี้หรือหลังจากนี้");
        }
    }

    /**
     * Fix round 1, ruling 5: the date-only change of an already-paused deal (hold on ON_HOLD, dormant on DORMANT).
     * Writes the new date (or none) and records it as a POLICY_CHANGED event with the note — no lifecycle change, no
     * notification, no second pause event. The caller has already run the pause's permission check.
     */
    private TicketDto changePauseReturnOn(TicketSummaryDto s, String note, LocalDate pauseReturnOn, UserPrincipal actor) {
        requireReturnDateNotPast(pauseReturnOn);
        tickets.updatePauseReturnOn(s.id(), pauseReturnOn);
        tickets.addEvent(s.id(), actor.id(), actor.name(), TicketEventKind.POLICY_CHANGED, s.salesStage(), s.salesStage(),
            "pause_return_on → " + (pauseReturnOn == null ? "ไม่ระบุ" : pauseReturnOn.toString()) + noteSuffix(note));
        return requireTicket(s.id());
    }

    private void requireActive(TicketSummaryDto summary) {
        if (!DealLifecycle.ACTIVE.equals(summary.lifecycle())) {
            throw new ApiException(HttpStatus.CONFLICT,
                "งานไม่ได้อยู่ในสถานะ ACTIVE (" + summary.lifecycle() + ") จึงแก้ไขขั้นตอนนี้ไม่ได้");
        }
    }

    private void requireOwner(TicketSummaryDto summary, UserPrincipal actor) {
        if (!ownsDealOrHolder(summary, actor)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private boolean isMoneyRecorder(UserPrincipal actor) {
        return MoneyRecorder.is(actor, tickets::holdsTaxInvoiceGrant);
    }

    /** Role gate for the money paths; a grant holder gets account's list scope too (account's own is requireAccountScope). */
    private void requireMoneyRecorder(long ticketId, UserPrincipal actor) {
        if (!isMoneyRecorder(actor) || !"account".equals(actor.role()) && !tickets.isInAccountScope(ticketId)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private void requireRole(UserPrincipal actor, Set<String> allowed) {
        // a MANAGE_ALL_SALES_DOCUMENTS holder (sales / sales_manager only, see the grant read) acts as the sales owner
        if (!allowed.contains(actor.role()) && !(allowed.contains("sales") && employeeAuth.canManageAllSalesDocuments(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }

    private boolean canDealOwnership(TicketSummaryDto s, UserPrincipal actor) {
        String role = actor.role();
        boolean isOwner = ownsDeal(s, actor);
        return isOwner || "sales_manager".equals(role) || "ceo".equals(role);
    }
}
