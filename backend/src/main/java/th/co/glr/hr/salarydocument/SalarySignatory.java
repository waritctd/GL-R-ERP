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

/** Who signs payslips and salary certificates. Configuration only: the signer's name and signature image are
 * personal data and this repository is public, so neither has a default here. */
@Component
public final class SalarySignatory {
    private static final Logger log = LoggerFactory.getLogger(SalarySignatory.class);

    private final String nameTh;
    private final String nameEn;
    private final String titleTh;
    private final String titleEn;
    private final byte[] signature;

    @Autowired
    public SalarySignatory(
        @Value("${app.salary-documents.signer-name-th:}") String nameTh,
        @Value("${app.salary-documents.signer-name-en:}") String nameEn,
        @Value("${app.salary-documents.signer-title-th:ผู้จัดการฝ่ายบุคคล}") String titleTh,
        @Value("${app.salary-documents.signer-title-en:Human Resources Manager}") String titleEn,
        @Value("${app.salary-documents.signature-location:}") String signatureLocation,
        ResourceLoader resources
    ) {
        this(nameTh, nameEn, titleTh, titleEn, load(signatureLocation, resources));
    }

    private SalarySignatory(String nameTh, String nameEn, String titleTh, String titleEn, byte[] signature) {
        this.nameTh = nameTh == null ? "" : nameTh.trim();
        this.nameEn = nameEn == null ? "" : nameEn.trim();
        this.titleTh = titleTh == null ? "" : titleTh.trim();
        this.titleEn = titleEn == null ? "" : titleEn.trim();
        this.signature = signature;
    }

    public static SalarySignatory of(String nameTh, String nameEn, String titleTh, String titleEn, byte[] signature) {
        return new SalarySignatory(nameTh, nameEn, titleTh, titleEn, signature);
    }

    public static SalarySignatory unconfigured() {
        return new SalarySignatory("", "", "", "", (byte[]) null);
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

    private static byte[] load(String location, ResourceLoader resources) {
        if (location == null || location.isBlank()) {
            return null;
        }
        String value = location.trim();
        Resource resource = resources.getResource(
            value.startsWith("classpath:") || value.startsWith("file:") ? value : "file:" + value);
        try (InputStream in = resource.getInputStream()) {
            byte[] bytes = in.readAllBytes();
            if (ImageIO.read(new ByteArrayInputStream(bytes)) == null) {
                log.warn("Salary document signature file is not an image");
                return null;
            }
            return bytes;
        } catch (IOException e) {
            log.warn("Salary document signature image could not be read: {}", e.getMessage());
            return null;
        }
    }
}
