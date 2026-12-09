package th.co.glr.hr.salesdocuments;

import java.time.LocalDate;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.Received;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.TaxInvoices;

/** The การเงิน lists inside เอกสารขาย (spec 0015 S8): read only, for account, the CEO and holders of
 * MANAGE_ALL_SALES_DOCUMENTS (Sales Support). Everyone else, an ordinary rep, import and the warehouse included, is refused. */
@Service
public class SalesDocumentsService {
    private static final Set<String> ROLES = Set.of("account", "ceo");

    private final SalesDocumentsRepository repository;
    private final EmployeeAuthRepository employees;

    public SalesDocumentsService(SalesDocumentsRepository repository, EmployeeAuthRepository employees) {
        this.repository = repository;
        this.employees = employees;
    }

    public TaxInvoices taxInvoices(LocalDate from, LocalDate to, String q, UserPrincipal actor) {
        require(actor);
        return new TaxInvoices(repository.taxInvoices(from, to, q));
    }

    public Received received(LocalDate from, LocalDate to, String q, String express, UserPrincipal actor) {
        require(actor);
        if (express != null && !express.isBlank() && !Set.of("done", "pending").contains(express)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ตัวกรอง Express ไม่ถูกต้อง");
        }
        return new Received(repository.received(from, to, q, express));
    }

    private void require(UserPrincipal actor) {
        if (actor == null || !(ROLES.contains(actor.role()) || employees.canManageAllSalesDocuments(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }
}
