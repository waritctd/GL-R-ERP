package th.co.glr.hr.stock;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.common.PageRequest;
import th.co.glr.hr.stock.StockDtos.ModelRow;
import th.co.glr.hr.stock.StockDtos.MovementRow;
import th.co.glr.hr.stock.StockDtos.PlaceQty;

/** Reads stock. Every quantity comes from the view {@code sales.stock_on_hand} or from the ledger rows themselves. */
@Repository
public class StockRepository {
    record ModelWithRates(ModelRow model, BigDecimal pcsPerSqm, BigDecimal pcsPerBox) {}

    /** An archived model is hidden only while every place is 0 (AC-16). The search is a plain "contains", so a code holding % or
     * _ is found as typed. */
    private static final String MATCH = """
         WHERE (m.archived_at IS NULL OR EXISTS (SELECT 1 FROM sales.stock_on_hand a
                                                  WHERE a.stock_model_id = m.stock_model_id AND a.qty <> 0))
           AND (:q = '' OR strpos(lower(m.code), :q) > 0 OR strpos(lower(m.name), :q) > 0 OR strpos(lower(m.brand), :q) > 0)
        """;

    private static final String NUMBERS = """
        SELECT m.*, COALESCE(h.qty, 0) AS on_hand, COALESCE(h.negative, FALSE) AS negative, c.last_changed_at
          FROM m
          LEFT JOIN LATERAL (SELECT sum(o.qty) AS qty, bool_or(o.qty < 0) AS negative
                               FROM sales.stock_on_hand o WHERE o.stock_model_id = m.stock_model_id) h ON TRUE
          LEFT JOIN LATERAL (SELECT max(e.created_at) AS last_changed_at
                               FROM sales.stock_movement v JOIN sales.stock_event e USING (stock_event_id)
                              WHERE v.stock_model_id = m.stock_model_id) c ON TRUE
        """;

    /** The catalogue row {@code p} of a stock model {@code m}, by the natural key: price ids change at every price import. */
    private static final String SAME_CATALOG_KEY = """
        p.factory_id = m.catalog_factory_id AND p.product_code = m.catalog_code
        AND p.grade IS NOT DISTINCT FROM m.catalog_grade AND p.size_raw IS NOT DISTINCT FROM m.catalog_size_raw
        AND p.surface IS NOT DISTINCT FROM m.catalog_surface
        """;

    private final NamedParameterJdbcTemplate jdbc;

    public StockRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    int countModels(String q) {
        return jdbc.queryForObject("SELECT count(*) FROM sales.stock_model m" + MATCH, Map.of("q", q), Integer.class);
    }

    List<ModelRow> listModels(String q, PageRequest page) {
        return jdbc.query("WITH m AS (SELECT m.* FROM sales.stock_model m" + MATCH
                + " ORDER BY m.brand, m.code, m.name, m.stock_model_id LIMIT :size OFFSET :offset) " + NUMBERS
                + " ORDER BY m.brand, m.code, m.name, m.stock_model_id",
            new MapSqlParameterSource("q", q).addValue("size", page.size()).addValue("offset", page.offset()),
            (rs, i) -> model(rs).model());
    }

    Optional<ModelWithRates> findModel(long id) {
        return jdbc.query("WITH m AS (SELECT * FROM sales.stock_model WHERE stock_model_id = :id) " + NUMBERS,
            Map.of("id", id), (rs, i) -> model(rs)).stream().findFirst();
    }

