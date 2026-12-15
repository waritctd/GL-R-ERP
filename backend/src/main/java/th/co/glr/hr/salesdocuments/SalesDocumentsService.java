package th.co.glr.hr.salesdocuments;

import java.time.LocalDate;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.salesdocuments.SalesDocumentsDtos.Money;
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

    /** การรับเงิน (request #136). {@code docType} QT|AI|IV and {@code status} AWAITING_NUMBER|AWAITING_MONEY|COMPLETE, blank = all. */
    public Money money(LocalDate from, LocalDate to, String q, String docType, String status, UserPrincipal actor) {
        require(actor);
        return repository.money(from, to, q, oneOf(docType, "QT", "AI", "IV"), oneOf(status, "AWAITING_NUMBER", "AWAITING_MONEY", "COMPLETE"),
            SalesDocumentsRepository.LIMIT);
    }

    /** The same filters as {@link #money}, every row, as an .xlsx. */
    public byte[] moneyExport(LocalDate from, LocalDate to, String q, String docType, String status, UserPrincipal actor) {
        require(actor);
        return MoneyListExporter.write(repository.money(from, to, q, oneOf(docType, "QT", "AI", "IV"),
            oneOf(status, "AWAITING_NUMBER", "AWAITING_MONEY", "COMPLETE"), null).rows());
    }

    private static String oneOf(String value, String... allowed) {
        if (value == null || value.isBlank()) {
            return null;
        }
        if (!Set.of(allowed).contains(value)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "ตัวกรองไม่ถูกต้อง");
        }
        return value;
    }

    private void require(UserPrincipal actor) {
        if (actor == null || !(ROLES.contains(actor.role()) || employees.canManageAllSalesDocuments(actor))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
    }
}
