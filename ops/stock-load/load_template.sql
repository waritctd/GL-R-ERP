-- Opening stock from Excel, written by stock_load.py. One transaction: everything or nothing.
-- Run: psql -X -v ON_ERROR_STOP=1 -v actor=<employee id> -f load.sql
\set ON_ERROR_STOP on
\encoding UTF8
BEGIN;
SELECT set_config('stock_load.actor', :'actor', true) AS loaded_by \gset
SELECT pg_advisory_xact_lock(hashtext('stock opening load')) AS locked \gset
CREATE TEMP TABLE load_doc (kind text, doc jsonb) ON COMMIT DROP;
COPY load_doc (kind, doc) FROM stdin;
@@ROWS@@
\.
DO $load$
DECLARE
    head     jsonb  := (SELECT doc FROM load_doc WHERE kind = 'head');
    actor    bigint := current_setting('stock_load.actor')::bigint;
    event_id bigint;
    n        bigint;
BEGIN
    IF EXISTS (SELECT 1 FROM sales.stock_event WHERE request_key = head ->> 'request_key') THEN
        RAISE NOTICE 'this file was loaded before: nothing written';
        RETURN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM hr.employee WHERE employee_id = actor) THEN
        RAISE EXCEPTION 'no employee has the id %', actor;
    END IF;

    -- No new model and no new movement while this runs. StockLedger takes the same row locks, in the same order.
    LOCK TABLE sales.stock_model IN SHARE ROW EXCLUSIVE MODE;
    PERFORM 1 FROM sales.stock_model ORDER BY stock_model_id FOR UPDATE;

    CREATE TEMP TABLE load_model ON COMMIT DROP AS
    SELECT (doc ->> 'ref')::int AS ref, (doc ->> 'id')::bigint AS id, (doc ->> 'moved')::boolean AS moved,
           doc -> 'was' AS was, doc -> 'new' AS attributes
      FROM load_doc WHERE kind = 'model';
    CREATE TEMP TABLE load_target ON COMMIT DROP AS
    SELECT (doc ->> 'ref')::int AS ref, doc ->> 'place' AS place, (doc ->> 'qty')::numeric AS qty
      FROM load_doc WHERE kind = 'target';
    CREATE TEMP TABLE load_delta ON COMMIT DROP AS
    SELECT (doc ->> 'ref')::int AS ref, doc ->> 'place' AS place, (doc ->> 'qty')::numeric AS qty
      FROM load_doc WHERE kind = 'delta';

    -- Has anything the preview relied on changed?
    IF (SELECT coalesce(jsonb_agg(jsonb_build_array(factory_id, version_id) ORDER BY version_id), '[]')
          FROM price_catalog.price_list_versions WHERE status = 'ACTIVE') <> head -> 'active_versions' THEN
        RAISE EXCEPTION 'the price catalogue has changed since the preview: run the preview again';
    END IF;
    SELECT count(*) INTO n
      FROM load_model l LEFT JOIN sales.stock_model m ON m.stock_model_id = l.id
     WHERE l.id IS NOT NULL
       AND (m.stock_model_id IS NULL OR m.archived_at IS NOT NULL
            OR l.was IS DISTINCT FROM jsonb_build_object(
                'brand', m.brand, 'code', m.code, 'size_label', m.size_label, 'grade', m.grade, 'surface', m.surface,
                'name', m.name, 'collection', m.collection, 'color', m.color, 'look', m.look,
                'pcs_per_sqm', m.pcs_per_sqm, 'pcs_per_box', m.pcs_per_box,
                'catalog_factory_id', m.catalog_factory_id, 'catalog_code', m.catalog_code,
                'catalog_grade', m.catalog_grade, 'catalog_size_raw', m.catalog_size_raw,
                'catalog_surface', m.catalog_surface)
            OR l.moved IS DISTINCT FROM EXISTS (
                SELECT 1 FROM sales.stock_movement x JOIN sales.stock_event e USING (stock_event_id)
                 WHERE x.stock_model_id = l.id AND e.type <> 'OPENING'));
    IF n > 0 THEN
        RAISE EXCEPTION '% models have changed since the preview: run the preview again', n;
    END IF;
    CREATE TEMP TABLE load_now ON COMMIT DROP AS
    SELECT ref, place, sum(qty) AS qty
      FROM (SELECT t.ref, t.place, t.qty FROM load_target t JOIN load_model l USING (ref) WHERE NOT l.moved
            UNION ALL
            SELECT l.ref, p.name, -x.qty_delta
              FROM load_model l
              JOIN sales.stock_movement x ON x.stock_model_id = l.id
              JOIN sales.stock_event e ON e.stock_event_id = x.stock_event_id AND e.type = 'OPENING'
              JOIN sales.stock_place p ON p.stock_place_id = x.stock_place_id
             WHERE NOT l.moved) q
     GROUP BY ref, place HAVING sum(qty) <> 0;
    SELECT count(*) INTO n FROM load_now a FULL JOIN load_delta b USING (ref, place) WHERE a.qty IS DISTINCT FROM b.qty;
    IF n > 0 THEN
        RAISE EXCEPTION '% quantities would differ from the preview: run the preview again', n;
    END IF;
    IF (SELECT count(*) FROM load_delta) <> (head ->> 'lines')::bigint
       OR (SELECT coalesce(sum(qty), 0) FROM load_delta) <> (head ->> 'sum')::numeric THEN
        RAISE EXCEPTION 'the load file is damaged: its lines do not add up to its own totals';
    END IF;

    INSERT INTO sales.stock_place (kind, name, sort_order)
    SELECT doc ->> 'kind', doc ->> 'name', (doc ->> 'sort_order')::int FROM load_doc WHERE kind = 'place'
    ON CONFLICT (name) DO NOTHING;
    IF EXISTS (SELECT 1 FROM load_doc d JOIN sales.stock_place p ON p.name = d.doc ->> 'name'
                WHERE d.kind = 'place' AND (p.archived_at IS NOT NULL OR p.kind <> d.doc ->> 'kind')) THEN
        RAISE EXCEPTION 'a place has changed since the preview: run the preview again';
    END IF;

    UPDATE load_model SET id = nextval(pg_get_serial_sequence('sales.stock_model', 'stock_model_id')) WHERE id IS NULL;
    UPDATE sales.stock_model m
       SET name = a.name, collection = a.collection, color = a.color, pcs_per_sqm = a.pcs_per_sqm,
           pcs_per_box = a.pcs_per_box, catalog_factory_id = a.catalog_factory_id, catalog_code = a.catalog_code,
           catalog_grade = a.catalog_grade, catalog_size_raw = a.catalog_size_raw, catalog_surface = a.catalog_surface
      FROM load_model l CROSS JOIN LATERAL jsonb_populate_record(NULL::sales.stock_model, l.attributes) a
     WHERE m.stock_model_id = l.id AND NOT l.moved AND l.attributes <> l.was;
    INSERT INTO sales.stock_model (stock_model_id, brand, code, size_label, grade, surface, name, collection, color,
                                   pcs_per_sqm, pcs_per_box, catalog_factory_id, catalog_code, catalog_grade,
                                   catalog_size_raw, catalog_surface, created_by)
    SELECT l.id, a.brand, a.code, a.size_label, a.grade, a.surface, a.name, a.collection, a.color,
           a.pcs_per_sqm, a.pcs_per_box, a.catalog_factory_id, a.catalog_code, a.catalog_grade,
           a.catalog_size_raw, a.catalog_surface, actor
      FROM load_model l CROSS JOIN LATERAL jsonb_populate_record(NULL::sales.stock_model, l.attributes) a
     WHERE l.was IS NULL OR l.was = 'null';

    IF EXISTS (SELECT 1 FROM load_delta) THEN
        INSERT INTO sales.stock_event (type, occurred_on, reason, request_key, created_by)
        VALUES ('OPENING', (now() AT TIME ZONE 'Asia/Bangkok')::date, head ->> 'file', head ->> 'request_key', actor)
        RETURNING stock_event_id INTO event_id;
        INSERT INTO sales.stock_movement (stock_event_id, stock_model_id, stock_place_id, qty_delta)
        SELECT event_id, l.id, p.stock_place_id, d.qty
          FROM load_delta d JOIN load_model l USING (ref) JOIN sales.stock_place p ON p.name = d.place
         ORDER BY l.id, p.sort_order;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n <> (head ->> 'lines')::bigint THEN
            RAISE EXCEPTION 'wrote % lines, expected %', n, head ->> 'lines';
        END IF;
    END IF;

    -- What the ledger now adds up to is what the Excel says, for every model of this load.
    SELECT count(*) INTO n
      FROM (SELECT t.ref, t.place, t.qty FROM load_target t JOIN load_model l USING (ref) WHERE NOT l.moved) t
      FULL JOIN (SELECT l.ref, p.name AS place, h.qty
                   FROM load_model l JOIN sales.stock_on_hand h ON h.stock_model_id = l.id
                   JOIN sales.stock_place p USING (stock_place_id)
                  WHERE NOT l.moved AND h.qty <> 0) h USING (ref, place)
     WHERE t.qty IS DISTINCT FROM h.qty;
    IF n > 0 THEN
        RAISE EXCEPTION '% quantities do not match the Excel after writing', n;
    END IF;
    RAISE NOTICE 'loaded: % models in the file, % lines, % pieces, event %',
        (SELECT count(*) FROM load_model), head ->> 'lines', head ->> 'sum', coalesce(event_id::text, 'none (no change)');
END $load$;
COMMIT;