    boolean modelExists(long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.stock_model WHERE stock_model_id = :id)", Map.of("id", id), Boolean.class));
    }

    /** The places that hold something, or owe something. A place back at 0 is left out. */
    List<PlaceQty> places(long modelId) {
        return jdbc.query("""
            SELECT p.name, p.kind, o.qty
              FROM sales.stock_on_hand o JOIN sales.stock_place p USING (stock_place_id)
             WHERE o.stock_model_id = :id AND o.qty <> 0
             ORDER BY p.sort_order, p.name
            """, Map.of("id", modelId), (rs, i) -> new PlaceQty(rs.getString(1), rs.getString(2), rs.getBigDecimal(3)));
    }

    int countMovements(long modelId) {
        return jdbc.queryForObject("SELECT count(*) FROM sales.stock_movement WHERE stock_model_id = :id",
            Map.of("id", modelId), Integer.class);
    }

    List<MovementRow> movements(long modelId, PageRequest page) {
        return jdbc.query("""
            SELECT v.stock_movement_id, e.type, p.name AS place, v.qty_delta, v.after, e.occurred_on, e.created_at,
                   NULLIF(TRIM(CONCAT_WS(' ', w.first_name_th, w.last_name_th)), '') AS who, e.reason, e.source_type, e.source_id
              FROM (SELECT x.*, sum(x.qty_delta) OVER (PARTITION BY x.stock_place_id ORDER BY x.stock_movement_id) AS after
                      FROM sales.stock_movement x WHERE x.stock_model_id = :id) v
              JOIN sales.stock_event e USING (stock_event_id)
              JOIN sales.stock_place p USING (stock_place_id)
              JOIN hr.employee w ON w.employee_id = e.created_by
             ORDER BY v.stock_movement_id DESC LIMIT :size OFFSET :offset
            """, new MapSqlParameterSource("id", modelId).addValue("size", page.size()).addValue("offset", page.offset()),
            (rs, i) -> new MovementRow(rs.getLong("stock_movement_id"), StockEventType.valueOf(rs.getString("type")),
                rs.getString("place"), rs.getBigDecimal("qty_delta"), rs.getBigDecimal("after"),
                rs.getObject("occurred_on", LocalDate.class), rs.getObject("created_at", OffsetDateTime.class),
                rs.getString("who"), rs.getString("reason"), rs.getString("source_type"), rs.getObject("source_id", Long.class)));
    }

    /** The stock model of a งาน line, through the catalogue row it was picked from (also when that row is archived by now). */
    public Optional<Long> findModelIdForTicketItem(long ticketItemId) {
        return jdbc.query("SELECT m.stock_model_id FROM sales.ticket_item t"
                + " JOIN price_catalog.product_prices p ON p.price_id = t.catalog_price_id"
                + " JOIN sales.stock_model m ON " + SAME_CATALOG_KEY + " WHERE t.item_id = :id",
            Map.of("id", ticketItemId), (rs, i) -> rs.getLong(1)).stream().findFirst();
    }

    /** The price row a stock model has today: the same key in the factory's ACTIVE version. */
    public Optional<Long> findCurrentPriceId(long stockModelId) {
        return jdbc.query("SELECT p.price_id FROM sales.stock_model m"
                + " JOIN price_catalog.product_prices p ON " + SAME_CATALOG_KEY
                + " JOIN price_catalog.price_list_versions v ON v.version_id = p.version_id AND v.status = 'ACTIVE'"
                + " WHERE m.stock_model_id = :id ORDER BY p.price_id DESC",
            Map.of("id", stockModelId), (rs, i) -> rs.getLong(1)).stream().findFirst();
    }

    private static ModelWithRates model(ResultSet rs) throws SQLException {
        BigDecimal onHand = rs.getBigDecimal("on_hand");
        BigDecimal perSqm = rs.getBigDecimal("pcs_per_sqm");
        BigDecimal perBox = rs.getBigDecimal("pcs_per_box");
        return new ModelWithRates(new ModelRow(rs.getLong("stock_model_id"), rs.getString("brand"), rs.getString("code"),
            rs.getString("name"), rs.getString("size_label"), rs.getString("grade"), rs.getString("surface"),
            rs.getString("collection"), rs.getString("color"), rs.getString("look"), onHand,
            StockDtos.toSqm(onHand, perSqm), StockDtos.toBoxes(onHand, perBox), rs.getTimestamp("counted_at") != null,
            rs.getBoolean("negative"), rs.getObject("last_changed_at", OffsetDateTime.class)), perSqm, perBox);
    }
}
