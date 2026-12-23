package th.co.glr.hr.stock;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import th.co.glr.hr.stock.StockEventCommand.Line;

/** The SQL behind {@link StockLedger}. Package private on purpose: nothing else writes ledger rows. */
@Repository
class StockLedgerRepository {
    record EventRow(long id, StockEventType type, String sourceType, Long sourceId, Long reversesEventId) {}

    record PlaceRow(String kind, boolean archived) {}

    private static final String EVENT = """
        SELECT stock_event_id, type, source_type, source_id, reverses_event_id FROM sales.stock_event WHERE """;

    private final NamedParameterJdbcTemplate jdbc;

    StockLedgerRepository(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Locks the models in id order, so two events on the same models queue instead of deadlocking. Returns id to archived. */
    Map<Long, Boolean> lockModels(Collection<Long> ids) {
        Map<Long, Boolean> found = new HashMap<>();
        jdbc.query("""
            SELECT stock_model_id, archived_at IS NOT NULL AS archived
              FROM sales.stock_model WHERE stock_model_id IN (:ids)
             ORDER BY stock_model_id FOR UPDATE
            """, Map.of("ids", ids), rs -> {
                found.put(rs.getLong("stock_model_id"), rs.getBoolean("archived"));
            });
        return found;
    }

    Map<Long, PlaceRow> places(Collection<Long> ids) {
        Map<Long, PlaceRow> found = new HashMap<>();
        jdbc.query("""
            SELECT stock_place_id, kind, archived_at IS NOT NULL AS archived
              FROM sales.stock_place WHERE stock_place_id IN (:ids)
            """, Map.of("ids", ids), rs -> {
                found.put(rs.getLong("stock_place_id"), new PlaceRow(rs.getString("kind"), rs.getBoolean("archived")));
            });
        return found;
    }

    Optional<EventRow> findByRequestKey(String key) {
        return event(EVENT + " request_key = :v", key);
    }

    Optional<EventRow> findById(long id) {
        return event(EVENT + " stock_event_id = :v", id);
    }

    private Optional<EventRow> event(String sql, Object value) {
        return jdbc.query(sql, Map.of("v", value), (rs, i) -> new EventRow(rs.getLong("stock_event_id"),
            StockEventType.valueOf(rs.getString("type")), rs.getString("source_type"),
            rs.getObject("source_id", Long.class), rs.getObject("reverses_event_id", Long.class))).stream().findFirst();
    }

    boolean isReversed(long eventId) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
            "SELECT EXISTS (SELECT 1 FROM sales.stock_event WHERE reverses_event_id = :id)", Map.of("id", eventId), Boolean.class));
    }

    List<Line> lines(long eventId) {
        return jdbc.query("""
            SELECT stock_model_id, stock_place_id, qty_delta FROM sales.stock_movement
             WHERE stock_event_id = :id ORDER BY stock_model_id, stock_place_id
            """, Map.of("id", eventId), (rs, i) -> new Line(rs.getLong(1), rs.getLong(2), rs.getBigDecimal(3)));
    }

    long insertEvent(StockEventCommand c, Long reversesEventId) {
        return jdbc.queryForObject("""
            INSERT INTO sales.stock_event
                (type, occurred_on, reason, source_type, source_id, request_key, reverses_event_id, created_by)
            VALUES (:type, :occurredOn, :reason, :sourceType, :sourceId, :requestKey, :reverses, :actor)
            RETURNING stock_event_id
            """, new MapSqlParameterSource("type", c.type().name()).addValue("occurredOn", c.occurredOn())
                .addValue("reason", c.reason() == null || c.reason().isBlank() ? null : c.reason().trim())
                .addValue("sourceType", c.sourceType()).addValue("sourceId", c.sourceId())
                .addValue("requestKey", c.requestKey()).addValue("reverses", reversesEventId)
                .addValue("actor", c.actorId()), Long.class);
    }

    void insertLines(long eventId, List<Line> lines) {
        jdbc.batchUpdate("""
            INSERT INTO sales.stock_movement (stock_event_id, stock_model_id, stock_place_id, qty_delta)
            VALUES (:event, :model, :place, :qty)
            """, lines.stream().map(l -> new MapSqlParameterSource("event", eventId).addValue("model", l.stockModelId())
                .addValue("place", l.stockPlaceId()).addValue("qty", l.qtyDelta())).toArray(MapSqlParameterSource[]::new));
    }

    /** What each line's place held right after this event, also when the event is an old one found by its key. */
    List<PostedEvent.Result> results(long eventId) {
        return jdbc.query("""
            SELECT m.stock_model_id, m.stock_place_id,
                   (SELECT sum(b.qty_delta) FROM sales.stock_movement b
                     WHERE b.stock_model_id = m.stock_model_id AND b.stock_place_id = m.stock_place_id
                       AND b.stock_movement_id <= m.stock_movement_id) AS after
              FROM sales.stock_movement m WHERE m.stock_event_id = :id
             ORDER BY m.stock_model_id, m.stock_place_id
            """, Map.of("id", eventId), (rs, i) -> new PostedEvent.Result(rs.getLong(1), rs.getLong(2), rs.getBigDecimal(3),
                rs.getBigDecimal(3).signum() < 0));
    }
}
