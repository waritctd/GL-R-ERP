package th.co.glr.hr.feedback;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockMultipartFile;
import th.co.glr.hr.activity.ActivityLogRepository;
import th.co.glr.hr.activity.ActivityLogService;
import th.co.glr.hr.attachment.FileStorageService;
import th.co.glr.hr.auth.EmployeeAuthRepository;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.brand.BrandAssets;
import th.co.glr.hr.common.ApiException;
import th.co.glr.hr.feedback.FeedbackDtos.DecisionRequest;
import th.co.glr.hr.feedback.FeedbackDtos.FeedbackDto;
import th.co.glr.hr.feedback.FeedbackDtos.FeedbackFile;
import th.co.glr.hr.feedback.FeedbackDtos.SubmitRequest;
import th.co.glr.hr.feedback.FeedbackDtos.UpdateRequest;
import th.co.glr.hr.mail.Mailer;
import th.co.glr.hr.notification.NotificationDto;
import th.co.glr.hr.notification.NotificationEmailService;
import th.co.glr.hr.notification.NotificationRepository;
import th.co.glr.hr.notification.NotificationService;
import th.co.glr.hr.notification.SalesNotificationMailer;
import th.co.glr.hr.support.AbstractPostgresIntegrationTest;

/**
 * "แจ้งปัญหา / ขอฟีเจอร์" through the REAL FeedbackService, repositories and a real Postgres. Wrong-way-round first:
 * who may NOT list / decide / update, what a bad submit must NOT write, what a second decision must NOT change.
 *
 * <p>Admin is the live {@code hr.employee.is_admin} capability (same as the activity log), never a role: the fixtures
 * give the admin the plain {@code employee} role and give ceo / hr no admin flag, so a role-based gate goes red.
 * The service is wrapped in a real transactional proxy ({@code transactional(...)}) so mail-after-commit is real.
 */
class FeedbackServiceIntegrationTest extends AbstractPostgresIntegrationTest {
    private static final String LINK = "/whats-new?tab=feedback";
    private static final String DETAILS = "กดพิมพ์ใบเสนอราคาแล้ว PDF ตัดบรรทัดสุดท้าย";

    @TempDir
    Path uploads;

    private Mailer mailer;
    private FeedbackService service;

    private long rep;
    private long otherRep;
    private long admin;
    private long inactiveAdmin;
    private long ceo;
    private long hr;

    @BeforeEach
    void wire() {
        mailer = mock(Mailer.class);
        NotificationEmailService emailService =
            new NotificationEmailService(mailer, new BrandAssets(), "", "", "https://glr-hub.com");
        NotificationService notifications = new NotificationService(
            new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP), emailService);
        service = transactional(new FeedbackService(
            new FeedbackRepository(jdbc), new EmployeeAuthRepository(jdbc), notifications,
            new FileStorageService(uploads.toString()), ""));

