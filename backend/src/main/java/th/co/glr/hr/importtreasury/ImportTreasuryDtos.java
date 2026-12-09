package th.co.glr.hr.importtreasury;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public final class ImportTreasuryDtos {
    private ImportTreasuryDtos() {
    }

    public record FactoryFileDto(long id, long factoryId, String kind, String fileName, String mimeType, Long fileSize,
                                 String note, LocalDate validFrom, long uploadedById, String uploadedByName,
                                 Instant uploadedAt) {
    }

    public record FactoryDto(long id, String name, String country, FactoryFileDto priceList, FactoryFileDto conditions) {
    }

    /** A stored file with the bytes' location, for the download. */
    public record FileLocation(String fileName, String mimeType, long attachmentId) {
    }

    public record FactoriesResponse(List<FactoryDto> items) {
    }

    public record FactoryFilesResponse(List<FactoryFileDto> items) {
    }
}
