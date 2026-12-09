package th.co.glr.hr.importtreasury;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.LocalDate;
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
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/** Spec 0016 T1: import writes, the CEO and accounting read, every other role is refused (AC-1 to AC-4). */
class ImportTreasuryFactoryFileIntegrationTest extends AbstractPostgresIntegrationTest {
    private ImportTreasuryService service;
    private long factoryId;
    private UserPrincipal importer;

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
