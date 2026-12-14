package th.co.glr.hr.pricingrequest;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public final class PricingRequestRequests {
    private PricingRequestRequests() {}

    /**
     * Header-term fields: mirror sales.quotation's own
     * DEAL_DIRECT header columns so Sales can fill the same terms on the PCR that they will
     * eventually fill on the quotation. NOT carried onto the quotation itself — see
     * V185's migration header. All nullable/optional, exactly as most of the direct-deal
     * equivalents already are.
     */
    public record CreatePricingRequestRequest(
        @NotBlank String recipientType,
        Long recipientContactId,
        String recipientLabel,
        LocalDate requiredDate,
        @DecimalMin("0.00") BigDecimal customerTargetPrice,
        String targetCurrency,
        String note,
        String clientRequestId,
        /** CREDIT | ON_DELIVERY — validated in Java (PricingRequestService), not a bean annotation, matching
         * quantityMode/wastageMode's own posture on the item record. */
        String paymentTermMode,
        @Min(0) @Max(32767) Integer creditDays,
        @Min(0) @Max(32767) Integer validityDays,
        Long printedByDisplayId,
        Long salesRepDisplayId,
        @Size(max = 20) String deptCode,
        @Size(max = 20) String unitCode,
        Boolean omitContactHonorific,
        @NotEmpty List<@Valid PricingRequestItemRequest> items,
        /** The bidding contractor this request is for (V281); null = the deal's own customer. Fixed at creation. */
        Long partyId,
        /** Request without a job only: the rep who owns it (requested_by). Honoured for the all-documents grant
         * holder (Sales Support); anyone else sending it is refused. Null = the caller. */
        Long ownerEmployeeId
    ) {
        /** The shape before ownerEmployeeId (V283 follow-up), so existing construction sites compile unchanged. */
        public CreatePricingRequestRequest(String recipientType, Long recipientContactId, String recipientLabel,
                                           LocalDate requiredDate, BigDecimal customerTargetPrice, String targetCurrency,
                                           String note, String clientRequestId, String paymentTermMode, Integer creditDays,
                                           Integer validityDays, Long printedByDisplayId, Long salesRepDisplayId,
                                           String deptCode, String unitCode, Boolean omitContactHonorific,
                                           List<PricingRequestItemRequest> items, Long partyId) {
            this(recipientType, recipientContactId, recipientLabel, requiredDate, customerTargetPrice, targetCurrency,
                note, clientRequestId, paymentTermMode, creditDays, validityDays, printedByDisplayId, salesRepDisplayId,
                deptCode, unitCode, omitContactHonorific, items, partyId, null);
        }

        /** The shape without the header-term fields — kept so every existing construction site
         * (tests, mostly) compiles unchanged. Defaults every header-term field to null. */
        public CreatePricingRequestRequest(String recipientType, Long recipientContactId,
                                           String recipientLabel, LocalDate requiredDate,
                                           BigDecimal customerTargetPrice, String targetCurrency,
                                           String note, String clientRequestId,
                                           List<PricingRequestItemRequest> items) {
            this(recipientType, recipientContactId, recipientLabel, requiredDate,
                customerTargetPrice, targetCurrency, note, clientRequestId,
                null, null, null, null, null, null, null, null, items, null, null);
        }
    }

    /** Same fields as {@link CreatePricingRequestRequest}, but all optional. */
    public record UpdatePricingRequestRequest(
        String recipientType,
        Long recipientContactId,
        String recipientLabel,
        LocalDate requiredDate,
        @DecimalMin("0.00") BigDecimal customerTargetPrice,
        String targetCurrency,
        String note,
        String paymentTermMode,
        @Min(0) @Max(32767) Integer creditDays,
        @Min(0) @Max(32767) Integer validityDays,
        Long printedByDisplayId,
        Long salesRepDisplayId,
        @Size(max = 20) String deptCode,
        @Size(max = 20) String unitCode,
        Boolean omitContactHonorific,
        List<@Valid PricingRequestItemRequest> items
    ) {
        /** The shape without the header-term fields — kept so every existing construction site
         * (tests, mostly) compiles unchanged. Defaults every header-term field to null. */
        public UpdatePricingRequestRequest(String recipientType, Long recipientContactId,
                                           String recipientLabel, LocalDate requiredDate,
                                           BigDecimal customerTargetPrice, String targetCurrency,
                                           String note, List<PricingRequestItemRequest> items) {
            this(recipientType, recipientContactId, recipientLabel, requiredDate,
                customerTargetPrice, targetCurrency, note,
                null, null, null, null, null, null, null, null, items);
        }
    }

    /**
     * The item form Sales fills is the SAME as the direct-deal quotation's TILE row —
     * {@code th.co.glr.hr.dealquotation.DealQuotationRequests.ItemInput} — minus price/discount.
     * {@code requestedQty}/{@code requestedQtySqm}/{@code requestedUnit}/
     * {@code requestedUnitBasis} carry no {@code @NotNull}/{@code @NotBlank}: Sales does not
     * type a quantity or unit directly, so a payload sends none of the four and
     * {@code PricingRequestService#resolveItems} DERIVES all four from the fields below via
     * {@code WastageCalculator} (mirroring {@code DealQuotationService#buildTileItem} exactly,
     * with a zero price) before persisting — see that method's Javadoc. A caller that still
     * sends the four directly (an old client, a test fixture) is not rejected for that;
     * whether it is ACCEPTED depends on {@code resolveItems}, which always
     * re-derives them regardless of what was sent, so such a caller must also supply the
     * tile fields (see that method's own required-field list) — required-field validation applies
     * to every item created/updated from V185 onward, never to an already-persisted
     * legacy row.
     */
    public record PricingRequestItemRequest(
        Long sourceTicketItemId,
        Long productId,
        Long variantId,
        String brand,
        String model,
        String productDescription,
        String color,
        String texture,
        String size,
        String factory,
        @DecimalMin("0.0001") BigDecimal requestedQty,
        @DecimalMin("0.0000") BigDecimal requestedQtySqm,
        String requestedUnit,
        // See PricingRequestItemDto.requestedUnitBasis's javadoc — required so submit()/ PricingCostingService can
        // normalize this line's requested quantity onto the same basis as the factory-quoted price
        // (financial-integrity review Finding B).
        String requestedUnitBasis,
        @NotBlank String quantityType,
        LocalDate targetDeliveryDate,
        String deliveryLocation,
        String specialRequirement,

        // Direct-deal-form parity (V185) — mirrors DealQuotationRequests.ItemInput's TILE fields, minus
        // price/discount/lineType/description/adjustment/id/locationLabel, none of which this phase brings over (see
        // V185's own migration header for the full list of what is deliberately excluded).
        /** Sales-typed รหัสสินค้า — distinct from catalogProductCode, the catalog SNAPSHOT taken at submit() time. See
         * V185's migration header. */
        @Size(max = 255) String productCode,
        /** ความหนา (มม.) — required. {@code @Digits}/{@code @DecimalMax} mirror
         * {@code sales.pricing_request_item.thickness_mm} (NUMERIC(6,2)) so an out-of-range value
         * 400s here instead of overflowing the column as a raw 500. */
        @DecimalMin("0") @DecimalMax("9999") @Digits(integer = 4, fraction = 2) BigDecimal thicknessMm,
        /** ตร.ม./แผ่น — required. @Digits matches sales.quotation_item.sqm_per_piece (NUMERIC(10,6)), the same column
         * this mirrors. */
        @DecimalMin("0") @DecimalMax("9999") @Digits(integer = 4, fraction = 6) BigDecimal sqmPerPiece,
        /** "AREA" | "PIECES" — which of areaSqm/piecesInput is the entered quantity. */
        String quantityMode,
        @DecimalMax("999999") BigDecimal areaSqm,
        @Max(1_000_000) Integer piecesInput,
        /** "PERCENT" | "PIECES" | "NONE" — เผื่อ (wastage). */
        String wastageMode,
        BigDecimal wastageValue,
        /** แผ่น/กล่อง — required. */
        @Min(1) @Max(1000) Integer piecesPerBox,
        /** ตร.ม./กล่อง — optional, matching the direct-deal form. */
        @DecimalMin("0") @DecimalMax("9999") @Digits(integer = 4, fraction = 6) BigDecimal sqmPerBox,
        /** ขายแผ่นไม่เต็มกล่อง (inverted) — null reads as true (round up to a full box), exactly
         * DealQuotationRequests.ItemInput#roundToFullBox's own convention. */
        Boolean roundToFullBox,
        @Size(max = 40) String originCountry,
        // SMALLINT columns (V185) -- @Max(32767) stops an overflow value reaching the column as a
        // raw 500; @Min(0) matches "a lead time cannot be
        // negative days", the same business floor every other quantity field in this record uses.
        @Min(0) @Max(32767) Integer leadTimeMinDays,
        @Min(0) @Max(32767) Integer leadTimeMaxDays,

        // Server-computed (WastageCalculator#calculate, via PricingRequestService#resolveItem) — NEVER
        // client-supplied; any value a caller sends here is overwritten on every create/update.
        Integer piecesBeforeWastage,
        Integer piecesAfterWastage,
        Integer boxes,

        // Typed name when originCountry = "อื่นๆ". Required by
        // PricingRequestService#requireItemFieldsComplete exactly then. Appended at the END (not
        // beside originCountry above) so every existing positional constructor call — the compat
        // ctor below, and every hand-wired test call site — keeps compiling unchanged.
        @Size(max = 500) String originCountryOther,

        // Slice 1 of the stock-line feature (V194, IA .design/stock-item-pricing): the line's SOURCE. null =
        // สั่งนำเข้า (import, the default), "IN_THAILAND" = สต็อกในไทย, "IN_TRANSIT" = สต็อกกำลังเดินทาง. Appended at
        // the END so every existing positional call keeps compiling via the compat constructors below.
        String stockSource,
        // Currency + price unit Sales fixes on the line; import may not override them
        // (FactoryQuoteService#receive enforces it). Normalized in PricingRequestService#resolveItem.
        // Nullable: legacy lines carry neither.
        String requestedCurrency,
        String requestedPriceUnitBasis
    ) {
        /** The pre-CR-1 canonical 37-field shape. Defaults the two CR-1 fields to null. */
        public PricingRequestItemRequest(Long sourceTicketItemId, Long productId, Long variantId,
                                         String brand, String model, String productDescription,
                                         String color, String texture, String size, String factory,
                                         BigDecimal requestedQty, BigDecimal requestedQtySqm,
                                         String requestedUnit, String requestedUnitBasis,
                                         String quantityType, LocalDate targetDeliveryDate,
                                         String deliveryLocation, String specialRequirement,
                                         String productCode, BigDecimal thicknessMm,
                                         BigDecimal sqmPerPiece, String quantityMode,
                                         BigDecimal areaSqm, Integer piecesInput,
                                         String wastageMode, BigDecimal wastageValue,
                                         Integer piecesPerBox, BigDecimal sqmPerBox,
                                         Boolean roundToFullBox, String originCountry,
                                         Integer leadTimeMinDays, Integer leadTimeMaxDays,
                                         Integer piecesBeforeWastage, Integer piecesAfterWastage,
                                         Integer boxes, String originCountryOther,
                                         String stockSource) {
            this(sourceTicketItemId, productId, variantId, brand, model, productDescription, color,
                texture, size, factory, requestedQty, requestedQtySqm, requestedUnit,
                requestedUnitBasis, quantityType, targetDeliveryDate, deliveryLocation,
                specialRequirement, productCode, thicknessMm, sqmPerPiece, quantityMode, areaSqm,
                piecesInput, wastageMode, wastageValue, piecesPerBox, sqmPerBox, roundToFullBox,
                originCountry, leadTimeMinDays, leadTimeMaxDays, piecesBeforeWastage,
                piecesAfterWastage, boxes, originCountryOther, stockSource, null, null);
        }

        /** The pre-stock-line shape - the canonical 36-field constructor that existed before stockSource was appended.
         * Defaults it to null (สั่งนำเข้า). */
        public PricingRequestItemRequest(Long sourceTicketItemId, Long productId, Long variantId,
                                         String brand, String model, String productDescription,
                                         String color, String texture, String size, String factory,
                                         BigDecimal requestedQty, BigDecimal requestedQtySqm,
                                         String requestedUnit, String requestedUnitBasis,
                                         String quantityType, LocalDate targetDeliveryDate,
                                         String deliveryLocation, String specialRequirement,
                                         String productCode, BigDecimal thicknessMm,
                                         BigDecimal sqmPerPiece, String quantityMode,
                                         BigDecimal areaSqm, Integer piecesInput,
                                         String wastageMode, BigDecimal wastageValue,
                                         Integer piecesPerBox, BigDecimal sqmPerBox,
                                         Boolean roundToFullBox, String originCountry,
                                         Integer leadTimeMinDays, Integer leadTimeMaxDays,
                                         Integer piecesBeforeWastage, Integer piecesAfterWastage,
                                         Integer boxes, String originCountryOther) {
            this(sourceTicketItemId, productId, variantId, brand, model, productDescription, color,
                texture, size, factory, requestedQty, requestedQtySqm, requestedUnit,
                requestedUnitBasis, quantityType, targetDeliveryDate, deliveryLocation,
                specialRequirement, productCode, thicknessMm, sqmPerPiece, quantityMode, areaSqm,
                piecesInput, wastageMode, wastageValue, piecesPerBox, sqmPerBox, roundToFullBox,
                originCountry, leadTimeMinDays, leadTimeMaxDays, piecesBeforeWastage,
                piecesAfterWastage, boxes, originCountryOther, null);
        }

        /** The pre-V185 shape — kept so every existing construction site (tests, mostly) compiles unchanged. Defaults
         * every new field to null; resolveItems then requires the caller to have supplied the tile fields directly,
         * same as any other item. */
        public PricingRequestItemRequest(Long sourceTicketItemId, Long productId, Long variantId,
                                         String brand, String model, String productDescription,
                                         String color, String texture, String size, String factory,
                                         BigDecimal requestedQty, BigDecimal requestedQtySqm,
                                         String requestedUnit, String requestedUnitBasis,
                                         String quantityType, LocalDate targetDeliveryDate,
                                         String deliveryLocation, String specialRequirement) {
            this(sourceTicketItemId, productId, variantId, brand, model, productDescription, color,
                texture, size, factory, requestedQty, requestedQtySqm, requestedUnit,
                requestedUnitBasis, quantityType, targetDeliveryDate, deliveryLocation,
                specialRequirement,
                // productCode, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                // piecesPerBox, sqmPerBox, roundToFullBox, originCountry, leadTimeMinDays, leadTimeMaxDays (14):
                null, null, null, null, null, null, null, null, null, null, null, null, null, null,
                // piecesBeforeWastage, piecesAfterWastage, boxes (3):
                null, null, null,
                // originCountryOther (1):
                null);
        }

        /** The shape without originCountryOther — the canonical 35-field constructor kept for
         * existing call sites. Defaults it to null. */
        public PricingRequestItemRequest(Long sourceTicketItemId, Long productId, Long variantId,
                                         String brand, String model, String productDescription,
                                         String color, String texture, String size, String factory,
                                         BigDecimal requestedQty, BigDecimal requestedQtySqm,
                                         String requestedUnit, String requestedUnitBasis,
                                         String quantityType, LocalDate targetDeliveryDate,
                                         String deliveryLocation, String specialRequirement,
                                         String productCode, BigDecimal thicknessMm,
                                         BigDecimal sqmPerPiece, String quantityMode,
                                         BigDecimal areaSqm, Integer piecesInput,
                                         String wastageMode, BigDecimal wastageValue,
                                         Integer piecesPerBox, BigDecimal sqmPerBox,
                                         Boolean roundToFullBox, String originCountry,
                                         Integer leadTimeMinDays, Integer leadTimeMaxDays,
                                         Integer piecesBeforeWastage, Integer piecesAfterWastage,
                                         Integer boxes) {
            this(sourceTicketItemId, productId, variantId, brand, model, productDescription, color,
                texture, size, factory, requestedQty, requestedQtySqm, requestedUnit,
                requestedUnitBasis, quantityType, targetDeliveryDate, deliveryLocation,
                specialRequirement, productCode, thicknessMm, sqmPerPiece, quantityMode, areaSqm,
                piecesInput, wastageMode, wastageValue, piecesPerBox, sqmPerBox, roundToFullBox,
                originCountry, leadTimeMinDays, leadTimeMaxDays, piecesBeforeWastage,
                piecesAfterWastage, boxes, null);
        }
    }

    public record CancelPricingRequestRequest(
        @NotBlank String reason
    ) {}

    /**
     * Import fills in the factory on ONE line Sales left blank, so the factory-email step can
     * route it. Import-only, and only while the request sits in Import's hands — see
     * {@code PricingRequestService#setItemFactory} for the full set of guards and why this is a
     * gap-FILL rather than a re-route.
     *
     * <p><b>factoryId, not a free-text name.</b> A free-typed {@code String factory} that did not
     * exactly match a {@code price_catalog.factories} row would save with
     * {@code resolved_factory_id} left NULL — causing a "brand-new factory → factory config
     * error": downstream {@code FactoryConfigRepository.findByName} (factory-email + CEO
     * landed-cost lookups) would have nothing to match. The picker sends the id of a real master
     * row instead; the service resolves it and stores BOTH {@code resolved_factory_id} and the
     * canonical {@code factory} name (see {@code PricingRequestService#setItemFactory} /
     * {@code PricingRequestRepository#fillItemFactory}). factoryId-only, not
     * factoryId-or-name: no caller (backend integration tests, the frontend
     * {@code hrApi}/{@code mockApi} pair, e2e) sends a name outside this one flow, and
     * sales/import must pick from existing factories only — a brand-new one is added in-flow via
     * {@code POST /api/price-import/factories} (import/ceo-only), never typed here.
     */
    public record SetItemFactoryRequest(
        @NotNull Long factoryId
    ) {}

    /** Import-only toggle on a Pricing Request attachment (V69, review remediation COMMIT 4). */
    public record UpdatePricingRequestAttachmentRequest(
        @NotNull Boolean includeInFactoryEmail
    ) {}

    public record CustomerChangeRevisionRequest(
        @NotBlank String revisionReason,
        @NotBlank String clientRequestId,
        @NotBlank String recipientType,
        Long recipientContactId,
        String recipientLabel,
        LocalDate requiredDate,
        @DecimalMin("0.00") BigDecimal customerTargetPrice,
        String targetCurrency,
        String note,
        // Header terms — see CreatePricingRequestRequest's own Javadoc.
        String paymentTermMode,
        @Min(0) @Max(32767) Integer creditDays,
        @Min(0) @Max(32767) Integer validityDays,
        Long printedByDisplayId,
        Long salesRepDisplayId,
        @Size(max = 20) String deptCode,
        @Size(max = 20) String unitCode,
        Boolean omitContactHonorific,
        @NotEmpty List<@Valid PricingRequestItemRequest> items
    ) {
        /** The shape without the header-term fields — kept so every existing construction site
         * (tests, mostly) compiles unchanged. Defaults every header-term field to null. */
        public CustomerChangeRevisionRequest(String revisionReason, String clientRequestId,
                                             String recipientType, Long recipientContactId,
                                             String recipientLabel, LocalDate requiredDate,
                                             BigDecimal customerTargetPrice, String targetCurrency,
                                             String note, List<PricingRequestItemRequest> items) {
            this(revisionReason, clientRequestId, recipientType, recipientContactId, recipientLabel,
                requiredDate, customerTargetPrice, targetCurrency, note,
                null, null, null, null, null, null, null, null, items);
        }
    }

    /** Import/CEO line correction: existing lines only, each carrying its id and the full editable item. */
    public record UpdatePricingRequestItemsRequest(
        @NotEmpty @Valid List<ItemEdit> items
    ) {
        public record ItemEdit(@NotNull Long pricingRequestItemId, @NotNull @Valid PricingRequestItemRequest item) {}
    }

    /** Ties a request with no job to one; {@code partyId} names the contractor on a bidding job. */
    public record LinkPricingRequestRequest(@jakarta.validation.constraints.NotNull Long ticketId, Long partyId) {}
}
