package th.co.glr.hr.importtreasury;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import th.co.glr.hr.attachment.FileAttachmentBlobRepository;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFileDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.InvoiceChange;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.SupplierInvoiceDto;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Spec 0016 T1 and T2: import writes, the CEO and accounting read, every other role is refused (AC-1 to AC-10, AC-17). */
class ImportTreasuryFactoryFileIntegrationTest extends AbstractPostgresIntegrationTest {
    private ImportTreasuryService service;
    private long factoryId;
    private UserPrincipal importer;
    private final List<String> mails = new ArrayList<>();

    @BeforeEach
    void wire() {
        service = transactional(new ImportTreasuryService(new ImportTreasuryRepository(jdbc),
            new FileStorageService("/tmp/glr-import-treasury-test-uploads"), new FileAttachmentBlobRepository(jdbc)));
        factoryId = jdbc.queryForObject("INSERT INTO price_catalog.factories (name, country, default_currency)"
            + " VALUES ('Test Factory', 'IT', 'EUR') RETURNING factory_id", Map.of(), Long.class);
        importer = actor(employee("TRS01"), "import");
    }

    @Test
    void importUploadsReplacesAndRemoves_ceoAndAccountReadOnly_othersRefused() {
        FactoryFileDto first = service.upload(factoryId, "PRICE_LIST", file("prices-a.xlsx"), "ก่อน", LocalDate.of(2026, 1, 1), importer);
        FactoryFileDto second = service.upload(factoryId, "PRICE_LIST", file("prices-b.pdf"), null, null, importer);
        service.upload(factoryId, "CONDITIONS", file("terms.docx"), null, null, importer);

        UserPrincipal ceo = actor(importer.id(), "ceo");
        FactoryDto row = service.factories(ceo).stream().filter(f -> f.id() == factoryId).findFirst().orElseThrow();
        assertThat(row.priceList().id()).isEqualTo(second.id());
        assertThat(row.conditions().fileName()).isEqualTo("terms.docx");
        assertThat(service.files(factoryId, actor(importer.id(), "account"))).extracting(FactoryFileDto::id)
            .containsExactly(row.conditions().id(), second.id(), first.id()).hasSize(3);
        assertThat(service.content(service.location(second.id(), ceo))).isNotEmpty();

        service.remove(second.id(), importer);
        assertThat(service.factories(ceo).stream().filter(f -> f.id() == factoryId).findFirst().orElseThrow().priceList().id())
            .isEqualTo(first.id());
        assertThat(jdbc.queryForObject("SELECT removed_by FROM sales.factory_file WHERE factory_file_id = :id",
            Map.of("id", second.id()), Long.class)).isEqualTo(importer.id());

        for (String role : List.of("ceo", "account")) {
            UserPrincipal reader = actor(importer.id(), role);
            assertRefused(() -> service.upload(factoryId, "PRICE_LIST", file("x.pdf"), null, null, reader));
            assertRefused(() -> service.remove(first.id(), reader));
        }
        for (String role : List.of("sales", "warehouse", "qc", "hr", "employee", "sales_manager")) {
            UserPrincipal other = actor(importer.id(), role);
            assertRefused(() -> service.factories(other));
            assertRefused(() -> service.files(factoryId, other));
            assertRefused(() -> service.location(first.id(), other));
            assertRefused(() -> service.summary(other));
        }
        assertThatThrownBy(() -> service.upload(factoryId, "PRICE_LIST", file("virus.exe"), null, null, importer))
            .isInstanceOf(ApiException.class).extracting(e -> ((ApiException) e).getStatus()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    @Test
    void supplierInvoice_dueFromCreditDays_duplicateRefused_paidUndoCancel_summary_rolesChecked() {
        UserPrincipal ceo = actor(importer.id(), "ceo");
        UserPrincipal sales = actor(importer.id(), "sales");
        assertThat(service.setCreditDays(factoryId, 60, importer).creditDays()).isEqualTo(60);
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.setCreditDays(factoryId, 366, importer));

        LocalDate today = LocalDate.now(ZoneId.of("Asia/Bangkok"));
        SupplierInvoiceDto inv = service.createInvoice(factoryId, " INV-1 ", LocalDate.of(2026, 10, 1), new BigDecimal("1000.005"),
            "usd", null, null, null, file("inv.pdf"), importer);
        assertThat(inv.dueDate()).isEqualTo(LocalDate.of(2026, 11, 30));
        assertThat(inv.creditDays()).isEqualTo(60);
        assertThat(inv.amount()).isEqualByComparingTo("1000.01");
        assertThat(inv.currency()).isEqualTo("USD");
        assertThat(inv.hasFile()).isTrue();
        assertThat(service.content(service.invoiceFile(inv.id(), ceo))).isNotEmpty();
        assertStatus(HttpStatus.CONFLICT, () -> service.createInvoice(factoryId, "inv-1", LocalDate.of(2026, 10, 2),
            BigDecimal.ONE, "USD", null, null, null, null, importer));

        long noCredit = jdbc.queryForObject("INSERT INTO price_catalog.factories (name, country, default_currency)"
            + " VALUES ('No Credit', 'IT', 'EUR') RETURNING factory_id", Map.of(), Long.class);
        assertStatus(HttpStatus.BAD_REQUEST, () -> service.createInvoice(noCredit, "A", today, BigDecimal.ONE, "EUR", null, null, null, null, importer));
        SupplierInvoiceDto soon = service.createInvoice(factoryId, "INV-2", today, new BigDecimal("50"), "EUR", null, today.plusDays(2), null, null, importer);
        assertThat(service.changeInvoice(soon.id(), new InvoiceChange(null, null, today.minusDays(1), null, null, null, null, null, null), importer).dueDate())
            .isEqualTo(today.plusDays(2)); // a hand set due date is kept
        service.changeInvoice(soon.id(), new InvoiceChange(null, null, null, null, null, null, today.plusDays(1), "x", null), importer);

        assertThat(service.invoices(null, null, ceo)).extracting(SupplierInvoiceDto::id).containsExactly(inv.id(), soon.id());
        Map<?, ?> card = (Map<?, ?>) service.summary(actor(importer.id(), "account")).get("factoryPayments");
        assertThat(card.get("count")).isEqualTo(2);
        assertThat(card.get("overdueCount")).isEqualTo(1);
        assertThat(card.get("nextDueDate")).isEqualTo(LocalDate.of(2026, 11, 30));
        assertThat(card.get("totals")).isEqualTo(List.of(Map.of("currency", "EUR", "amount", new BigDecimal("50.00")),
            Map.of("currency", "USD", "amount", new BigDecimal("1000.01"))));

        assertStatus(HttpStatus.BAD_REQUEST, () -> service.markPaid(soon.id(), today.plusDays(1), importer));
        assertThat(service.markPaid(soon.id(), today, importer).status()).isEqualTo("PAID");
        assertStatus(HttpStatus.CONFLICT, () -> service.markPaid(soon.id(), today, importer));
        assertStatus(HttpStatus.CONFLICT, () -> service.cancelInvoice(soon.id(), "ผิด", importer));
        assertThat(service.invoices("PAID", null, ceo)).extracting(SupplierInvoiceDto::id).containsExactly(soon.id());
        assertThat(((Map<?, ?>) service.summary(importer).get("factoryPayments")).get("count")).isEqualTo(1);
        assertThat(service.undoPaid(soon.id(), importer).status()).isEqualTo("OPEN");
        assertStatus(HttpStatus.CONFLICT, () -> service.undoPaid(soon.id(), importer));

        assertStatus(HttpStatus.BAD_REQUEST, () -> service.cancelInvoice(soon.id(), "  ", importer));
        assertThat(service.cancelInvoice(soon.id(), "ซ้ำ", importer).status()).isEqualTo("CANCELLED");
        assertStatus(HttpStatus.CONFLICT, () -> service.cancelInvoice(soon.id(), "ซ้ำ", importer));
        assertThat(service.createInvoice(factoryId, "INV-2", today, BigDecimal.TEN, "EUR", null, today, null, null, importer).status()).isEqualTo("OPEN");
        assertThat(service.invoices("ALL", factoryId, ceo)).hasSize(3);

        assertStatus(HttpStatus.FORBIDDEN, () -> service.invoices(null, null, sales));
        assertStatus(HttpStatus.FORBIDDEN, () -> service.invoiceFile(inv.id(), sales));
        for (String role : List.of("ceo", "account")) {
            UserPrincipal reader = actor(importer.id(), role);
            assertStatus(HttpStatus.FORBIDDEN, () -> service.createInvoice(factoryId, "Z", today, BigDecimal.ONE, "USD", null, today, null, null, reader));
            assertStatus(HttpStatus.FORBIDDEN, () -> service.markPaid(inv.id(), today, reader));
            assertStatus(HttpStatus.FORBIDDEN, () -> service.cancelInvoice(inv.id(), "x", reader));
            assertStatus(HttpStatus.FORBIDDEN, () -> service.setCreditDays(factoryId, 1, reader));
        }
    }

    @Test
    void reminder_threeDaysBefore_oncePerDueDate_oneBellAndOneMailPerImportEmployee() {
        long division = jdbc.queryForObject("INSERT INTO hr.division (source_code, name_th, is_active) VALUES ('PCIM', 'นำเข้า', TRUE)"
            + " RETURNING division_id", Map.of(), Long.class);
        jdbc.update("UPDATE hr.employee SET division_id = :d WHERE employee_id = :e", Map.of("d", division, "e", importer.id()));
        long second = employee("TRS02");
        jdbc.update("UPDATE hr.employee SET division_id = :d WHERE employee_id = :e", Map.of("d", division, "e", second));
        LocalDate today = LocalDate.of(2026, 11, 27);
        SupplierInvoiceDto inv = service.createInvoice(factoryId, "INV-9", LocalDate.of(2026, 10, 1), new BigDecimal("1200"), "USD",
            null, LocalDate.of(2026, 11, 30), null, null, importer);
        TreasuryReminderJob job = transactional(new TreasuryReminderJob(new ImportTreasuryRepository(jdbc),
            new NotificationRepository(jdbc, new SalesNotificationMailer() {
                @Override public void emailForRole(String role, List<Long> ids, String title, String message, String link) {
                    mails.add(role + "|" + message);
                }
                @Override public void emailForEmployee(long id, String title, String message, String link) {
                    mails.add("employee|" + message);
                }
            })));

        job.remind(today.minusDays(1));
        job.remind(today);
        job.remind(today);
        assertThat(count("SUPPLIER_INVOICE_DUE")).isEqualTo(2);
        assertThat(mails).hasSize(2).allMatch(m -> m.startsWith("employee|")).first().asString().contains("INV-9").contains("1,200.00 USD").contains("30/11/2569");

        service.changeInvoice(inv.id(), new InvoiceChange(null, null, null, null, null, null, LocalDate.of(2026, 12, 5), null, null), importer);
        job.remind(today);
        job.remind(LocalDate.of(2026, 12, 2));
        assertThat(count("SUPPLIER_INVOICE_DUE")).isEqualTo(4);
        assertThat(mails).hasSize(4);
    }

    private int count(String type) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM hr.notification WHERE type = :t", Map.of("t", type), Integer.class);
    }

    private static void assertStatus(HttpStatus status, Runnable call) {
        assertThatThrownBy(call::run).isInstanceOf(ApiException.class)
            .extracting(e -> ((ApiException) e).getStatus()).isEqualTo(status);
    }

    private static void assertRefused(Runnable call) {
        assertThatThrownBy(call::run).isInstanceOf(ApiException.class)
            .extracting(e -> ((ApiException) e).getStatus()).isEqualTo(HttpStatus.FORBIDDEN);
    }

    private static MockMultipartFile file(String name) {
        return new MockMultipartFile("file", name, "application/octet-stream", "made up bytes".getBytes());
    }

    private long employee(String code) {
        return jdbc.queryForObject("INSERT INTO hr.employee (employee_code, first_name_th, last_name_th)"
            + " VALUES (:c, 'ทดสอบ', 'นำเข้า') RETURNING employee_id", Map.of("c", code), Long.class);
    }

    private static UserPrincipal actor(long id, String role) {
        return new UserPrincipal(id, role + "@example.test", role, role, id, true, LocalDate.of(2026, 1, 1), false, null, false);
    }
}
