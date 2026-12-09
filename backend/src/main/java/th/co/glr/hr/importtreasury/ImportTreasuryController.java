package th.co.glr.hr.importtreasury;

import jakarta.servlet.http.HttpSession;
import java.time.LocalDate;
import java.util.Map;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import th.co.glr.hr.auth.SessionContext;
import th.co.glr.hr.auth.UserPrincipal;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoriesResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFileDto;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FactoryFilesResponse;
import th.co.glr.hr.importtreasury.ImportTreasuryDtos.FileLocation;

/** การเงินนำเข้า (spec 0016). Authorisation lives in ImportTreasuryService via ImportTreasuryPolicy. */
@RestController
@RequestMapping("/api/import-treasury")
public class ImportTreasuryController {
    private final ImportTreasuryService service;
    private final SessionContext sessions;

    public ImportTreasuryController(ImportTreasuryService service, SessionContext sessions) {
        this.service = service;
        this.sessions = sessions;
    }

    @GetMapping("/summary")
    Map<String, Object> summary(HttpSession session) {
        return service.summary(sessions.requireUser(session));
    }

    @GetMapping("/factories")
    FactoriesResponse factories(HttpSession session) {
        return new FactoriesResponse(service.factories(sessions.requireUser(session)));
    }

    @GetMapping("/factories/{id}/files")
    FactoryFilesResponse files(@PathVariable long id, HttpSession session) {
        return new FactoryFilesResponse(service.files(id, sessions.requireUser(session)));
    }

    @PostMapping("/factories/{id}/files")
    Map<String, FactoryFileDto> upload(@PathVariable long id, @RequestParam String kind,
                                       @RequestParam("file") MultipartFile file,
                                       @RequestParam(required = false) String note,
                                       @RequestParam(required = false) LocalDate validFrom, HttpSession session) {
        return Map.of("file", service.upload(id, kind, file, note, validFrom, sessions.requireUser(session)));
    }

    @DeleteMapping("/factory-files/{fileId}")
    ResponseEntity<Void> remove(@PathVariable long fileId, HttpSession session) {
        service.remove(fileId, sessions.requireUser(session));
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/factory-files/{fileId}/file")
    ResponseEntity<Resource> download(@PathVariable long fileId, HttpSession session) {
        UserPrincipal user = sessions.requireUser(session);
        FileLocation f = service.location(fileId, user);
        byte[] bytes = service.content(f);
        String mime = f.mimeType() != null ? f.mimeType() : MediaType.APPLICATION_OCTET_STREAM_VALUE;
        return ResponseEntity.ok().contentType(MediaType.parseMediaType(mime))
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(f.fileName(), java.nio.charset.StandardCharsets.UTF_8).build().toString())
            .body(new ByteArrayResource(bytes));
    }
}
