package th.co.glr.hr.salarydocument;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public final class SalaryDocumentDtos {
    private SalaryDocumentDtos() {}

    /** One paid payroll month of one employee. {@code month} is ISO "YYYY-MM". */
    public record PaidMonth(long periodId, String month) {}

    /** Shown to HR and CEO only, so they see whose signature the documents will carry. */
    public record Signer(String nameTh, String titleTh, String signatureDataUrl) {}

    /** {@code signer} is null on the self service route. Newest month first. */
    public record PaidMonthsResponse(long employeeId, List<PaidMonth> months, Signer signer) {}

    record CertificateRow(
        boolean active, String titleTh, String titleEn, String firstNameTh, String lastNameTh,
        String firstNameEn, String lastNameEn, String positionTh, String positionEn, String divisionCode, String divisionTh,
        BigDecimal baseSalary, String payType, LocalDate payrollMonth, LocalDate hireDate) {}

    record NoticeSubject(String employeeCode, String titleTh, String firstNameTh, String lastNameTh,
                         String divisionTh, LocalDate payrollMonth) {}
}
