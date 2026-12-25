package th.co.glr.hr.dealquotation;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public final class DealQuotationRequests {
    private DealQuotationRequests() {}

    /** One item row, as typed by Sales in the editor. Server recomputes every derived number —
     * see {@link WastageCalculator} — never trusts a client-sent total.
     *
     * <p>{@code model}/{@code color}/{@code texture}/{@code sizeText}/{@code brand} are
     * capped at 255, matching {@code sales.quotation_item}'s LIVE column widths — V49 created them
     * at VARCHAR(80), but V162 widened model/color/texture/size (and brand was always 255); a
     * stale {@code max = 80} here would 400 a value the column happily stores. {@code
     * wastageValue}'s bound is MODE-dependent (percent vs. flat piece count) and so is enforced in
     * {@link WastageCalculator#calculate}, not here — see that class's own note.
     *
     * <p><b>Type-aware price validation.</b> {@code unitPrice} carries no blanket
     * {@code @NotNull @DecimalMin("0.01")}: an ADJUSTMENT row has no
     * rep-typed price at all (the system derives it from the rows above), so a blanket bean
     * annotation would 400 that row type. The rule is
     * TYPE-AWARE instead — {@code DealQuotationService#requirePriceValidForType}
     * refuses a null, zero or negative price on a TILE or PLAIN row, on EVERY path
     * including the lenient {@code calculate-line} preview. {@code quantityMode}/{@code wastageMode}
     * carry no {@code @NotBlank} for the same
     * reason (a PLAIN row has neither) and are required for TILE rows in that same method.
     */
    public record ItemInput(
        @Size(max = 255) String locationLabel,
        Long catalogPriceId,
        @Size(max = 255) String productCode,
        @Size(max = 255) String brand,
        @Size(max = 255) String model,
        @Size(max = 255) String color,
        @Size(max = 255) String texture,
        @Size(max = 255) String sizeText,
        // Same NUMERIC(6,2) column type as sales.pricing_request_item.thickness_mm; stops an
        // out-of-range value overflowing
        // sales.quotation_item.thickness_mm as a raw 500 instead of a 400.
        @DecimalMin("0") @DecimalMax("9999") @Digits(integer = 4, fraction = 2) BigDecimal thicknessMm,
        // sales.quotation_item.sqm_per_piece is NUMERIC(10,6), exactly
        // like sqmPerBox below; mirrors that field's own @Digits bound. Without it, a direct API
        // call with a 7th decimal prices the line on the UNROUNDED value while the document
        // recomputes quantity from the STORED (6dp) one — e.g. 0.3598349 x 3000 prices 1,079.50 but
        // the printed row's own quantity math (from the stored 0.359835) comes to 1,079.51, an
        // arithmetic mismatch the customer can check.
        @DecimalMin("0") @DecimalMax("9999") @Digits(integer = 4, fraction = 6) BigDecimal sqmPerPiece,
        // "AREA" | "PIECES" — see QuantityMode. Only meaningful on a TILE row.
        String quantityMode,
        @DecimalMax("999999") BigDecimal areaSqm,
        @Max(1_000_000) Integer piecesInput,
        // "PERCENT" | "PIECES" | "NONE" — see WastageMode. Only meaningful on a TILE row.
        String wastageMode,
        BigDecimal wastageValue,
        @Min(1) @Max(1000) Integer piecesPerBox,
        // ⚠️ NO @NotNull/@DecimalMin here any more — see the record Javadoc's "Type-aware price validation" note. The
        // rule is enforced per line type in DealQuotationService.
        BigDecimal unitPrice,
        @DecimalMin("0") @DecimalMax("100") BigDecimal discountPct,
        @Size(max = 40) String originCountry,
        // SMALLINT columns (sales.quotation_item.lead_time_min/max_days, V165) — same
        // annotations as PricingRequestItemRequest's identical fields.
        @Min(0) @Max(32767) Integer leadTimeMinDays,
        @Min(0) @Max(32767) Integer leadTimeMaxDays,
        @Size(max = 4000) String itemNotes,

        // ── quotation v3 ──────────────────────────────────
        /** "TILE" (default when null/blank) | "PLAIN" | "ADJUSTMENT" — see WastageCalculator. */
        String lineType,
        /** PLAIN/ADJUSTMENT only. On a TILE row the description is auto-composed from รุ่น/สี/ผิว/ขนาด and anything
         * sent here is IGNORED, never printed. On an ADJUSTMENT row with a percent it is also derived; it is honoured
         * only for a FLAT-amount adjustment. */
        @Size(max = 2000) String description,
        /** PLAIN only — the printed จำนวน. BigDecimal, not int: her documents happen to carry
         * whole numbers (1 JOB, 85 Bags, 22 แผ่น) but a half-day of a service or a part ตร.ม. is a
         * perfectly ordinary thing to quote, and an int here would silently 500 on it.
         *
         * <p>{@code @Digits} matches {@code sales.quotation_item.qty}'s NUMERIC(12,2) EXACTLY
         * Without it a 3dp quantity is accepted, the amount is computed from the
         * unrounded value, Postgres stores the 2dp one — and the printed row no longer multiplies
         * out: จำนวน 1.01 × คงเหลือ X ≠ เป็นเงิน, an arithmetic error the customer can check. */
        @DecimalMax("999999") @Digits(integer = 10, fraction = 2) BigDecimal quantity,
        /** PLAIN only — the printed หน่วย (JOB, Bags, Barrels, แผ่น, ชุด). Capped at 30 to match
         * sales.quotation_item.raw_unit's LIVE column width (V49), not a guessed round number. */
        @Size(max = 30) String unit,
        /** SPECIAL_SQM price mode, TILE rows — ราคาพิเศษ in บาท per ตร.ม., INCLUDING VAT.
         * {@code @Digits} matches {@code sales.quotation_item.special_price_sqm}'s NUMERIC(12,2)
         * — the value is printed VERBATIM on the ราคาพิเศษ sub-line, so a 3dp input
         * would print one figure and store another. */
        @DecimalMax("9999999") @Digits(integer = 10, fraction = 2) BigDecimal specialPriceSqm,
        /** DIRECT_NET price mode, TILE rows — the per-piece net price, typed straight in. */
        @DecimalMax("9999999") BigDecimal directNetPrice,
        /** ADJUSTMENT only — percent of the non-adjustment rows above this one. {@code @Digits}
         * matches {@code sales.quotation_item.adjustment_pct}'s NUMERIC(6,3);
         * a 4dp percent applied to a seven-figure base would move the stored discount by baht. */
        @DecimalMin("0") @DecimalMax("100") @Digits(integer = 3, fraction = 3) BigDecimal adjustmentPct,
        /** ADJUSTMENT only — the "สั่งซื้อภายใน" date the composed description prints. */
        LocalDate adjustmentDeadline,
        /** ADJUSTMENT only — a FLAT baht amount, as the alternative to a percent. Positive; the row prints it negative.
         * Exactly one of this and adjustmentPct must be given. */
        @DecimalMax("99999999") BigDecimal adjustmentAmount,

        /**
         * The EXISTING item's id (V170 item pictures), exactly as
         * {@code DealQuotationItemDto#id} served it — optional, and meaningful on UPDATE only.
         *
         * <p>{@code PUT /api/deal-quotations/{id}} keeps item ids STABLE: an input whose {@code id}
         * matches one of THIS quotation's current item ids — and is not already claimed by an
         * earlier item in the same payload — is UPDATED IN PLACE (same {@code
         * quotation_item_id}), so its picture (and its {@code /items/{itemId}/picture} URL)
         * survives the save untouched. An input with a null id, a foreign id (another quotation's),
         * a stale id (no longer one of this quotation's rows), or a duplicate of an id already
         * claimed earlier in the same payload is INSERTED as a new row instead, with no picture.
         * Any of this quotation's rows not claimed by the payload is deleted, and its picture is
         * dropped unless another row (e.g. a parent revision sharing it) still references it.
         * Ignored on create and by calculate-line.
         */
        Long id,

        /**
         * V176: the supplier-stated square metres in ONE box — the
         * factor an ENGLISH per-sqm quotation prints its quantity from ({@code boxes × sqmPerBox},
         * 2dp). Optional on the wire; stored on every TILE row that carries it, and REQUIRED (with
         * {@code piecesPerBox}) only for SPECIAL_SQM on an EN document. {@code @Digits} matches
         * {@code sales.quotation_item.sqm_per_box}'s NUMERIC(10,6).
         */
        @DecimalMin("0") @DecimalMax("9999") @Digits(integer = 4, fraction = 6) BigDecimal sqmPerBox,

        /**
         * "Sell loose pieces". TILE rows only, meaningful only when
         * {@code piecesPerBox} is set. Nullable — {@code null} reads as {@code true}
         * (round the piece count up to the next full box). {@code false} sells exactly the
         * wastage-adjusted piece count, unrounded — see {@code WastageCalculator.Input}'s own
         * Javadoc for the arithmetic and {@code DealQuotationService#requireBoxDataForPerSqm} for
         * why it is REFUSED (400) together with an English per-sqm price mode, which has no way to
         * express a loose-piece quantity in square metres.
         */
        Boolean roundToFullBox,

        /**
         * V192.2 — "แก้เป็น ตร.ม. รวม VAT ทุกแบบ". TILE rows on a THAI
         * document: the list price (ราคาตั้ง) in บาท per ตร.ม., INCLUDING VAT, exactly as sales read
         * it off their price lists. When present the server DERIVES the per-แผ่น list price from it
         * ({@code WastageCalculator#perPieceExVatFromSqmIncVat} — the rule ราคาพิเศษ has always
         * used) and a {@link #unitPrice} sent beside it is not consulted, so the stored row's two
         * figures can never disagree. Null means the row still states its list price per แผ่น in
         * {@link #unitPrice}: every request before this field existed, the English form, the
         * pricing-request path.
         *
         * <p>Stored verbatim ({@code sales.quotation_item.list_price_sqm}) and served back on
         * {@code DealQuotationItemDto#listPriceSqm}, because the conversion cannot be undone — on a
         * 10×10 tile 1,800 per ตร.ม. is 16.82 a piece, and 16.82 a piece is 1,799.74 per ตร.ม.
         * {@code @Digits} matches that column's NUMERIC(12,2), the same reasoning as
         * {@link #specialPriceSqm}. Refused (400) on an English document, where "รวม VAT" means
         * nothing, and when the row has no area per piece to convert with.
         */
        @DecimalMax("9999999") @Digits(integer = 10, fraction = 2) BigDecimal listPriceSqm,

        /** The same, for the net price in DIRECT_NET mode (ราคาสุทธิ): บาท per ตร.ม. Read only in DIRECT_NET — sent
         * under another mode it prices nothing and is not stored, exactly as #specialPriceSqm is only read in its own. */
        @DecimalMax("9999999") @Digits(integer = 10, fraction = 2) BigDecimal directNetPriceSqm,

        /**
         * This row's OWN price mode — "NET" | "SPECIAL_SQM" | "DIRECT_NET" — on a document whose
         * {@code priceMode} is {@code MIXED} (V192.5: "อยากให้เลือกการคิดราคาแต่ละข้อไม่เหมือนกันได้").
         * Required on every TILE row of such a document,
         * where it decides exactly what the document's mode decides on a single-mode one: which
         * of the row's price fields are read, how its net is worked out, what its ส่วนลด cell
         * prints.
         *
         * <p>IGNORED on a document that is not MIXED — the header's mode governs every row there,
         * and none is stored on the row — and on PLAIN / ADJUSTMENT rows, which have no price mode
         * at all. Never {@code MIXED} itself: a row is always priced in exactly one way.
         *
         * <p>{@code calculate-line}, which has no document to read a mode off, uses this when it
         * is present and otherwise infers the mode from which price fields the row carries.
         */
        @Pattern(regexp = "NET|SPECIAL_SQM|DIRECT_NET",
            message = "วิธีคิดราคาของรายการต้องเป็น NET, SPECIAL_SQM หรือ DIRECT_NET")
        String priceMode,

        /** TILE rows: "IN_THAILAND" marks a line shipped from Thai stock (จากสต็อก). IN_TRANSIT is a
         * pricing-request-only value (it carries an ETA), never accepted here. A pricing-request-origin
         * row ignores this: its pricing-request line is the truth. */
        @Pattern(regexp = "IN_THAILAND", message = "stockSource ต้องเป็น IN_THAILAND หรือว่าง")
        String stockSource,
        /** V232 — the approved quotation item this line reuses at its approved price (add-on orders only); null otherwise. */
        Long sourceQuotationItemId,
        /** V251 -- optional note printed in parentheses after this item's import lead time; trimmed, blank = null. */
        @Size(max = 200) String leadTimeNote,
        /** #155 -- PLAIN rows only: "FREIGHT" | "CUTTING" | "OTHER", which decides the หมายเหตุ a Thai document with no
         * tile row prints (DealQuotationRenderAdapter#kindRemarkLines). Null on every older row: notes print as before. */
        @Pattern(regexp = "FREIGHT|CUTTING|OTHER", message = "ประเภทรายการต้องเป็น FREIGHT, CUTTING หรือ OTHER")
        String plainKind
    ) {
        /** The pre-V251 canonical shape (no #leadTimeNote) -- kept so every existing construction site compiles unchanged. */
        public ItemInput(
            String locationLabel,
            Long catalogPriceId,
            String productCode,
            String brand,
            String model,
            String color,
            String texture,
            String sizeText,
            BigDecimal thicknessMm,
            BigDecimal sqmPerPiece,
            String quantityMode,
            BigDecimal areaSqm,
            Integer piecesInput,
            String wastageMode,
            BigDecimal wastageValue,
            Integer piecesPerBox,
            BigDecimal unitPrice,
            BigDecimal discountPct,
            String originCountry,
            Integer leadTimeMinDays,
            Integer leadTimeMaxDays,
            String itemNotes,
            String lineType,
            String description,
            BigDecimal quantity,
            String unit,
            BigDecimal specialPriceSqm,
            BigDecimal directNetPrice,
            BigDecimal adjustmentPct,
            LocalDate adjustmentDeadline,
            BigDecimal adjustmentAmount,
            Long id,
            BigDecimal sqmPerBox,
            Boolean roundToFullBox,
            BigDecimal listPriceSqm,
            BigDecimal directNetPriceSqm,
            String priceMode,
            String stockSource,
            Long sourceQuotationItemId) {
            this(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText, thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays, itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice, adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox, listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, null, null);
        }

        /** The pre-V232 canonical shape (with #stockSource, no #sourceQuotationItemId) -- kept so every existing construction site compiles unchanged. */
        public ItemInput(
            String locationLabel, Long catalogPriceId, String productCode, String brand, String model,
            String color, String texture, String sizeText, BigDecimal thicknessMm, BigDecimal sqmPerPiece,
            String quantityMode, BigDecimal areaSqm, Integer piecesInput, String wastageMode,
            BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice, BigDecimal discountPct,
            String originCountry, Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            String lineType, String description, BigDecimal quantity, String unit,
            BigDecimal specialPriceSqm, BigDecimal directNetPrice, BigDecimal adjustmentPct,
            LocalDate adjustmentDeadline, BigDecimal adjustmentAmount, Long id, BigDecimal sqmPerBox,
            Boolean roundToFullBox, BigDecimal listPriceSqm, BigDecimal directNetPriceSqm, String priceMode,
            String stockSource) {
            this(
                locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox,
                listPriceSqm, directNetPriceSqm, priceMode, stockSource, null);
        }

        /** The pre-stockSource canonical shape: no stock declaration (null = สั่งนำเข้า). */
        public ItemInput(
            String locationLabel, Long catalogPriceId, String productCode, String brand, String model,
            String color, String texture, String sizeText, BigDecimal thicknessMm, BigDecimal sqmPerPiece,
            String quantityMode, BigDecimal areaSqm, Integer piecesInput, String wastageMode,
            BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice, BigDecimal discountPct,
            String originCountry, Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            String lineType, String description, BigDecimal quantity, String unit,
            BigDecimal specialPriceSqm, BigDecimal directNetPrice, BigDecimal adjustmentPct,
            LocalDate adjustmentDeadline, BigDecimal adjustmentAmount, Long id, BigDecimal sqmPerBox,
            Boolean roundToFullBox, BigDecimal listPriceSqm, BigDecimal directNetPriceSqm, String priceMode) {
            this(
                locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox,
                listPriceSqm, directNetPriceSqm, priceMode, null);
        }

        /** This row carrying {@code value} as its {@link #stockSource}, everything else unchanged. */
        public ItemInput withStockSource(String value) {
            return new ItemInput(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox,
                listPriceSqm, directNetPriceSqm, priceMode, value, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** This row carrying {@code value} as its {@link #sourceQuotationItemId}, everything else unchanged. */
        public ItemInput withSourceQuotationItemId(Long value) {
            return new ItemInput(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox,
                listPriceSqm, directNetPriceSqm, priceMode, stockSource, value, leadTimeNote, plainKind);
        }

        /** The pre-V192.5 canonical shape (no per-row {@link #priceMode}) — kept so every existing
         * construction site compiles unchanged. Defaults it to null: the row is priced in its
         * document's mode, which is what every one of those sites means. */
        public ItemInput(
            String locationLabel, Long catalogPriceId, String productCode, String brand, String model,
            String color, String texture, String sizeText, BigDecimal thicknessMm, BigDecimal sqmPerPiece,
            String quantityMode, BigDecimal areaSqm, Integer piecesInput, String wastageMode,
            BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice, BigDecimal discountPct,
            String originCountry, Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            String lineType, String description, BigDecimal quantity, String unit,
            BigDecimal specialPriceSqm, BigDecimal directNetPrice, BigDecimal adjustmentPct,
            LocalDate adjustmentDeadline, BigDecimal adjustmentAmount, Long id, BigDecimal sqmPerBox,
            Boolean roundToFullBox, BigDecimal listPriceSqm, BigDecimal directNetPriceSqm) {
            this(
                locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox,
                listPriceSqm, directNetPriceSqm, null);
        }

        /** This row stating newPriceMode as its own price mode, everything else unchanged — see #priceMode. */
        public ItemInput withPriceMode(String newPriceMode) {
            return new ItemInput(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox,
                listPriceSqm, directNetPriceSqm, newPriceMode, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** The pre-V192.2 canonical shape (no {@link #listPriceSqm}/{@link #directNetPriceSqm}) — kept
         * so every existing construction site compiles unchanged. Defaults both to null: the row
         * states its prices per แผ่น, which is what every one of those sites means. */
        public ItemInput(
            String locationLabel, Long catalogPriceId, String productCode, String brand, String model,
            String color, String texture, String sizeText, BigDecimal thicknessMm, BigDecimal sqmPerPiece,
            String quantityMode, BigDecimal areaSqm, Integer piecesInput, String wastageMode,
            BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice, BigDecimal discountPct,
            String originCountry, Integer leadTimeMinDays, Integer leadTimeMaxDays, String itemNotes,
            String lineType, String description, BigDecimal quantity, String unit,
            BigDecimal specialPriceSqm, BigDecimal directNetPrice, BigDecimal adjustmentPct,
            LocalDate adjustmentDeadline, BigDecimal adjustmentAmount, Long id, BigDecimal sqmPerBox,
            Boolean roundToFullBox) {
            this(
                locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, directNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox, null,
                null);
        }

        /** This row with its two per-แผ่น prices replaced, and everything else — the typed per-ตร.ม. figures included —
         * unchanged. DealQuotationService uses it to turn a row priced per ตร.ม. into the per-แผ่น shape every rule
         * below it already works with, in ONE place, before any of them runs. */
        public ItemInput withPerPiecePrices(BigDecimal newUnitPrice, BigDecimal newDirectNetPrice) {
            return new ItemInput(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode, wastageValue,
                piecesPerBox, newUnitPrice, discountPct, originCountry, leadTimeMinDays, leadTimeMaxDays,
                itemNotes, lineType, description, quantity, unit, specialPriceSqm, newDirectNetPrice,
                adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, roundToFullBox,
                listPriceSqm, directNetPriceSqm, priceMode, stockSource, sourceQuotationItemId, leadTimeNote, plainKind);
        }

        /** The pre-loose-pieces canonical shape (with #sqmPerBox, no #roundToFullBox) — kept so every existing
         * construction site compiles unchanged. Defaults roundToFullBox to null, which reads as true. */
        public ItemInput(String locationLabel, Long catalogPriceId, String productCode, String brand,
                         String model, String color, String texture, String sizeText,
                         BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode,
                         BigDecimal areaSqm, Integer piecesInput, String wastageMode,
                         BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice,
                         BigDecimal discountPct, String originCountry, Integer leadTimeMinDays,
                         Integer leadTimeMaxDays, String itemNotes, String lineType, String description,
                         BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
                         BigDecimal directNetPrice, BigDecimal adjustmentPct, LocalDate adjustmentDeadline,
                         BigDecimal adjustmentAmount, Long id, BigDecimal sqmPerBox) {
            this(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode,
                wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, lineType, description, quantity, unit, specialPriceSqm,
                directNetPrice, adjustmentPct, adjustmentDeadline, adjustmentAmount, id, sqmPerBox, null);
        }

        /** The pre-V176 canonical shape (with #id, no #sqmPerBox/ #roundToFullBox) — kept so every existing
         * construction site compiles unchanged. */
        public ItemInput(String locationLabel, Long catalogPriceId, String productCode, String brand,
                         String model, String color, String texture, String sizeText,
                         BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode,
                         BigDecimal areaSqm, Integer piecesInput, String wastageMode,
                         BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice,
                         BigDecimal discountPct, String originCountry, Integer leadTimeMinDays,
                         Integer leadTimeMaxDays, String itemNotes, String lineType, String description,
                         BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
                         BigDecimal directNetPrice, BigDecimal adjustmentPct, LocalDate adjustmentDeadline,
                         BigDecimal adjustmentAmount, Long id) {
            this(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode,
                wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, lineType, description, quantity, unit, specialPriceSqm,
                directNetPrice, adjustmentPct, adjustmentDeadline, adjustmentAmount, id, null);
        }

        /** The v3 shape — every field except #id; see the class-level note on the legacy constructors below. Defaults
         * id to null (a brand-new item, no picture). */
        public ItemInput(String locationLabel, Long catalogPriceId, String productCode, String brand,
                         String model, String color, String texture, String sizeText,
                         BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode,
                         BigDecimal areaSqm, Integer piecesInput, String wastageMode,
                         BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice,
                         BigDecimal discountPct, String originCountry, Integer leadTimeMinDays,
                         Integer leadTimeMaxDays, String itemNotes, String lineType, String description,
                         BigDecimal quantity, String unit, BigDecimal specialPriceSqm,
                         BigDecimal directNetPrice, BigDecimal adjustmentPct, LocalDate adjustmentDeadline,
                         BigDecimal adjustmentAmount) {
            this(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode,
                wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes, lineType, description, quantity, unit, specialPriceSqm,
                directNetPrice, adjustmentPct, adjustmentDeadline, adjustmentAmount, (Long) null);
        }

        /** The pre-v3 22-argument shape, kept so the many existing call sites (and every test that builds a plain tile
         * row) compile unchanged — the SAME device, for the same reason, as QuotationRenderModel.Signatories'
         * 5-argument legacy constructor. */
        public ItemInput(String locationLabel, Long catalogPriceId, String productCode, String brand,
                         String model, String color, String texture, String sizeText,
                         BigDecimal thicknessMm, BigDecimal sqmPerPiece, String quantityMode,
                         BigDecimal areaSqm, Integer piecesInput, String wastageMode,
                         BigDecimal wastageValue, Integer piecesPerBox, BigDecimal unitPrice,
                         BigDecimal discountPct, String originCountry, Integer leadTimeMinDays,
                         Integer leadTimeMaxDays, String itemNotes) {
            this(locationLabel, catalogPriceId, productCode, brand, model, color, texture, sizeText,
                thicknessMm, sqmPerPiece, quantityMode, areaSqm, piecesInput, wastageMode,
                wastageValue, piecesPerBox, unitPrice, discountPct, originCountry, leadTimeMinDays,
                leadTimeMaxDays, itemNotes,
                null, null, null, null, null, null, null, null, null, (Long) null);
        }
    }

    /**
     * {@code contactId} is the ผู้ติดต่อ picked for this quotation, and it is OPTIONAL. No default
     * is applied. A create with none stores a blank snapshot, and an update
     * with none keeps the draft's own contact. The deal's {@code sales.ticket.contact_id} is never
     * inherited.
     *
     * ⚠️ Resolving to a contact is not REQUIRED, so create/update/submit do not refuse a quotation
     * with no contact anywhere in the resolution chain. The server writes the picked contact's
     * name to ordered_by_name (stored only, never printed) and ignores {@code orderedByName}.
     * A contact id that IS given (or kept from the draft) must still belong
     * to the deal's customer, refused as 400 otherwise; its name/phone/email are snapshotted onto
     * the quotation same as before (V167). Enforced in {@code DealQuotationService#resolveContact},
     * not by bean validation, because the customer check is a DB lookup.
     */
    public record UpsertDealQuotationRequest(
        Long contactId,
        @Size(max = 20) String deptCode,
        @Size(max = 20) String unitCode,
        LocalDate offerDate,
        @Min(0) @Max(100) Integer depositPercent,
        // "CREDIT" | "ON_DELIVERY"
        @Pattern(regexp = "CREDIT|ON_DELIVERY", message = "ต้องเป็น CREDIT หรือ ON_DELIVERY")
        String remainderMode,
        @Min(0) @Max(365) Integer creditDays,
        @Min(1) @Max(365) Integer validityDays,
        /**
         * V178: "DAYS" (default when null) | "DATE" — remark 7's
         * second variant, กำหนดยืนยันราคา by an exact calendar date rather than a day count.
         * {@code null}/blank means DAYS, same device as {@code priceMode}/{@code
         * documentLanguage} above. On UPDATE a missing value keeps the STORED mode, for the SAME
         * reason those two fields do (see {@code DealQuotationService#update}) — a client that
         * omits it must not silently flip a DATE document back to counting days from today.
         */
        @Pattern(regexp = "DAYS|DATE", message = "ต้องเป็น DAYS หรือ DATE") String validityMode,
        /** DATE mode only — the exact "ภายในวันที่" deadline. Required by DealQuotationService when validityMode
         * resolves to DATE; ignored (stored NULL) in DAYS mode. */
        LocalDate validityUntil,
        @Size(max = 4000) String customerNotes,
        /**
         * "NET" | "SPECIAL_SQM" | "DIRECT_NET".
         *
         * <p><b>null means different things on create and update</b>. On CREATE it
         * means NET — a brand-new document with no mode chosen is a NET document. On UPDATE it
         * means KEEP THE STORED MODE, because defaulting to NET there silently reprices every
         * SPECIAL_SQM/DIRECT_NET row the moment a client PUTs without this field. See
         * {@code DealQuotationService#update}.
         *
         * <p>PER-QUOTATION rather than per-item on purpose: in the owner's
         * documents every tile row in a document uses the same mode, so one selector is the least
         * typing. PLAIN rows always carry a direct price and ignore this, which is what still lets
         * a document mix a ราคาพิเศษ tile with a freight line.
         *
         * <p>"MIXED" (V192.5) is the document that says the
         * opposite: no single mode, each TILE row states its own in {@link ItemInput#priceMode}.
         * Thai, direct-deal documents only. One mode for the
         * whole document is still the default and still what most documents are; MIXED is the
         * rep's explicit choice for the document that needs both.
         */
        @Pattern(regexp = "NET|SPECIAL_SQM|DIRECT_NET|MIXED",
            message = "ต้องเป็น NET, SPECIAL_SQM, DIRECT_NET หรือ MIXED")
        String priceMode,
        /** "TH" (default when null) | "EN" — quotation v3b (V169). TH prints the Thai F-SM-002 with its 7% VAT row; EN
         * prints the English F-SM-008 in USD with NO VAT row. The ONE thing the rep picks: currency and the VAT
         * treatment both default from it. */
        @Pattern(regexp = "TH|EN", message = "ต้องเป็น TH หรือ EN")
        String documentLanguage,
        /**
         * "THB" | "USD" — optional; defaults from {@code documentLanguage} (TH→THB, EN→USD) in
         * {@code DealQuotationService#resolveCurrency}, which also REFUSES a combination the forms
         * do not have (a THB English document or a USD Thai one). Kept on the wire rather than
         * being purely derived so allowing "EN document billed in THB" later is a service change,
         * not another schema column.
         */
        @Pattern(regexp = "THB|USD", message = "ต้องเป็น THB หรือ USD")
        String currency,
        /**
         * V179 — PRINT-ONLY override: when non-null, the ผู้พิมพ์
         * signature slot prints THIS employee's name instead of the real {@code createdBy}'s. Does
         * NOT change who created the document, who may edit it, or anything about access/commission.
         * Must name an active employee in the eligible union (sales-division member OR a
         * {@code CREATE_QUOTATION} grant holder — {@code DealQuotationService}
         * {@code #requireEligibleDisplayEmployeeId}) or the request is refused with 400. Null (the
         * default) means "use the real name".
         */
        Long printedByDisplayId,
        /** V179 — PRINT-ONLY override: when non-null, the พนักงานขาย signature slot AND the header "Sales/{name}
         * T.{phone}" line print THIS employee's name+phone instead of the real salesRepId's. Does NOT change who owns
         * the deal or who earns commission on it. */
        Long salesRepDisplayId,
        /**
         * The project name, an editable header field (a rep must be able to correct a typo): the
         * editor always sends its current value (blank included), so a null here is a real
         * request to CLEAR it, not "leave alone" (unlike {@link #printedByDisplayId}/{@link
         * #salesRepDisplayId} just above). {@code null} on CREATE falls back to the deal's
         * own {@code ticket.projectName()} (for any caller that does not send
         * this field at all — see {@code DealQuotationService#create}).
         */
        @Size(max = 200) String projectName,
        /**
         * V180 — "ไม่เติม “คุณ” หน้าชื่อผู้สั่งซื้อ": when true,
         * {@code DealQuotationRenderAdapter}'s attn line never prefixes "คุณ" onto the ผู้สั่งซื้อ
         * contact name, for a deal whose contact is genuinely a department/section name ("ฝ่าย
         * จัดซื้อ") rather than a person. Nullable on the wire and treated as {@code false} when
         * absent (see {@code DealQuotationService#resolveOmitContactHonorific}) — UNticked is the
         * default for every new quotation, and is NOT remembered in {@code quotationPrefs} (unlike
         * depositPercent/remainderMode/etc.), so it never silently carries over from a previous
         * document.
         */
        Boolean omitContactHonorific,
        /**
         * V181, "ไม่รับมัดจำ" — one of
         * {@link WastageCalculator#FULL_PAYMENT_TERM_BEFORE_DELIVERY}/
         * {@link WastageCalculator#FULL_PAYMENT_TERM_ON_DELIVERY}/
         * {@link WastageCalculator#FULL_PAYMENT_TERM_ON_OR_BEFORE_DELIVERY}/
         * {@link WastageCalculator#FULL_PAYMENT_TERM_CREDIT} (which keeps {@code creditDays}), meaningful ONLY on a
         * document whose {@link #depositPercent} resolves to exactly 0 ("ไม่รับมัดจำ" ticked) —
         * {@code DealQuotationService#resolveFullPaymentTerm} forces it back to null on any other
         * deposit percentage, so a rep who unticks "ไม่รับมัดจำ" can never leave a stale term
         * attached to a document that now names an ordinary percentage deposit. Null/blank on a
         * zero-deposit DRAFT is allowed (the rep has not picked one yet); {@code submit()} refuses
         * to advance such a document until one is chosen. An unrecognised code is rejected here by
         * bean validation (400), before the service ever sees it.
         */
        @Pattern(regexp = "BEFORE_DELIVERY|ON_DELIVERY|ON_OR_BEFORE_DELIVERY|CREDIT",
            message = "ต้องเป็น BEFORE_DELIVERY, ON_DELIVERY, ON_OR_BEFORE_DELIVERY หรือ CREDIT")
        String fullPaymentTerm,
        /**
         * IGNORED. {@code DealQuotationService} writes {@code ordered_by_name} (stored only, never
         * printed) from the
         * resolved {@link #contactId} on every DRAFT save (null when no contact is picked) and never
         * reads this field. It stays on the wire, still size-checked, so an older client's request
         * is not refused.
         */
        @Size(max = 255) String orderedByName,
        /**
         * V192.1 — "ไม่แสดงชื่อโครงการในใบเสนอราคา": when true the
         * printed document carries no "Project : …" line ({@link #projectName} itself is still
         * stored and still shown in the editor, the register and on the deal).
         *
         * <p><b>null means different things on create and update</b>, the same split
         * {@link #priceMode} documents and for the same reason. On CREATE it means false — a
         * brand-new document prints its project. On UPDATE it means KEEP THE STORED CHOICE. That is
         * deliberately NOT {@link #omitContactHonorific}'s "missing clears it": a browser tab still
         * running a bundle from before this field existed sends no value at all, and reading that
         * as false would silently start PRINTING a project name a rep had chosen to hide, on a
         * customer document, the first time anyone saved from the stale tab. The editor itself
         * always sends an explicit true/false.
         */
        Boolean hideProjectName,
        /**
         * V192.3 — the customer's phone, typed in the editor. Shown on the quotation's details and,
         * when filled, printed on the document's customer contact line.
         * Free text (an extension or several numbers is normal), optional. The editor always sends
         * its current value, so a null/blank on a PUT clears it.
         *
         * <p>Deliberately carries no bean-validation annotation: the value is trimmed first and a
         * blank one is not an error, so the 50-character limit is enforced by
         * {@code DealQuotationService} on the trimmed value.
         */
        String orderedByPhone,
        /** V192.3 — the email beside {@link #orderedByPhone}; same printed-when-filled,
         * clears-on-blank contract. Its shape and 254-character limit are likewise enforced by
         * {@code DealQuotationService} after trimming, not here. */
        String orderedByEmail,
        /**
         * ผู้รับใบเสนอราคา (quotation ↔ deal linking), persisted to the existing
         * {@code sales.quotation.recipient_type} (V52). {@code DESIGNER | OWNER | BUYER} only —
         * {@code UNSPECIFIED} is the legacy bucket and is never accepted from a client.
         *
         * <p>On CREATE (every create is a {@code DEAL_DIRECT} row) it is REQUIRED: missing/blank →
         * 400. On UPDATE, omitted/null keeps the stored value; a value is accepted only on a
         * {@code DRAFT} {@code DEAL_DIRECT} quotation (409 on any other status, 409 on a
         * {@code PRICING_REQUEST} row — whose recipient belongs to its คำขอราคา). Validated in
         * {@code DealQuotationService}, not by a bean annotation, so the refusal carries the
         * service's own Thai sentence rather than {@code ApiExceptionHandler#fieldMessage}'s
         * "field + default message" shape.
         */
        String recipientType,
        /**
         * The picked ผู้ติดต่อ may be cleared per quotation (the rep
         * picks, changes or clears it on each quotation). {@link #contactId} null on UPDATE keeps
         * the draft's own contact, so clearing needs its own signal: {@code true} on UPDATE stores
         * a blank contact snapshot whatever {@link #contactId} says, and with it a null signature
         * name. Optional; null/false has no effect. Ignored on CREATE (nothing to clear).
         */
        Boolean clearContact,
        @NotEmpty List<@Valid ItemInput> items,
        /** V204 (docs/decisions/deal-party-model.md): the {@code sales.deal_party} this document is for. CREATE
         * only: the party must belong to the deal; it fixes the recipient (its role), the customer/contact
         * snapshot (its customer, not the deal's) and the number family. Null keeps the pre-V204 behaviour
         * (the deal's own customer). Ignored on UPDATE: a document never changes party. */
        Long partyId,
        /** V278, "รับมัดจำ": ORDER (เมื่อสั่งซื้อสินค้า) or RESERVE (เพื่อยืนยันการจองสินค้า, no IR). Optional: null/blank
         * means ORDER on create and KEEP THE STORED KIND on update (a stale tab never resets it). */
        @Pattern(regexp = "^$|ORDER|RESERVE", message = "ต้องเป็น ORDER หรือ RESERVE")
        String depositKind
    ) {
        /** The pre-V278 canonical shape (no {@link #depositKind}). */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          String projectName, Boolean omitContactHonorific,
                                          String fullPaymentTerm, String orderedByName,
                                          Boolean hideProjectName, String orderedByPhone,
                                          String orderedByEmail, String recipientType, Boolean clearContact,
                                          List<ItemInput> items, Long partyId) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, clearContact, items, partyId, null);
        }

        /** The pre-clearContact canonical shape (no {@link #clearContact}) — kept so every existing
         * construction site (tests, mostly) compiles unchanged. Defaults it to null: no clearing. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          String projectName, Boolean omitContactHonorific,
                                          String fullPaymentTerm, String orderedByName,
                                          Boolean hideProjectName, String orderedByPhone,
                                          String orderedByEmail, String recipientType, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, null, items, null);
        }

        /** The shape without {@link #recipientType} — kept so every
         * existing construction site (tests, mostly) compiles unchanged. Defaults recipientType to
         * null, which on UPDATE means "keep the stored recipient" and on CREATE is refused (400) — a
         * fixture that creates must say who the quotation is for, via {@link #withRecipientType}. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          String projectName, Boolean omitContactHonorific,
                                          String fullPaymentTerm, String orderedByName,
                                          Boolean hideProjectName, String orderedByPhone,
                                          String orderedByEmail, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, null, items);
        }

        /** The pre-V192.3 canonical shape (no {@link #orderedByPhone}/{@link #orderedByEmail}) —
         * kept so every existing construction site (tests, mostly) compiles unchanged. Defaults
         * both to null: no phone, no email, which is what every one of those sites means. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          String projectName, Boolean omitContactHonorific,
                                          String fullPaymentTerm, String orderedByName,
                                          Boolean hideProjectName, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, hideProjectName, null, null, null, items);
        }

        /** The pre-V192.1 canonical shape (no {@link #hideProjectName}) — kept so every existing
         * construction site (tests, mostly) compiles unchanged. Defaults it to null: "say nothing",
         * i.e. print the project on create and keep the stored choice on update. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          String projectName, Boolean omitContactHonorific,
                                          String fullPaymentTerm, String orderedByName, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, null, items);
        }

        /** Copy with only {@link #recipientType} replaced — every other field unchanged. */
        /** This request addressed to a deal party (V204). */
        public UpsertDealQuotationRequest withPartyId(Long newPartyId) {
            return new UpsertDealQuotationRequest(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode, documentLanguage, currency,
                printedByDisplayId, salesRepDisplayId, projectName, omitContactHonorific, fullPaymentTerm, orderedByName,
                hideProjectName, orderedByPhone, orderedByEmail, recipientType, clearContact, items, newPartyId, depositKind);
        }

        public UpsertDealQuotationRequest withRecipientType(String newRecipientType) {
            return new UpsertDealQuotationRequest(contactId, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, newRecipientType, clearContact, items, partyId, depositKind);
        }

        /** Copy with only {@link #hideProjectName} replaced — every other field unchanged. */
        public UpsertDealQuotationRequest withHideProjectName(Boolean newHideProjectName) {
            return new UpsertDealQuotationRequest(contactId, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, newHideProjectName,
                orderedByPhone, orderedByEmail, recipientType, clearContact, items, partyId, depositKind);
        }

        /** Copy with only {@link #depositKind} replaced — every other field unchanged. */
        public UpsertDealQuotationRequest withDepositKind(String newDepositKind) {
            return new UpsertDealQuotationRequest(contactId, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, clearContact, items, partyId, newDepositKind);
        }

        /** Copy with only {@link #clearContact} replaced — every other field unchanged. */
        public UpsertDealQuotationRequest withClearContact(Boolean newClearContact) {
            return new UpsertDealQuotationRequest(contactId, deptCode, unitCode, offerDate, depositPercent,
                remainderMode, creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, orderedByName, hideProjectName,
                orderedByPhone, orderedByEmail, recipientType, newClearContact, items, partyId, depositKind);
        }

        /** The pre-orderedByName shape (today's canonical, minus #orderedByName) — kept so every existing construction
         * site (tests, mostly) compiles unchanged. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          String projectName, Boolean omitContactHonorific,
                                          String fullPaymentTerm, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                omitContactHonorific, fullPaymentTerm, null, items);
        }

        /** The pre-V180/V181 shape (no #omitContactHonorific/#fullPaymentTerm) — kept so every existing construction
         * site (tests, mostly) compiles unchanged. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          String projectName, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, projectName,
                null, null, items);
        }

        /** The pre-projectName shape — kept so every existing construction site (tests, mostly) compiles unchanged. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, Long printedByDisplayId, Long salesRepDisplayId,
                                          List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, printedByDisplayId, salesRepDisplayId, null, items);
        }

        /** The pre-V179 shape (no display-name override fields) — kept so every existing construction site (tests,
         * mostly) compiles unchanged. Defaults both to null, which means "use the real name" — today's behaviour for
         * every one of those fixtures. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String validityMode, LocalDate validityUntil,
                                          String customerNotes, String priceMode, String documentLanguage,
                                          String currency, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, validityMode, validityUntil, customerNotes, priceMode,
                documentLanguage, currency, null, null, items);
        }

        /** The pre-v3 shape (no priceMode) — same legacy-constructor device as ItemInput's, defaulting the mode to
         * null, which reads as NET. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String customerNotes,
                                          List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, customerNotes, null, items);
        }

        /** The pre-v3b shape (priceMode but no language/currency) — defaults both to null, which reads as a TH/THB
         * document, i.e. exactly what every v3 client already sends. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String customerNotes,
                                          String priceMode, List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, customerNotes, priceMode, null, null, items);
        }

        /** The pre-V178 shape (no validityMode/validityUntil) — the canonical shape from v3b until this change, kept so
         * every existing call site (mostly tests) compiles unchanged. Defaults both to null, which reads as DAYS mode
         * — exactly what every one of those fixtures means. */
        public UpsertDealQuotationRequest(Long contactId, String deptCode, String unitCode,
                                          LocalDate offerDate, Integer depositPercent,
                                          String remainderMode, Integer creditDays,
                                          Integer validityDays, String customerNotes,
                                          String priceMode, String documentLanguage, String currency,
                                          List<ItemInput> items) {
            this(contactId, deptCode, unitCode, offerDate, depositPercent, remainderMode,
                creditDays, validityDays, null, null, customerNotes, priceMode, documentLanguage,
                currency, items);
        }
    }

    /** {@code PATCH /api/deal-quotations/{id}/items/{itemId}/picture} — move an existing
     * picture between the two placements without re-uploading it. */
    public record PicturePlacementRequest(
        @NotBlank @Pattern(regexp = "BELOW|BESIDE", message = "ต้องเป็น BELOW หรือ BESIDE") String placement
    ) {}

    // There is no dual approval and no second slot to fill on anyone's behalf: one approval,
    // by whoever may act, issues the document.
    /** {@code attachmentIds}: the quotation's own files as the approver saw them; null skips the check. */
    public record ApproveRequest(@Size(max = 2000) String note, List<Long> attachmentIds) {
        public ApproveRequest(String note) {
            this(note, null);
        }
    }

    public record RejectRequest(@NotBlank @Size(max = 2000) String reason) {}

    public record CancelRequest(@Size(max = 2000) String reason) {}

    /** Optional body of {@code POST /deal-quotations/{id}/undo-confirm-order}. {@code confirmationEventId} (optional) is
     * the confirmation the caller saw (the document chain's {@code order.confirmationEventId}): a later re-confirmation
     * is refused instead of undone. */
    public record UndoOrderConfirmationRequest(@Size(max = 500) String reason, Long confirmationEventId) {}

    /** Customer outcome — mirrors {@code
     * CustomerQuotationRequests.RecordQuotationOutcomeRequest} field-for-field; kept as this
     * package's own record rather than reused across packages, matching this file's existing
     * convention of one self-contained request-record family per quotation engine. {@code
     * outcome} is one of {@code ACCEPTED}/{@code REJECTED}/{@code REVISION_REQUESTED} — validated
     * against {@code DealQuotationService}'s own {@code RECORDABLE_OUTCOMES}, not here. */
    public record RecordOutcomeRequest(
        String outcome,
        @Size(max = 4000) String customerNote,
        String clientRequestId
    ) {}
}