        long sales = division("SA", "ฝ่ายขาย");
        long accounting = division("AC", "ฝ่ายบัญชี");
        rep = employee("FB-REP-1", sales, "rep@glr.co.th", false, true);
        otherRep = employee("FB-REP-2", accounting, "rep2@glr.co.th", false, true);
        admin = employee("FB-ADM-1", accounting, "admin@glr.co.th", true, true);
        inactiveAdmin = employee("FB-ADM-2", accounting, "gone@glr.co.th", true, false);
        ceo = employee("FB-CEO-1", sales, "ceo@glr.co.th", false, true);
        hr = employee("FB-HR-1", accounting, "hr@glr.co.th", false, true);
    }

    // ── Reads: own-only, admin-only ─────────────────────────────────────────────────────────────────────────

    @Test
    void listMineReturnsOnlyTheCallersOwnSubmissions_newestFirst() {
        FeedbackDto first = service.submit(principal(rep, "sales"), submit("BUG", "QUOTATIONS", DETAILS, null, null));
        FeedbackDto second = service.submit(principal(rep, "sales"), submit("FEATURE", "CATALOG", DETAILS, null, null));
        service.submit(principal(otherRep, "account"), submit("BUG", "LEAVE", DETAILS, null, null));

        assertThat(service.listMine(principal(rep, "sales"))).extracting(FeedbackDto::id)
            .containsExactly(second.id(), first.id());
        assertThat(service.listMine(principal(otherRep, "account"))).hasSize(1)
            .allSatisfy(f -> assertThat(f.reporterEmployeeId()).isEqualTo(otherRep));
        assertThat(service.listMine(principal(ceo, "ceo"))).isEmpty();
        // Even the admin's "mine" is only their own.
        assertThat(service.listMine(principal(admin, "employee"))).isEmpty();
    }

    @Test
    void listAllIsAdminOnly_noRoleGrantsIt() {
        service.submit(principal(rep, "sales"), submit("BUG", "QUOTATIONS", DETAILS, null, null));
        service.submit(principal(otherRep, "account"), submit("BUG", "LEAVE", DETAILS, null, null));

        for (UserPrincipal denied : List.of(principal(rep, "sales"), principal(ceo, "ceo"), principal(hr, "hr"),
            principal(inactiveAdmin, "employee"))) {
            assertThatThrownBy(() -> service.listAll(denied))
                .as(denied.role())
                .isInstanceOf(ApiException.class)
                .hasFieldOrPropertyWithValue("status", HttpStatus.FORBIDDEN);
        }
        assertThat(service.listAll(principal(admin, "employee"))).hasSize(2);
    }

    @Test
    void anErrorReportIsLinkedOnlyToItsOwnReportersRequest_andTheAdminLogPointsBack() {
        long event = jdbc.queryForObject("""
            INSERT INTO hr.app_event (kind, level, message, employee_id) VALUES ('UI', 'ERROR', 'ทดสอบ', :id) RETURNING id
            """, Map.of("id", rep), Long.class);
        SubmitRequest withReport = new SubmitRequest("BUG", "DEALS", DETAILS, null, null, "/tickets/1", "Chrome", "390x844", event);

        assertThat(service.submit(principal(otherRep, "account"), withReport).errorEventId()).isNull();
        FeedbackDto own = service.submit(principal(rep, "sales"), withReport);

        assertThat(own.errorEventId()).isEqualTo(event);
        ActivityLogService log = new ActivityLogService(new ActivityLogRepository(jdbc));
        assertThat(log.appEvents(principal(admin, "employee"), null, null, "UI", null)).singleElement().satisfies(row -> {
            assertThat(row.feedbackId()).isEqualTo(own.id());
            assertThat(row.employeeCode()).isEqualTo("FB-REP-1");
        });
        // The 90 day cleanup removes the event and keeps the request.
        jdbc.update("DELETE FROM hr.app_event WHERE id = :id", Map.of("id", event));
        assertThat(service.listMine(principal(rep, "sales"))).singleElement()
            .satisfies(request -> assertThat(request.errorEventId()).isNull());
    }

    // ── Decide: accept / deny ───────────────────────────────────────────────────────────────────────────────

    @Test
    void acceptWithEtaRecordsDecisionAndTellsTheReporterByBellAndEmail() {
        long id = pending();
        clearInvocations(mailer);

        FeedbackDto accepted = service.decide(principal(admin, "employee"), id,
            new DecisionRequest("ACCEPT", LocalDate.of(2026, 12, 5), null, null));

        assertThat(accepted.status()).isEqualTo("ACCEPTED");
        assertThat(accepted.eta()).isEqualTo(LocalDate.of(2026, 12, 5));
        assertThat(decidedBy(id)).isEqualTo(admin);
        List<NotificationDto> bells = feedbackBells(rep);
        assertThat(bells).hasSize(1);
        assertThat(bells.get(0).type()).isEqualTo("FEEDBACK_DECIDED");
        assertThat(bells.get(0).link()).isEqualTo(LINK);
        // Thai Buddhist-era date, never ISO.
        assertThat(bells.get(0).message()).contains("5 ธันวาคม 2569").doesNotContain("2026-12-05");
        // รับเรื่อง is emailed to the reporter, and to nobody else.
        ArgumentCaptor<String> to = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> text = ArgumentCaptor.forClass(String.class);
        verify(mailer, times(1)).sendHtml(to.capture(), anyString(), anyString(), text.capture(), anyList());
        assertThat(to.getValue()).isEqualTo("rep@glr.co.th");
        // Detailed: which request (number, kind, page), its status, the date, and the reporter's own words back.
        assertThat(text.getValue()).contains("#" + id).contains("แจ้งปัญหา").contains("ใบเสนอราคา")
            .contains("รับเรื่อง").contains("5 ธันวาคม 2569").contains(DETAILS).doesNotContain("ACCEPTED");
        // The bell stays one short line: the reporter's own text is for the email only.
        assertThat(bells.get(0).message()).doesNotContain(DETAILS);
        assertThat(feedbackBells(otherRep)).isEmpty();
    }

    @Test
    void silentAcceptAndSilentReleaseNotifyNobody() {
        long id = pending();
        clearInvocations(mailer);

        service.decide(principal(admin, "employee"), id, new DecisionRequest("ACCEPT", LocalDate.of(2026, 12, 5), null, true));
        FeedbackDto released = service.update(principal(admin, "employee"), id, new UpdateRequest("RELEASED", null, true));

        assertThat(released.status()).isEqualTo("RELEASED");
        assertThat(feedbackBells(rep)).isEmpty();
        verify(mailer, never()).sendHtml(anyString(), anyString(), anyString(), anyString(), anyList());
    }

    @Test
    void nonAdminsCanNotDecide_includingCeoHrAndTheReporter_andNothingChanges() {
        long id = pending();
        long before = bellCount(rep);

        for (UserPrincipal denied : List.of(principal(rep, "sales"), principal(ceo, "ceo"), principal(hr, "hr"))) {
            assertThatThrownBy(() -> service.decide(denied, id, new DecisionRequest("ACCEPT", LocalDate.of(2026, 12, 5), null, null)))
                .as(denied.role())
                .hasFieldOrPropertyWithValue("status", HttpStatus.FORBIDDEN);
            assertThatThrownBy(() -> service.decide(denied, id, new DecisionRequest("DENY", null, "ไม่รับเรื่องนี้", null)))
                .as(denied.role())
                .hasFieldOrPropertyWithValue("status", HttpStatus.FORBIDDEN);
        }
        assertThat(statusOf(id)).isEqualTo("PENDING");
        assertThat(bellCount(rep)).isEqualTo(before);
    }

    @Test
    void submittedBccGoesOnExactlyOneAdminEmail() {
        employee("FB-ADM-3", division("AC3", "ฝ่ายบัญชี 3"), "admin3@glr.co.th", true, true);
        FeedbackService withBcc = transactional(new FeedbackService(
            new FeedbackRepository(jdbc), new EmployeeAuthRepository(jdbc),
            new NotificationService(new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP),
                new NotificationEmailService(mailer, new BrandAssets(), "", "", "https://glr-hub.com")),
            new FileStorageService(uploads.toString()), "dev@example.com, "));
        clearInvocations(mailer);

        withBcc.submit(principal(rep, "sales"), submit("BUG", "QUOTATIONS", DETAILS, null, null));

        ArgumentCaptor<Mailer.OutgoingEmail> sent = ArgumentCaptor.forClass(Mailer.OutgoingEmail.class);
        verify(mailer, times(1)).send(sent.capture());
        assertThat(sent.getValue().bcc()).containsExactly("dev@example.com");
        // The other active admin gets the plain mail, no BCC.
        verify(mailer, times(1)).sendHtml(anyString(), anyString(), anyString(), anyString(), anyList());
    }

    // ── Several requesters ──────────────────────────────────────────────────────────────────────────────────

    @Test
    void adminSetsRequesters_theyShareTheRequestAndAllGetTheNotification_reporterStays() {
        long id = pending();
        UserPrincipal adminUser = principal(admin, "employee");

        FeedbackDto set = service.setRequesters(adminUser, id, new FeedbackDtos.RequestersRequest(List.of(otherRep)));

        // The reporter is silently kept and listed first; adding people notifies nobody.
        assertThat(set.requesters()).extracting(FeedbackDtos.Requester::employeeId).containsExactly(rep, otherRep);
        assertThat(service.listMine(principal(otherRep, "account"))).extracting(FeedbackDto::id).containsExactly(id);
        assertThat(bellCount(otherRep)).isZero();
        clearInvocations(mailer);

        service.decide(adminUser, id, new DecisionRequest("ACCEPT", LocalDate.of(2026, 12, 5), null, null));

        assertThat(bellCount(rep)).isEqualTo(1);
        assertThat(bellCount(otherRep)).isEqualTo(1);
        verify(mailer, times(2)).sendHtml(anyString(), anyString(), anyString(), anyString(), anyList());

        // Removing everyone else leaves just the reporter.
        assertThat(service.setRequesters(adminUser, id, new FeedbackDtos.RequestersRequest(List.of())).requesters())
            .extracting(FeedbackDtos.Requester::employeeId).containsExactly(rep);
        assertThat(service.listMine(principal(otherRep, "account"))).isEmpty();
    }

    @Test
    void requestersAndPeopleAreAdminOnly_andAnInactiveOrUnknownPersonIs400() {
        long id = pending();
        for (UserPrincipal denied : List.of(principal(rep, "sales"), principal(ceo, "ceo"))) {
            assertThatThrownBy(() -> service.setRequesters(denied, id, new FeedbackDtos.RequestersRequest(List.of(otherRep))))
                .hasFieldOrPropertyWithValue("status", HttpStatus.FORBIDDEN);
            assertThatThrownBy(() -> service.people(denied))
                .hasFieldOrPropertyWithValue("status", HttpStatus.FORBIDDEN);
        }
        UserPrincipal adminUser = principal(admin, "employee");
        assertThatThrownBy(() -> service.setRequesters(adminUser, id, new FeedbackDtos.RequestersRequest(List.of(inactiveAdmin))))
            .hasFieldOrPropertyWithValue("status", HttpStatus.BAD_REQUEST);
        assertThatThrownBy(() -> service.setRequesters(adminUser, id + 999, new FeedbackDtos.RequestersRequest(List.of())))
            .hasFieldOrPropertyWithValue("status", HttpStatus.NOT_FOUND);
        assertThat(service.people(adminUser)).extracting(FeedbackDtos.Person::employeeId)
            .contains(rep, otherRep, admin).doesNotContain(inactiveAdmin);
        assertThat(service.listAll(adminUser)).allSatisfy(f -> assertThat(f.requesters()).hasSize(1));

        // A reporter who has since left must not block edits.
        service.setRequesters(adminUser, id, new FeedbackDtos.RequestersRequest(List.of(otherRep)));
        jdbc.update("UPDATE hr.employee SET is_active = false WHERE employee_id IN (:a, :b)", Map.of("a", rep, "b", otherRep));
        assertThat(service.setRequesters(adminUser, id, new FeedbackDtos.RequestersRequest(List.of(otherRep, ceo))).requesters())
            .extracting(FeedbackDtos.Requester::employeeId).containsExactly(rep, otherRep, ceo);
    }

    // ── Files (spec 0035) ───────────────────────────────────────────────────────────────────────────────────

    @Test
    void reporterAddsAPhotoAndAPdf_bothListedAndOpenable_andTheTypeComesFromTheBytes() throws Exception {
        long id = pending();
        UserPrincipal reporter = principal(rep, "sales");

        // The browser says "text/plain" and the name says .txt: the first bytes decide.
        FeedbackFile photo = service.addFile(reporter, id, upload("../../หน้าจอ\u0007.txt", "text/plain", JPEG), null);
        FeedbackFile pdf = service.addFile(reporter, id, upload("ขั้นตอน.pdf", "application/pdf", PDF), null);

        assertThat(photo.mimeType()).isEqualTo("image/jpeg");
        assertThat(photo.fileName()).isEqualTo("หน้าจอ.txt");
        assertThat(service.listMine(reporter).get(0).files()).extracting(FeedbackFile::id)
            .containsExactly(photo.id(), pdf.id());
        assertThat(service.listAll(principal(admin, "employee")).get(0).files()).hasSize(2);
        FeedbackService.FileContent opened = service.openFile(principal(admin, "employee"), photo.id());
        assertThat(opened.mimeType()).isEqualTo("image/jpeg");
        assertThat(Files.readAllBytes(opened.path())).isEqualTo(JPEG);
        // On disk the name comes from the detected type, never from the user's file name.
        assertThat(opened.path().getFileName().toString()).endsWith(".jpg").doesNotContain("หน้าจอ");
        // A request with no file still lists, with an empty list.
        assertThat(service.submit(reporter, submit("BUG", "LEAVE", DETAILS, null, null)).files()).isEmpty();
    }

    @Test
    void aSixthFile_aTextFileNamedPng_anEmptyFile_andAnUploadAfterTheDecisionAreRefused() {
        long id = pending();
        UserPrincipal reporter = principal(rep, "sales");

        assertRefused(() -> service.addFile(reporter, id, upload("ปลอม.png", "image/png", "not a picture".getBytes()), null),
            HttpStatus.BAD_REQUEST, "รองรับเฉพาะไฟล์ PDF, JPG หรือ PNG");
        assertRefused(() -> service.addFile(reporter, id, upload("ว่าง.pdf", "application/pdf", new byte[0]), null),
            HttpStatus.BAD_REQUEST, "ไฟล์ว่างเปล่า");
        assertThat(uploadedFiles()).isEmpty();
        for (int n = 0; n < 5; n++) {
            service.addFile(reporter, id, upload("รูป-" + n + ".png", "image/png", PNG), null);
        }
        assertRefused(() -> service.addFile(reporter, id, upload("รูป-6.png", "image/png", PNG), null),
            HttpStatus.CONFLICT, "แนบได้ไม่เกิน 5 ไฟล์ต่อเรื่อง");

        long decided = pending();
        FeedbackFile kept = service.addFile(reporter, decided, upload("รูป.png", "image/png", PNG), null);
        service.decide(principal(admin, "employee"), decided, new DecisionRequest("DENY", null, "ซ้ำกับเรื่องอื่น", true));
        assertRefused(() -> service.addFile(reporter, decided, upload("รูป-2.png", "image/png", PNG), null),
            HttpStatus.CONFLICT, "เรื่องนี้พิจารณาแล้ว เพิ่มหรือลบไฟล์ไม่ได้");
        assertRefused(() -> service.removeFile(reporter, kept.id()),
            HttpStatus.CONFLICT, "เรื่องนี้พิจารณาแล้ว เพิ่มหรือลบไฟล์ไม่ได้");
        assertThat(uploadedFiles()).hasSize(6);
    }

    @Test
    void aCoRequesterOpensButCannotAddOrRemove_anAdminOnlyOpens_aStrangerGetsNothing() {
        long id = pending();
        FeedbackFile file = service.addFile(principal(rep, "sales"), id, upload("รูป.png", "image/png", PNG), null);
        service.setRequesters(principal(admin, "employee"), id, new FeedbackDtos.RequestersRequest(List.of(otherRep)));

        for (UserPrincipal reader : List.of(principal(otherRep, "account"), principal(admin, "employee"))) {
            assertThat(service.openFile(reader, file.id()).fileName()).as(reader.role()).isEqualTo("รูป.png");
            assertRefused(() -> service.addFile(reader, id, upload("อีกรูป.png", "image/png", PNG), null),
                HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
            assertRefused(() -> service.removeFile(reader, file.id()), HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        for (UserPrincipal stranger : List.of(principal(ceo, "ceo"), principal(hr, "hr"), principal(inactiveAdmin, "employee"))) {
            assertRefused(() -> service.openFile(stranger, file.id()), HttpStatus.FORBIDDEN, "ไม่มีสิทธิ์เข้าถึงรายการนี้");
        }
        assertRefused(() -> service.openFile(principal(rep, "sales"), file.id() + 999), HttpStatus.NOT_FOUND, "ไม่พบไฟล์นี้");
        assertThat(uploadedFiles()).hasSize(1);
    }

    @Test
    void removalDeletesTheBytes_formUploadsRingNobody_laterUploadsRingEachAdminOnceWithNoEmail() {
        long id = pending();
        UserPrincipal reporter = principal(rep, "sales");
        long bellsAfterSubmit = bellCount(admin);
        clearInvocations(mailer);

        FeedbackFile withForm = service.addFile(reporter, id, upload("พร้อมฟอร์ม.png", "image/png", PNG), true);
        assertThat(bellCount(admin)).isEqualTo(bellsAfterSubmit);

        service.addFile(reporter, id, upload("ทีหลัง.pdf", "application/pdf", PDF), null);
        List<NotificationDto> bells = feedbackBells(admin);
        assertThat(bells).hasSize((int) bellsAfterSubmit + 1);
        assertThat(bells).filteredOn(b -> b.type().equals("FEEDBACK_FILE_ADDED")).singleElement().satisfies(bell -> {
            assertThat(bell.title()).isEqualTo("เรื่อง #" + id + " มีไฟล์แนบเพิ่ม จาก ผู้ทดสอบ " + rep);
            assertThat(bell.message()).isEqualTo("ทีหลัง.pdf");
            assertThat(bell.link()).isEqualTo(LINK);
        });
        assertThat(bellCount(inactiveAdmin)).isZero();
        assertThat(bellCount(rep)).isZero();

        // "With the form" is believed only while the request is new: an old request rings.
        jdbc.update("UPDATE hr.feedback_request SET created_at = now() - interval '11 minutes' WHERE feedback_id = :id",
            Map.of("id", id));
        service.addFile(reporter, id, upload("สาย.png", "image/png", PNG), true);
        assertThat(bellCount(admin)).isEqualTo(bellsAfterSubmit + 2);
        verify(mailer, never()).sendHtml(anyString(), anyString(), anyString(), anyString(), anyList());

        assertThat(uploadedFiles()).hasSize(3);
        service.removeFile(reporter, withForm.id());
        assertThat(uploadedFiles()).hasSize(2);
        assertThat(service.listMine(reporter).get(0).files()).extracting(FeedbackFile::fileName)
            .containsExactly("ทีหลัง.pdf", "สาย.png");
        assertRefused(() -> service.removeFile(reporter, withForm.id()), HttpStatus.NOT_FOUND, "ไม่พบไฟล์นี้");
    }

    // ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────

    private static final byte[] JPEG = {(byte) 0xFF, (byte) 0xD8, (byte) 0xFF, (byte) 0xE0, 0, 16, 'J', 'F', 'I', 'F'};
    private static final byte[] PNG = {(byte) 0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13};
    private static final byte[] PDF = "%PDF-1.4 made up".getBytes(StandardCharsets.US_ASCII);

    private static MockMultipartFile upload(String name, String reportedType, byte[] bytes) {
        return new MockMultipartFile("file", name, reportedType, bytes);
    }

    private static void assertRefused(org.assertj.core.api.ThrowableAssert.ThrowingCallable call, HttpStatus status,
                                      String message) {
        assertThatThrownBy(call).isInstanceOf(ApiException.class)
            .hasFieldOrPropertyWithValue("status", status).hasMessage(message);
    }

    /** Every file under the uploads folder. */
    private List<Path> uploadedFiles() {
        try (var walk = Files.walk(uploads)) {
            return walk.filter(Files::isRegularFile).toList();
        } catch (java.io.IOException exception) {
            throw new java.io.UncheckedIOException(exception);
        }
    }

    private long pending() {
        return service.submit(principal(rep, "sales"), submit("BUG", "QUOTATIONS", DETAILS, null, null)).id();
    }

    private static SubmitRequest submit(String kind, String area, String details, String extra, String impact) {
        return new SubmitRequest(kind, area, details, extra, impact, "/quotations/812", "Chrome", "390x844", null);
    }

    private static UserPrincipal principal(long employeeId, String role) {
        return new UserPrincipal(employeeId, "e" + employeeId + "@glr.co.th", "ผู้ทดสอบ " + employeeId, role, employeeId,
            true, LocalDate.of(2026, 1, 1), false, null, false);
    }

    private List<NotificationDto> feedbackBells(long employeeId) {
        return new NotificationRepository(jdbc, SalesNotificationMailer.NO_OP).findByEmployeeId(employeeId).stream()
            .filter(n -> n.type().startsWith("FEEDBACK_"))
            .toList();
    }

    private long bellCount(long employeeId) {
        return feedbackBells(employeeId).size();
    }

    private String statusOf(long id) {
        return jdbc.queryForObject("SELECT status FROM hr.feedback_request WHERE feedback_id = :id",
            Map.of("id", id), String.class);
    }

    private Long decidedBy(long id) {
        return jdbc.queryForObject("SELECT decided_by FROM hr.feedback_request WHERE feedback_id = :id",
            Map.of("id", id), Long.class);
    }

    private long division(String code, String name) {
        return jdbc.queryForObject("""
            INSERT INTO hr.division (source_code, name_th) VALUES (:code, :name) RETURNING division_id
            """, Map.of("code", code, "name", name), Long.class);
    }

    private long employee(String code, long divisionId, String email, boolean isAdmin, boolean active) {
        return jdbc.queryForObject("""
            INSERT INTO hr.employee (employee_code, first_name_th, email, division_id, is_active, is_admin)
            VALUES (:code, :code, :email, :divisionId, :active, :admin)
            RETURNING employee_id
            """, Map.of("code", code, "email", email, "divisionId", divisionId, "active", active, "admin", isAdmin),
            Long.class);
    }
}
