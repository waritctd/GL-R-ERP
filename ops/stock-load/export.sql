-- What the preview compares with: catalogue (never a price), stock models, places and quantities. Reads only.
-- Run: psql -X -q -At -v ON_ERROR_STOP=1 -f export.sql > <folder outside the repository>/export.json
BEGIN TRANSACTION READ ONLY ISOLATION LEVEL REPEATABLE READ;
SELECT json_build_object(
  'factories', (SELECT coalesce(json_agg(json_build_object('id', factory_id, 'name', name)), '[]')
                  FROM price_catalog.factories),
  'active_versions', (SELECT coalesce(json_agg(json_build_array(factory_id, version_id) ORDER BY version_id), '[]')
                        FROM price_catalog.price_list_versions WHERE status = 'ACTIVE'),
  'catalog', (SELECT coalesce(json_agg(json_build_object(
                  'factory_id', p.factory_id, 'code', p.product_code, 'grade', p.grade, 'size_raw', p.size_raw,
                  'surface', p.surface, 'size_cm', p.size_cm, 'collection', p.collection, 'color', p.color,
                  'sqm_per_piece', p.sqm_per_piece::text,
                  'pcs_per_box', p.pcs_per_box::text) ORDER BY p.price_id), '[]')
                FROM price_catalog.product_prices p
                JOIN price_catalog.price_list_versions v ON v.version_id = p.version_id AND v.status = 'ACTIVE'
               WHERE btrim(coalesce(p.product_code, '')) <> ''),
  'places', (SELECT coalesce(json_agg(json_build_object('kind', kind, 'name', name,
                  'archived', archived_at IS NOT NULL)), '[]') FROM sales.stock_place),
  'models', (SELECT coalesce(json_agg(json_build_object('id', m.stock_model_id, 'archived', m.archived_at IS NOT NULL,
                  'moved', EXISTS (SELECT 1 FROM sales.stock_movement l JOIN sales.stock_event e USING (stock_event_id)
                                    WHERE l.stock_model_id = m.stock_model_id AND e.type <> 'OPENING'),
                  'brand', m.brand, 'code', m.code, 'size_label', m.size_label, 'grade', m.grade, 'surface', m.surface,
                  'name', m.name, 'collection', m.collection, 'color', m.color, 'look', m.look,
                  'pcs_per_sqm', trim_scale(m.pcs_per_sqm)::text, 'pcs_per_box', trim_scale(m.pcs_per_box)::text,
                  'catalog_factory_id', m.catalog_factory_id, 'catalog_code', m.catalog_code,
                  'catalog_grade', m.catalog_grade, 'catalog_size_raw', m.catalog_size_raw,
                  'catalog_surface', m.catalog_surface) ORDER BY m.stock_model_id), '[]') FROM sales.stock_model m),
  'quantities', (SELECT coalesce(json_agg(json_build_array(q.stock_model_id, p.name, q.opening::text, q.qty::text)), '[]')
                   FROM (SELECT l.stock_model_id, l.stock_place_id, sum(l.qty_delta) AS qty,
                                coalesce(sum(l.qty_delta) FILTER (WHERE e.type = 'OPENING'), 0) AS opening
                           FROM sales.stock_movement l JOIN sales.stock_event e USING (stock_event_id)
                          GROUP BY l.stock_model_id, l.stock_place_id) q
                   JOIN sales.stock_place p USING (stock_place_id)),
  'opening_keys', (SELECT coalesce(json_agg(request_key), '[]') FROM sales.stock_event WHERE type = 'OPENING'));
COMMIT;
