package th.co.glr.hr.salarydocument;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.YearMonth;

public record SalaryCertificateData(String lang, String fullName, String position, BigDecimal salary, YearMonth month,
                                    boolean latest, boolean commission, LocalDate issuedOn,
                                    /** Start date, or null when none is on file: the letter then leaves the clause out. */
                                    LocalDate hireDate) {}
