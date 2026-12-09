package th.co.glr.hr.importtreasury;

import java.math.BigDecimal;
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

    public record FactoryDto(long id, String name, String country, FactoryFileDto priceList, FactoryFileDto conditions,
                         Integer creditDays) {
    }

    /** A stored file with the bytes' location, for the download. */
    public record FileLocation(String fileName, String mimeType, long attachmentId) {
    }

    public record FactoriesResponse(List<FactoryDto> items) {
    }

    public record FactoryFilesResponse(List<FactoryFileDto> items) {
    }

    public record SupplierInvoiceDto(long id, long factoryId, String factoryName, String invoiceNo, LocalDate invoiceDate,
                                     BigDecimal amount, String currency, Integer creditDays, LocalDate dueDate,
                                     int daysToDue, Long shipmentRoundId, String shipmentRoundLabel, boolean hasFile,
                                     String fileName, String note, String status, LocalDate paidOn, String paidByName,
                                     Instant paidMarkedAt, Instant cancelledAt, String cancelledByName,
                                     String cancelReason, String createdByName, Instant createdAt) {
    }

    public record SupplierInvoicesResponse(List<SupplierInvoiceDto> items) {
    }

    public record SupplierInvoiceResponse(SupplierInvoiceDto invoice) {
    }

    public record FactoryResponse(FactoryDto factory) {
    }

    /** PATCH body: a null field is "not sent"; clearShipmentRound true detaches the round. */
    public record InvoiceChange(Long factoryId, String invoiceNo, LocalDate invoiceDate, BigDecimal amount, String currency,
                                Long shipmentRoundId, LocalDate dueDate, String note, Boolean clearShipmentRound) {
    }

    public record CreditDaysRequest(Integer creditDays) {
    }

    public record PaidRequest(LocalDate paidOn) {
    }

    public record CancelRequest(String reason) {
    }
}
