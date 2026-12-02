import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/index.js';
import { hasPermission } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PageHeader } from '../../components/common/PageHeader.jsx';
import { PageStack, Panel } from '../../components/common/Layout.jsx';
import { PhoneCard, PhoneChips, PhoneRow, PhoneSection } from '../../components/common/phone.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { ProductFormModal } from './ProductFormModal.jsx';

// ── helpers ───────────────────────────────────────────────────────────────────

function unitLabel(unit) {
  if (unit === 'per_sqm')      return 'ม²';
  if (unit === 'per_piece')    return 'แผ่น';
  if (unit === 'per_box')      return 'กล่อง';
  if (unit === 'per_linear_m') return 'ม.';
  return unit ?? '';
}

const CURRENCY_SIGN = { THB: '฿', USD: '$', EUR: '€', GBP: '£' };

/** Phone row price: "฿385.00" (the sign, no code). */
function priceSigned(price, currency) {
  const n = Number(price);
  if (!n) return '-';
  return `${CURRENCY_SIGN[currency] ?? ''}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function priceDisplay(price, currency) {
  const n = Number(price);
  if (!n) return '-';
  return `${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency ?? ''}`;
}

let _debounce = null;
function debounce(fn, ms) {
  clearTimeout(_debounce);
  _debounce = setTimeout(fn, ms);
}

// ── main page ─────────────────────────────────────────────────────────────────

export function CatalogSearchPage({ user, showToast }) {
  const isMobile = useIsMobile();
  const canManage = hasPermission(user.role, 'canManageCatalogProducts');
  const [query, setQuery]         = useState('');
  const [factoryId, setFactoryId] = useState('');
  const [factories, setFactories] = useState([]);
  const [items, setItems]         = useState([]);
  const [loading, setLoading]     = useState(false);
  const [searched, setSearched]   = useState(false);

  const [editingProduct, setEditingProduct] = useState(null);
  const [adding, setAdding] = useState(false);

  const inputRef = useRef(null);

  useEffect(() => {
    // Names-only read (RC-03): /api/price-import/factories is ceo/import and carries supplier emails.
    api.factoryConfigs.names()
      .then((res) => setFactories((res.factories ?? []).map((f) => ({ factoryId: f.id, name: f.factoryName }))))
      .catch(() => {});
    if (!isMobile) inputRef.current?.focus(); // a phone would open its keyboard over the list
  }, [isMobile]);

  const doSearch = useCallback(async (q, fid) => {
    setLoading(true);
    setSearched(true);
    try {
      const res = await api.catalog.prices(q || undefined, fid || undefined);
      setItems(res.items ?? []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  // Phone (M70): the list opens already filled instead of waiting for a search.
  useEffect(() => { if (isMobile) doSearch('', ''); }, [isMobile, doSearch]);

  function handleQueryChange(e) {
    const q = e.target.value;
    setQuery(q);
    debounce(() => doSearch(q, factoryId), 300);
  }

  function handleFactoryChange(e) {
    const fid = e.target.value;
    setFactoryId(fid);
    doSearch(query, fid);
  }

  function handleSearch(e) {
    e.preventDefault();
    doSearch(query, factoryId);
  }

  async function handleProductSaved() {
    setEditingProduct(null);
    showToast?.('success', 'บันทึกสินค้าแล้ว');
    await doSearch(query, factoryId);
  }

  if (isMobile) {
    const chips = [{ id: '', label: 'ทุกโรงงาน' }, ...factories.map((f) => ({ id: String(f.factoryId), label: f.name }))];
    return (
      <div className="grid min-w-0 gap-4 [&>*]:min-w-0" data-testid="catalog-phone">
        <PhoneHeader
          title="ค้นหาสินค้า"
          action={canManage ? (
            <Button type="button" variant="icon" className="border-0 bg-transparent" aria-label="เพิ่มสินค้า" onClick={() => setAdding(true)}>
              <Icon name="plus" size={22} />
            </Button>
          ) : null}
        />
        <p className="m-0 text-sm text-text-muted">ราคาจากรายการราคาที่ใช้งานล่าสุด</p>
        <SafeForm onSubmit={handleSearch} className="grid gap-1.5">
          <label className="flex flex-wrap gap-x-1 text-md font-bold text-text-secondary" htmlFor="catalog-q">
            ค้นหา <span className="font-normal text-text-muted">(แบรนด์ / รุ่น / สี / รหัส)</span>
          </label>
          <div className="relative">
            <Icon name="search" size={18} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-icon-muted" />
            <input id="catalog-q" ref={inputRef} type="text" className="input min-h-12 w-full pl-10 text-lg" placeholder="เช่น Panaria, Stone, L-Trim…"
              value={query} onChange={handleQueryChange} />
          </div>
        </SafeForm>
        <div className="[&>div]:flex-nowrap [&>div]:overflow-x-auto">
          <PhoneChips label="กรองตามโรงงาน" items={chips} value={factoryId}
            onChange={(id) => { setFactoryId(id); doSearch(query, id); }} />
        </div>
        {loading && items.length === 0 ? <p className="m-0 py-6 text-center text-sm text-text-muted">กำลังค้นหารายการสินค้า…</p> : null}
        {!loading && searched && items.length === 0 ? <p className="m-0 py-6 text-center text-sm text-text-muted">ไม่พบสินค้าที่ตรงกัน</p> : null}
        {items.length > 0 ? (
          <PhoneSection title="ผลการค้นหา" meta={`พบ ${items.length} รายการ`}>
            <PhoneCard>
              {items.map((p) => (
                <PhoneRow
                  key={p.priceId}
                  onClick={canManage ? () => setEditingProduct(p) : undefined}
                  chevron={canManage}
                  title={[p.productName, p.sizeRaw && `${p.sizeRaw} ซม.`].filter(Boolean).join(' ') || p.factoryName || '—'}
                  lines={[
                    <>{p.factoryName}{p.productCode ? <> · <code className="font-mono">{p.productCode}</code></> : null}</>,
                    [p.collection, p.color, p.surface && `ผิว${p.surface}`, p.sizeRaw].filter(Boolean).join(' · '),
                  ]}
                  trailing={(
                    <span className="flex-none text-right text-phone-md font-bold tabular-nums">
                      {priceSigned(p.price, p.currency)}
                      <small className="block text-sm font-normal text-text-muted">/ {unitLabel(p.priceUnit)}</small>
                    </span>
                  )}
                />
              ))}
            </PhoneCard>
            <p className="m-0 px-1 text-md text-text-muted">แสดงสูงสุด 50 รายการ{canManage ? ' · แตะแถวเพื่อแก้ไขสินค้า' : ''}</p>
          </PhoneSection>
        ) : null}
        {canManage && (editingProduct || adding) ? (
          <ProductFormModal
            product={editingProduct}
            factories={factories}
            factoryId={factoryId ? Number(factoryId) : undefined}
            onClose={() => { setEditingProduct(null); setAdding(false); }}
            onSaved={async () => { setAdding(false); await handleProductSaved(); }}
          />
        ) : null}
      </div>
    );
  }

  return (
    <PageStack>
      <PageHeader title="ค้นหาสินค้า" subtitle="ราคาจากรายการราคาที่ใช้งานล่าสุด" />

      {/* Search bar — search is the primary interaction on this page, so it leads with a full-width icon field;
       * factory narrows the same query. */}
      <Panel>
        <SafeForm onSubmit={handleSearch} className="flex flex-wrap gap-2.5 items-end">
          <div className="flex-1 min-w-[220px]">
            <label className="block text-xs font-bold text-text-muted mb-1" htmlFor="catalog-q">
              ค้นหา (แบรนด์ / รุ่น / สี / รหัส)
            </label>
            <div className="relative">
              <Icon
                name="search"
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-icon-muted"
              />
              <input
                id="catalog-q"
                ref={inputRef}
                type="text"
                className="input w-full pl-9"
                placeholder="เช่น Panaria, Stone, L-Trim…"
                value={query}
                onChange={handleQueryChange}
              />
            </div>
          </div>
          <div className="min-w-[160px]">
            <label className="block text-xs font-bold text-text-muted mb-1" htmlFor="catalog-factory">
              โรงงาน
            </label>
            <select
              id="catalog-factory"
              className="input w-full"
              value={factoryId}
              onChange={handleFactoryChange}
            >
              <option value="">— ทุกโรงงาน —</option>
              {factories.map((f) => (
                <option key={f.factoryId} value={f.factoryId}>{f.name}</option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="primary" disabled={loading}>
            <Icon name="search" size={14} />
            {loading ? 'กำลังค้นหา…' : 'ค้นหา'}
          </Button>
        </SafeForm>
      </Panel>

      {/* Results */}
      {loading && (
        <p className="text-sm text-muted text-center py-6">กำลังค้นหารายการสินค้า…</p>
      )}

      {!loading && searched && items.length === 0 && (
        <p className="text-sm text-muted text-center py-6">ไม่พบสินค้าที่ตรงกัน</p>
      )}

      {!loading && items.length > 0 && (
        <>
          <p className="text-xs text-muted mb-2">
            พบ {items.length} รายการ{items.length >= 50 ? ' (แสดงสูงสุด 50)' : ''}
          </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead className="border-b-2 border-border">
                  <tr>
                    <th className="text-left px-3 py-2 text-muted font-medium">โรงงาน</th>
                    <th className="text-left px-3 py-2 text-muted font-medium">Collection</th>
                    <th className="text-left px-3 py-2 text-muted font-medium">ชื่อ</th>
                    <th className="text-left px-3 py-2 text-muted font-medium">สี</th>
                    <th className="text-left px-3 py-2 text-muted font-medium">ผิว</th>
                    <th className="text-left px-3 py-2 text-muted font-medium">ขนาด</th>
                    <th className="text-right px-3 py-2 text-muted font-medium">ราคา</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((p) => (
                    <tr
                      key={p.priceId}
                      className="border-b border-border hover:bg-surface-hover transition-colors"
                    >
                      {/* Factory (primary) + product code (secondary, muted mono) stacked in one cell — the identity anchor a user
                       * scans for first, per DESIGN.md's Ink Muted floor. */}
                      <td className="px-3 py-2">
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <strong className="block truncate font-medium text-text">{p.factoryName}</strong>
                          <code className="block truncate text-2xs text-text-muted">{p.productCode || '—'}</code>
                        </span>
                      </td>
                      <td className="px-3 py-2">{p.collection || '—'}</td>
                      <td className="px-3 py-2">{p.productName || '—'}</td>
                      <td className="px-3 py-2">{p.color || '—'}</td>
                      <td className="px-3 py-2">{p.surface || '—'}</td>
                      <td className="px-3 py-2">{p.sizeRaw || '—'}</td>
                      <td className="px-3 py-2 text-right whitespace-nowrap font-bold text-primary">
                        <span className="font-mono">{priceDisplay(p.price, p.currency)}</span>
                        <span className="text-xs font-normal text-muted ml-1">
                          / {unitLabel(p.priceUnit)}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {canManage && (
                          <Button size="sm" variant="secondary" onClick={() => setEditingProduct(p)}>
                            <Icon name="pencil" size={14} />
                            แก้ไข
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
        </>
      )}

      {!searched && !loading && (
        <p className="text-sm text-muted text-center py-10">
          พิมพ์คำค้นหา หรือเลือกโรงงานเพื่อดูสินค้า
        </p>
      )}

      {canManage && editingProduct && (
        <ProductFormModal
          product={editingProduct}
          onClose={() => setEditingProduct(null)}
          onSaved={handleProductSaved}
        />
      )}
    </PageStack>
  );
}
