package th.co.glr.hr.salarydocument;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Optional;
import javax.imageio.ImageIO;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.core.io.ResourceLoader;
import org.springframework.stereotype.Component;

/** Who signs payslips and salary certificates, and the company stamp the certificate carries. Configuration only:
 * the name, signature and stamp must stay out of this public repository, so none has a default here. */
@Component
public final class SalarySignatory {
    private static final Logger log = LoggerFactory.getLogger(SalarySignatory.class);

    private final String nameTh;
    private final String nameEn;
    private final String titleTh;
    private final String titleEn;
    private final byte[] signature;
    private final byte[] stamp;

    @Autowired
    public SalarySignatory(
        @Value("${app.salary-documents.signer-name-th:}") String nameTh,
        @Value("${app.salary-documents.signer-name-en:}") String nameEn,
        @Value("${app.salary-documents.signer-title-th:ผู้จัดการฝ่ายบุคคล}") String titleTh,
        @Value("${app.salary-documents.signer-title-en:Human Resources Manager}") String titleEn,
        @Value("${app.salary-documents.signature-location:}") String signatureLocation,
        @Value("${app.salary-documents.stamp-location:}") String stampLocation,
        ResourceLoader resources
    ) {
        this(nameTh, nameEn, titleTh, titleEn, load("signature", signatureLocation, resources),
            load("stamp", stampLocation, resources));
    }

    private SalarySignatory(String nameTh, String nameEn, String titleTh, String titleEn, byte[] signature,
        byte[] stamp) {
        this.nameTh = nameTh == null ? "" : nameTh.trim();
        this.nameEn = nameEn == null ? "" : nameEn.trim();
        this.titleTh = titleTh == null ? "" : titleTh.trim();
        this.titleEn = titleEn == null ? "" : titleEn.trim();
        this.signature = signature;
        this.stamp = stamp;
    }

    public static SalarySignatory of(String nameTh, String nameEn, String titleTh, String titleEn, byte[] signature,
        byte[] stamp) {
        return new SalarySignatory(nameTh, nameEn, titleTh, titleEn, signature, stamp);
    }

    public static SalarySignatory unconfigured() {
        return new SalarySignatory("", "", "", "", null, null);
    }

    public String name(String lang) {
        return "en".equals(lang) ? nameEn : nameTh;
    }

    public String title(String lang) {
        return "en".equals(lang) ? titleEn : titleTh;
    }

    /** The signature image (PNG), when one is configured and readable. */
    public Optional<byte[]> signature() {
        return Optional.ofNullable(signature);
    }

    /** The company stamp image (PNG), when one is configured and readable. */
    public Optional<byte[]> stamp() {
        return Optional.ofNullable(stamp);
    }

    private static byte[] load(String what, String location, ResourceLoader resources) {
        if (location == null || location.isBlank()) {
            return null;
        }
        String value = location.trim();
        Resource resource = resources.getResource(
            value.startsWith("classpath:") || value.startsWith("file:") ? value : "file:" + value);
        try (InputStream in = resource.getInputStream()) {
            byte[] bytes = in.readAllBytes();
            if (ImageIO.read(new ByteArrayInputStream(bytes)) == null) {
                log.warn("Salary document {} file is not an image", what);
                return null;
            }
            return bytes;
        } catch (IOException e) {
            log.warn("Salary document {} image could not be read: {}", what, e.getMessage());
            return null;
        }
    }
}
