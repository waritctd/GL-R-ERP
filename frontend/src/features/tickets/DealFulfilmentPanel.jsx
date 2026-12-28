import { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, ROLE_PERMISSIONS } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { ConfirmDialog } from '../../components/common/ConfirmDialog.jsx';
import {
  DialogCallout, DialogSummary, DialogTable, dialogTd, dialogTh,
} from '../../components/common/DocumentDialogParts.jsx';
import { FormField } from '../../components/common/FormField.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { StatusBadge } from '../../components/common/StatusBadge.jsx';
import { cn } from '../../utils/cn.js';
import { downloadBlob } from '../../utils/download.js';
import { bangkokTodayIso, formatThaiDate, formatThaiDateTime, fulfilmentStatusLabel } from '../../utils/format.js';
import { ImportStatusStrip } from '../importProgress/ImportStatusStrip.jsx';
import { importStepIndex, importStepMeta } from '../importProgress/importSteps.js';
import { formatQty } from '../fulfilment/shipmentRounds.js';
import { nextFulfilmentActionCode } from './importActions.js';
import { IrCodeStep } from './IrCodeStep.jsx';
import { ImportRequestFactoryCard } from './ImportRequestFactoryCard.jsx';
import { LotSheet } from './IncomingGoodsPanel.jsx';
import { NotDeliveredSheet } from './delivery/NotDeliveredSheet.jsx';
import { isSalesOwner } from './dealOwnership.js';
import { canAccessPath, runsImportSteps } from '../../app/permissions.js';

const MISSING_COUNTRY_PREFIX = 'กรุณาระบุประเทศให้กับโรงงานใหม่: ';
// 409 prefix of ImportRequestService#MISSING_LEAD_TIME_PREFIX: the factories listed after it have
// no lead time from the quotation or the country default.
const MISSING_LEAD_TIME_PREFIX = 'กรุณาระบุระยะเวลานำเข้าให้กับโรงงาน: ';
// 409 prefix of ImportRequestService#MISSING_CODE_PREFIX: a line lost or never had its product code; the code step opens again.
const MISSING_CODE_PREFIX = 'กรุณาใส่รหัสสินค้าก่อนออกใบขอซื้อ: ';

function parseFactoryNames(message, prefix) {
  return message.slice(prefix.length).split(',')
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
}

// Slice 6c (prototype item 6.6): the confirm's per-factory preview. Every figure is the server's
// (ImportRequestService's dry run of createDrafts' split, ImportRequestSplitPreview); this only words it. The
// lead time reads like ImportRequestFactoryCard's "ระยะเวลานำเข้า min–max วัน".
const LEAD_TIME_SOURCE_LABEL = { QUOTATION: 'ตามใบเสนอราคา', COUNTRY_DEFAULT: 'ค่าเริ่มต้นของประเทศ' };
// The unplaced-lines warning doubles as the disabled confirm's stated reason (aria-describedby), fix round L5.
const IR_UNPLACED_REASON_ID = 'ir-confirm-unplaced-reason';

function irPreviewLeadLine(factory) {
  if (factory.leadTimeMinDays != null && factory.leadTimeMaxDays != null) {
    return `นำเข้าประมาณ ${factory.leadTimeMinDays}–${factory.leadTimeMaxDays} วัน`;
  }
  // createDrafts refuses with the country (new factory) or the lead-time 409 and the panel's popup asks — before
  // anything is issued.
  return factory.newFactory
    ? 'ยังไม่มีระยะเวลานำเข้า · จะให้เลือกประเทศของโรงงานก่อนออก'
    : 'ยังไม่มีระยะเวลานำเข้า · จะให้ระบุก่อนออก';
}

function IrSplitPreview({ preview }) {
  const factories = preview.factories ?? [];
  const unplaced = preview.linesWithoutFactory ?? [];
  return (
    <>
      {factories.length > 0 ? (
        <>
          <DialogSummary icon="truck" testId="ir-confirm-summary">
            {`${factories.length} โรงงาน · ส่งถึงฝ่ายนำเข้าทันที`}
          </DialogSummary>
          <ul aria-label="โรงงานที่จะออกใบขอซื้อ" className="m-0 list-none border-t border-border p-0" data-testid="ir-confirm-factories">
            {factories.map((f, i) => {
              const source = f.leadTimeMinDays != null ? LEAD_TIME_SOURCE_LABEL[f.leadTimeSource] : null;
              return (
                // A name may repeat only if the server sent it twice; the index keeps keys unique regardless.
                <li key={`${f.factoryName}-${i}`} className="flex flex-col gap-0.5 border-b border-border px-1 py-2">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <strong className="text-sm text-text [overflow-wrap:anywhere]" data-testid="ir-confirm-factory-name">
                        {f.factoryName?.trim() ? f.factoryName : 'โรงงานไม่มีชื่อ'}
                      </strong>
                      {f.newFactory ? (
                        <span className="rounded-sm bg-info-bg-alt px-1.5 text-2xs font-bold text-info" data-testid="ir-confirm-factory-new">
                          โรงงานใหม่
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-sm font-bold tabular-nums text-text-secondary" data-testid="ir-confirm-factory-count">
                      {`${f.itemCount} รายการ`}
                    </span>
                  </div>
                  <p className="m-0 text-xs text-text-secondary">
                    <span data-testid="ir-confirm-factory-lead">{irPreviewLeadLine(f)}</span>
                    {source ? (
                      <>
                        <span aria-hidden="true" className="text-text-muted"> · </span>
                        <span className="text-2xs text-text-muted" data-testid="ir-confirm-factory-source">{source}</span>
                      </>
                    ) : null}
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
      {unplaced.length > 0 ? (
        <DialogCallout tone="warn" testId="ir-confirm-unplaced" id={IR_UNPLACED_REASON_ID}>
          {`${unplaced.length} รายการยังไม่มีโรงงาน — ออกใบขอซื้อไม่ได้จนกว่าจะระบุโรงงาน: ${unplaced
            .map((l) => {
              const label = l.code || `รายการ ${l.ticketItemId}`;
              return l.size ? `${label} (${l.size})` : label;
            }).join(', ')}`}
        </DialogCallout>
      ) : null}
    </>
  );
}

// One factory NAME's country pick, for the createDrafts auto-create path: a real country, or 'ZZ'
// อื่นๆ with a required typed name (same pairing rule PriceImportService/ImportRequestService
// enforce server-side).
function NewFactoryCountryModal({ factoryNames, countries, countriesError, onClose, onSubmit, submitting }) {
  const [entries, setEntries] = useState(() => Object.fromEntries(
    factoryNames.map((name) => [name, { countryCode: '', countryOther: '' }]),
  ));
  const ready = !countriesError && factoryNames.every((name) => {
    const e = entries[name];
    return e?.countryCode && (e.countryCode !== 'ZZ' || e.countryOther?.trim());
  });
  return (
    <Modal
      title="ระบุประเทศของโรงงานใหม่"
      subtitle="งานนี้มีรายการที่ต้องสร้างใบขอซื้อให้โรงงานที่ยังไม่มีในระบบ"
      onClose={onClose}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button type="button" variant="primary" disabled={!ready || submitting}
            onClick={() => onSubmit(factoryNames.map((name) => ({
              factoryName: name, countryCode: entries[name].countryCode,
              countryOther: entries[name].countryCode === 'ZZ' ? entries[name].countryOther.trim() : null,
            })))}
            data-testid="new-factory-country-submit">
            ออกใบขอซื้อ (IR)
          </Button>
        </>
      )}
    >
      {/* A failed countries fetch must say so: an empty select reads as "no countries exist". The
          submit button above is disabled via `ready` so an empty countryCode can't go through. */}
      {countriesError ? (
        <p className="mb-2 text-xs font-bold text-danger" data-testid="new-factory-country-error">
          โหลดรายชื่อประเทศไม่สำเร็จ — {countriesError.message || 'ลองปิดหน้าต่างนี้แล้วเปิดใหม่'}
        </p>
      ) : null}
      <div className="grid gap-3">
        {factoryNames.map((name) => (
          <div key={name} className="grid gap-2 rounded-md border border-border-subtle p-2.5">
            <strong className="text-sm">{name}</strong>
            <FormField label="ประเทศ" htmlFor={`new-factory-country-${name}`} required>
              <select
                id={`new-factory-country-${name}`}
                value={entries[name].countryCode}
                onChange={(e) => setEntries((d) => ({ ...d, [name]: { ...d[name], countryCode: e.target.value } }))}
              >
                <option value="">— เลือกประเทศ —</option>
                {countries.map((c) => (
                  <option key={c.countryCode} value={c.countryCode}>{c.nameTh} ({c.countryCode})</option>
                ))}
              </select>
            </FormField>
            {entries[name].countryCode === 'ZZ' ? (
              <FormField label="ระบุชื่อประเทศ" htmlFor={`new-factory-country-other-${name}`} required>
                <input
                  id={`new-factory-country-other-${name}`}
                  type="text"
                  value={entries[name].countryOther}
                  onChange={(e) => setEntries((d) => ({ ...d, [name]: { ...d[name], countryOther: e.target.value } }))}
                />
              </FormField>
            ) : null}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// One factory NAME's import lead time (min-max days), for a new factory whose lead time comes from
// neither the quotation nor the country default. Same bounds as the server: whole days 1-365, min <= max.
function FactoryLeadTimeModal({ factoryNames, onClose, onSubmit, submitting }) {
  const [entries, setEntries] = useState(() => Object.fromEntries(
    factoryNames.map((name) => [name, { min: '', max: '' }]),
  ));
  const valid = (v) => /^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 365;
  const ready = factoryNames.every((name) => {
    const e = entries[name];
    return e && valid(e.min) && valid(e.max) && Number(e.min) <= Number(e.max);
  });
  const set = (name, key, value) => setEntries((d) => ({ ...d, [name]: { ...d[name], [key]: value } }));
  return (
    <Modal
      title="ระบุระยะเวลานำเข้าของโรงงาน"
      subtitle="โรงงานเหล่านี้ยังไม่มีระยะเวลานำเข้าจากใบเสนอราคาหรือค่าเริ่มต้นของประเทศ"
      onClose={onClose}
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} data-testid="factory-lead-time-cancel">ยกเลิก</Button>
          <Button type="button" variant="primary" disabled={!ready || submitting}
            onClick={() => onSubmit(factoryNames.map((name) => ({
              factoryName: name, minDays: Number(entries[name].min), maxDays: Number(entries[name].max),
            })))}
            data-testid="factory-lead-time-submit">
            ออกใบขอซื้อ (IR)
          </Button>
        </>
      )}
    >
      <div className="grid gap-3">
        {factoryNames.map((name) => (
          <div key={name} className="grid gap-2 rounded-md border border-border-subtle p-2.5">
            <strong className="text-sm">{name}</strong>
            <div className="grid grid-cols-2 gap-2">
              <FormField label="ขั้นต่ำ (วัน)" htmlFor={`factory-lead-time-min-${name}`} required>
                <input id={`factory-lead-time-min-${name}`} data-testid={`factory-lead-time-min-${name}`}
                  type="number" min="1" max="365" step="1" inputMode="numeric"
                  value={entries[name].min} onChange={(e) => set(name, 'min', e.target.value)} />
              </FormField>
              <FormField label="สูงสุด (วัน)" htmlFor={`factory-lead-time-max-${name}`} required>
                <input id={`factory-lead-time-max-${name}`} data-testid={`factory-lead-time-max-${name}`}
                  type="number" min="1" max="365" step="1" inputMode="numeric"
                  value={entries[name].max} onChange={(e) => set(name, 'max', e.target.value)} />
              </FormField>
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ที่มาของสินค้าที่ส่งมอบ — the select and the history read the same words; the wire value stays the code.
const DELIVERY_SOURCE_LABELS = { WAREHOUSE: 'คลังสินค้า', STOCK: 'สต็อก' };

// One frame + one title style for every block on the tab (①, the per-factory tracker, the legacy preview, ②):
// 16px padding (12px on a phone), 12px between rows, radius-md. The tracker block adds `border-border-strong`
// on top of this so it is the one that leads.
const STEP_BOX = 'flex flex-col gap-3 rounded-md border border-border bg-surface p-4 mobile:p-3';
const STEP_TITLE = 'text-md font-extrabold text-text';

const STEP_ROLE_TH = { import: 'ฝ่ายนำเข้า', ceo: 'CEO', sales: 'ฝ่ายขาย', account: 'ฝ่ายบัญชี' };

// Small presentational helpers duplicated from DealDepositPanel; neither panel exports them and
// this is the only other place that needs them.
function StepRoleTag({ owners, viewerRole }) {
  const mine = owners.includes(viewerRole);
  return (
    <span className={`rounded-full px-2 py-0.5 text-2xs font-bold ${
      mine ? 'bg-info-bg text-info' : 'bg-surface-subtle text-text-muted'
    }`}>
      {owners.map((o) => STEP_ROLE_TH[o] ?? o).join('/')}
    </span>
  );
}

/**
 * "การส่งมอบ / นำเข้า": one role-shaped section walking the deal-level fulfilment chain as two
 * ordered steps:
 *   1. นำเข้าสินค้า (import/CEO): Import Request → ส่งแล้ว → เดินทาง → รับสินค้าแล้ว, or the
 *      from-stock path via reserveStock.
 *   2. ส่งมอบสินค้า: record/complete delivery against the deal's own items, with the running
 *      progress bar + history.
 *
 * There is no "ใบสั่งซื้อโรงงาน" block: factory purchase orders are not a current business
 * requirement. The backend ProcurementController and sales.factory_purchase_order survive,
 * dormant, with no frontend caller.
 *
 * Every mutation reuses an existing hrApi method verbatim (tickets.issueImportRequest/markIrSent/
 * markShipping/markGoodsReceived/reserveStock/recordDelivery/completeDelivery); the `can.*`
 * predicates below are the same status+role checks that used to live in TicketDetailPage.
 */
export const DealFulfilmentPanel = forwardRef(function DealFulfilmentPanel({
  user, ticketId, summary, items = [], availableActions = [], procurementSource, procurementSourceLoading = false, onChooseProcurementSource, showToast, prePortal = false, children = null,
}, ref) {
  const queryClient = useQueryClient();
  const role = user?.role;
  const isImport = ROLE_PERMISSIONS.canPickupTickets.includes(role);
  const isFulfilment = isImport || role === 'ceo';
  // Stored ใบขอซื้อ role shape: mirrors ImportRequestService, see that class's Javadoc for the
  // matrix. Distinct from `isFulfilment` above (the legacy deal-level chain's import/ceo pair)
  // because the stored aggregate's write gate is the deal's OWNING sales rep + CEO, not import.
  const isOwner = isSalesOwner(summary, user);
  const canReadStoredIr = isFulfilment || role === 'sales_manager' || isOwner;
  const canFullWriteStoredIr = role === 'ceo' || isOwner;
  // TicketService#canDeclareStockCoverage: the CEO, or the deal's owner/keyer who is a sales rep or holds the
  // all-documents grant (Sales Support on her own deal). The grant does NOT reach another rep's deal.
  const canDeclareStock = role === 'ceo' || isSalesOwner(summary, user);
  // ImportRequestService.REQUIRED_BY_ROLES = {sales, ceo} (a sales_manager holder gets the IR controls, not this field).
  const canSetRequiredBy = role === 'ceo' || (role === 'sales' && isOwner);
  const canFooterWriteStoredIr = role === 'ceo';
  const canAdvanceStoredIr = runsImportSteps(user);
  const canEmailWriteStoredIr = canFullWriteStoredIr || role === 'import';

  const hasAction = (action) => availableActions.some((item) => item.action === action);

  // V148 (per-item stock-commission weighting): sales_manager/ceo only -- a separate control from the
  // stock-declaration modal above, matching the backend's separate authorization boundary
  // (TicketService#setItemWeightMultipliers, gated to a DIFFERENT role set than reserveStock).
  const [weightOpen, setWeightOpen] = useState(false);
  // The per item delivery table (สั่ง / ส่งแล้ว / เหลือ / ที่มา) opens in a sheet from the delivery total line.
  const [itemsOpen, setItemsOpen] = useState(false);
  // One function for the header and footer cancel, so the phone sheet drops the duplicate (Modal).
  const closeWeight = () => setWeightOpen(false);
  const [weightDraft, setWeightDraft] = useState({});

  const st = summary?.status;
  const fs = summary?.fulfillmentStatus ?? null;
  const fsLabel = fulfilmentStatusLabel(fs);

  const totalOrdered = items.reduce((sum, item) => sum + Number(item.qty || 0) - Number(item.qtyNotDelivered || 0), 0); // deliverable: less what was marked not delivered
  const totalDelivered = items.reduce((sum, item) => sum + Number(item.qtyDelivered || 0), 0);
  const totalNotDelivered = items.reduce((sum, item) => sum + Number(item.qtyNotDelivered || 0), 0);
  const deliveryProgress = totalOrdered > 0 ? Math.min(100, Math.round((totalDelivered / totalOrdered) * 100)) : 0;
  // Every line covered from stock (non-empty): nothing is ordered from a factory, so no IR can be created.
  const allLinesFromStock = items.length > 0
    && items.every((i) => Number(i.qtyFromStock ?? 0) >= Number(i.qty ?? 0));

  // ── ใบขอซื้อรายโรงงาน ────────────────────────────────────────────────────────────
  // The STORED aggregate, one row per (deal, factory). Once the deal has any stored row it
  // supersedes the legacy per-brand PREVIEW block below (each card has its own download buttons),
  // and the four legacy deal-level buttons in Step 1 409 once any factory here is ISSUED
  // (canIssueImportRequest / hasLiveImportRequests; see importActions.js).
  const storedIrQuery = useQuery({
    queryKey: queryKeys.storedImportRequests(ticketId),
    queryFn: () => api.storedImportRequests.listForTicket(ticketId).then((r) => r.importRequests ?? []),
    enabled: !!ticketId && canReadStoredIr,
  });
  const storedIrRows = storedIrQuery.data ?? [];
  // What is physically in the warehouse: the backend gates it on deal read access only, so every reader gets it.
  const incomingQuery = useQuery({
    queryKey: queryKeys.ticketIncoming(ticketId),
    queryFn: () => api.tickets.incoming(ticketId),
    enabled: !!ticketId,
    retry: false,
  });
  // receivedQty is set only on a RECEIVED round, so 0 of 140 that arrived differs from 140 still on the way.
  const hasArrivedLot = (ir) => (ir?.lots ?? []).some((l) => l.receivedQty != null);
  const partialArrival = (ir) => {
    const marked = Number(ir?.notDelivered || 0);
    if (!hasArrivedLot(ir) && !(marked > 0)) return null;
    // ir.ordered is null only when the lines have two genuinely different units (NULL and blank count as one: no unit)
    if (ir.ordered == null) {
      return marked > 0 || ir.lots.some((l) => l.receivedQty != null && Number(l.receivedQty) < Number(l.qty)) ? { mixed: true } : null;
    }
    if (Number(ir.received) >= Number(ir.ordered)) return null; // ordered includes the marked part, so received only reaches it when nothing is marked
    // ขาด only when the IR is complete on received rounds; a partial whose rest is still coming is not short yet
    // (ordered includes the part marked ไม่ได้รับของ, so that part comes off: it is named on its own and never counted twice)
    const gap = ir.importStep === 'RECEIVED' ? Number(ir.ordered) - marked - Number(ir.received) : 0;
    const missing = gap > 0 ? gap : null;
    return { received: formatQty(ir.received), ordered: formatQty(ir.ordered), unit: ir.unit ?? '', missing: missing == null ? null : formatQty(missing),
      notDelivered: marked > 0 ? formatQty(marked) : null, nothing: Number(ir.received) === 0 };
  };
  const liveStoredIrRows = storedIrRows
    .filter((r) => r.status !== 'SUPERSEDED')
    .sort((a, b) => (a.factoryName ?? '').localeCompare(b.factoryName ?? '', 'th') || a.version - b.version);
  // A FAILED fetch must not read as "this deal has zero stored IRs": an empty `?? []` on error
  // would show "ยังไม่มีใบขอซื้อสำหรับงานนี้" where an error belongs, and (via `hasStoredIrs` false)
  // resurrect the legacy per-brand block. Treating an ERROR as "has stored IRs" is the safe
  // direction: the legacy block stays hidden and the real error shows.
  const hasStoredIrs = storedIrRows.length > 0 || storedIrQuery.isError;
  // Yang's rollup chip (origin/feat/per-factory-import-tracking's FactoryImportProgressPanel, "ถึงไทย X/N
  // โรงงาน") ported onto THIS deal's stored rows — reuses storedIrQuery above rather than adding a second query.
  const issuedIrRows = liveStoredIrRows.filter((r) => r.importStep != null);
  // an IR with only part of its goods in (or none: on a RECEIVED round that received 0) is not "arrived"
  const incomingIrOf = (row) => incomingQuery.data?.irs?.find((i) => i.importRequestId === row.id);
  const arrivedIrCount = issuedIrRows
    .filter((r) => importStepIndex(r.importStep) >= importStepIndex('AWAITING_CUSTOMS') && !partialArrival(incomingIrOf(r))).length;
  // The rollup chip is the shared ImportStatusStrip (also rendered on import's per-deal page).

  const [newFactoryNames, setNewFactoryNames] = useState(null); // string[] | null
  // The 409's message is parsed for factory names because the backend returns no structured list,
  // and that string is not a contract, so the parse is defensive:
  //   - names are normalized (trim + collapse whitespace) before they're shown or keyed;
  //   - a retry that comes back with the SAME missing-name set (case/space-insensitively) does NOT
  //     reopen the modal (it would loop forever if the message format drifted); it surfaces a plain
  //     error and lets the rep press "สร้างใบขอซื้อ" again deliberately.
  const [missingFactoryRetryKey, setMissingFactoryRetryKey] = useState(null);
  // Same loop guard for the lead-time popup. `leadTimeCountries` remembers the country picks
  // already made, so the lead-time retry still carries them when country came first.
  const [leadTimeNames, setLeadTimeNames] = useState(null); // string[] | null
  const [leadTimeRetryKey, setLeadTimeRetryKey] = useState(null);
  const [leadTimeCountries, setLeadTimeCountries] = useState(null);
  const countriesQuery = useQuery({
    queryKey: ['priceImport', 'countries'],
    queryFn: () => api.priceImport.countries(),
    enabled: newFactoryNames != null,
  });
  // Sales presses ออกใบขอซื้อ (IR), one IR per factory is created, and each PDF downloads straight
  // away so sales can hand it over (import downloads the same IR from /fulfilment). A failed
  // download never undoes the create: the toast says so, and the cards below keep their PDF buttons.
  async function downloadCreatedIrs(rows) {
    if (rows.length === 0) return;
    const outcomes = await Promise.allSettled(rows.map(async (row) => {
      const blob = await api.storedImportRequests.download(row.id, undefined);
      downloadBlob(blob, `IR-${row.docNumber ?? `draft-${row.id}`}-${row.factoryName}`, 'pdf');
    }));
    if (outcomes.some((o) => o.status === 'rejected')) {
      showToast?.('error', 'ออกใบขอซื้อ (IR) แล้ว แต่ดาวน์โหลด PDF ไม่สำเร็จ — ดาวน์โหลดได้จากรายการด้านล่าง');
    }
  }
  // Factory-less lines: a free-text line on a direct-quotation deal has no catalogue item and so no
  // factory; sales picks one when creating the IR. Only the direct route is checked
  // (liveDirectQuotation): on the pricing-request route a factory can sit on the request line
  // instead. The server ignores a pick for a line that already has one.
  const factorylessLines = summary?.liveDirectQuotation
    ? items.filter((i) => !String(i.factory ?? '').trim() && !i.catalogPriceId
      // import never orders a line fully reserved from stock (ImportRequestQueryRepository: qty - qty_from_stock > 0)
      && Number(i.qty ?? 0) - Number(i.qtyFromStock ?? 0) > 0)
    : [];
  const [lineFactories, setLineFactories] = useState({});
  const allLinesPicked = factorylessLines.every((l) => lineFactories[l.id]);
  // The picks made so far, in the createDrafts `itemFactories` shape (buildCreatePayload below sends the same pairs).
  const pickedItemFactories = factorylessLines
    .filter((l) => lineFactories[l.id])
    .map((l) => ({ ticketItemId: Number(l.id), factoryId: Number(lineFactories[l.id]) }));
  // Read-only server flag from its own endpoint (the list stays rows-only for the import pages). Under the
  // rows key's prefix, so invalidating the rows refreshes it too. Only an explicit `false` hides the create controls — an older
  // backend that omits it (undefined) keeps them. `uncoveredFactoryNames` feeds the create confirm; an older backend omits it.
  // Slice 6c: `splitPreview` is ImportRequestService's dry run of createDrafts' per-factory split (null for import and
  // sales_manager, absent on an older backend). The unsaved picks go with the read so the preview places those lines
  // where the create will; they are in the key, and the previous answer stays shown while a new pick is re-checked.
  const coverageQuery = useQuery({
    queryKey: [...queryKeys.storedImportRequests(ticketId), 'coverage', pickedItemFactories],
    queryFn: () => api.storedImportRequests.coverage(ticketId,
      pickedItemFactories.length > 0 ? pickedItemFactories : undefined),
    enabled: !!ticketId && canReadStoredIr,
    placeholderData: keepPreviousData,
  });
  const allFactoriesCovered = coverageQuery.data?.hasUncoveredFactories === false;
  // Product codes of the lines a new IR would carry (V293, board KC2). An older backend sends none: no code step then.
  const lineCodes = coverageQuery.data?.lineCodes ?? [];
  const missingCodes = lineCodes.filter((l) => l.missing);
  const waitingCodes = missingCodes.length > 0 && missingCodes.every((l) => l.askedAt); // all of them are with import
  const answeredCodes = lineCodes.filter((l) => !l.missing && l.askedAt && l.savedAt && l.savedByName !== l.askedByName);
  const [codeStepOpen, setCodeStepOpen] = useState(false);
  // A fresh read before the confirm (and after a refusal): a line without a code swaps the confirm for the code step.
  function recheckCoverage() {
    coverageQuery.refetch().then((r) => {
      if (!r.data?.lineCodes?.some((l) => l.missing)) return;
      setConfirmingCreate(false);
      setCodeStepOpen(true);
    });
  }
  const factoryNamesQuery = useQuery({
    queryKey: queryKeys.factoryNames(),
    queryFn: () => api.factoryConfigs.names().then((r) => r?.factories ?? []),
    enabled: canFullWriteStoredIr && factorylessLines.length > 0,
  });
  // The create payload: the optional extras (country retry) plus the picked factories. `undefined`
  // when there is nothing to send, so the request shape for ordinary deals is unchanged.
  function buildCreatePayload(extra) {
    const body = { ...extra };
    if (factorylessLines.length > 0) {
      body.itemFactories = factorylessLines.map((l) => ({
        ticketItemId: Number(l.id), factoryId: Number(lineFactories[l.id]),
      }));
    }
    return Object.keys(body).length > 0 ? body : undefined;
  }
  // The ONE entry point for creating IR drafts: the panel's ออกใบขอซื้อ (IR) button calls it, and so
  // must any external caller (the imperative handle's createIrDrafts() => requestCreateIrDrafts()).
  // Returns false (and says why) while a factory-less line has no factory, so the picker can't be
  // bypassed.
  // A deal whose lines' source has not yet been decided (the จัดซื้อสินค้า button): a hint only, the IR create is the decision.
  const sourcePending = Boolean(procurementSource?.pending);
  // ออกใบขอซื้อ (IR) numbers and issues one IR per factory and cannot be undone, so it asks first.
  // The country / lead-time popup retries continue this confirmed create and call the mutation
  // directly.
  const [confirmingCreate, setConfirmingCreate] = useState(false);
  const [pendingStock, setPendingStock] = useState(null); // { item, qtyFromStock } | null
  function requestCreateIrDrafts() {
    if (!allLinesPicked) {
      showToast?.('error', 'เลือกโรงงานให้ครบทุกรายการก่อนออกใบขอซื้อ (IR)');
      document.querySelector('[data-testid="deal-fulfilment-stored-ir"]')?.scrollIntoView?.({ block: 'start' });
      return false;
    }
    if (createDraftsMutation.isPending) return false;
    if (missingCodes.length > 0) {
      setCodeStepOpen(true);
      return true;
    }
    recheckCoverage(); // the confirm names the factories from a fresh read
    setConfirmingCreate(true);
    return true;
  }
  const createDraftsMutation = useMutation({
    // Remember which rows already existed, so only the NEWLY created IRs download (the endpoint
    // answers with every row of the deal).
    mutationFn: async (payload) => {
      const knownIds = new Set(storedIrRows.map((r) => r.id));
      const result = await api.storedImportRequests.createDrafts(ticketId, payload);
      return { result, knownIds };
    },
    onSuccess: ({ result, knownIds }) => {
      showToast?.('success', 'ออกใบขอซื้อ (IR) แล้ว');
      downloadCreatedIrs((result?.importRequests ?? []).filter((r) => !knownIds.has(r.id) && r.status !== 'SUPERSEDED'));
      setNewFactoryNames(null);
      setMissingFactoryRetryKey(null);
      setLeadTimeNames(null);
      setLeadTimeRetryKey(null);
      setLeadTimeCountries(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.storedImportRequests(ticketId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.importDeal(ticketId) });
      invalidateAfterFulfilmentChange();
    },
    onError: (err, variables) => {
      if (typeof err.message === 'string' && err.message.startsWith(MISSING_CODE_PREFIX)) {
        recheckCoverage();
      }
      if (typeof err.message === 'string' && err.message.startsWith(MISSING_LEAD_TIME_PREFIX)) {
        const names = parseFactoryNames(err.message, MISSING_LEAD_TIME_PREFIX);
        const key = [...names].map((n) => n.toLowerCase()).sort().join('|');
        setNewFactoryNames(null);
        setMissingFactoryRetryKey(null);
        if (variables?.leadTimes?.length && key === leadTimeRetryKey) {
          setLeadTimeNames(null);
          setLeadTimeRetryKey(null);
          setLeadTimeCountries(null);
          onError(new Error('ยังระบุระยะเวลานำเข้าไม่ครบ — กรุณากดออกใบขอซื้อ (IR) อีกครั้งแล้วลองใหม่'));
          return;
        }
        setLeadTimeCountries(variables?.newFactoryCountries ?? null);
        setLeadTimeRetryKey(key);
        setLeadTimeNames(names);
        return;
      }
      if (typeof err.message === 'string' && err.message.startsWith(MISSING_COUNTRY_PREFIX)) {
        const names = parseFactoryNames(err.message, MISSING_COUNTRY_PREFIX);
        const key = [...names].map((n) => n.toLowerCase()).sort().join('|');
        const wasARetry = Boolean(variables?.newFactoryCountries?.length);
        if (wasARetry && key === missingFactoryRetryKey) {
          setNewFactoryNames(null);
          setMissingFactoryRetryKey(null);
          onError(new Error('ยังระบุโรงงานไม่ครบ — กรุณากดออกใบขอซื้อ (IR) อีกครั้งแล้วลองใหม่'));
          return;
        }
        setMissingFactoryRetryKey(key);
        setNewFactoryNames(names);
        return;
      }
      onError(err);
    },
  });

  // "กำหนดวันที่ต้องการของ": the DEAL-level value every NEW draft snapshots its requiredByNote from
  // (ImportRequestService#setRequiredByNote / #issue's fallback). Write-only here: no ticket DTO
  // carries it (it lives on ImportRequestQueryRepository's internal TicketSnapshot), so this is an
  // uncontrolled note typed once. Sales (owner) or CEO, from DealStage.ORDER_RECEIVED.
  const [dealRequiredByDraft, setDealRequiredByDraft] = useState('');
  const [requiredByOpen, setRequiredByOpen] = useState(false);
  // Best-effort READ-BACK: with no GET for the deal-level value, a factory row's own
  // requiredByNote (snapshotted from it in ImportRequestService#insertDraft) is the closest proxy,
  // so the field doesn't show blank for a rep to overwrite with an empty save. Seeded once, never
  // on every row change, so it can't clobber an in-progress edit.
  const [requiredByNoteSeeded, setRequiredByNoteSeeded] = useState(false);
  useEffect(() => {
    if (requiredByNoteSeeded || liveStoredIrRows.length === 0) return;
    const note = liveStoredIrRows.find((r) => r.requiredByNote)?.requiredByNote;
    if (note) { setDealRequiredByDraft(note); setRequiredByOpen(true); }
    setRequiredByNoteSeeded(true);
  }, [requiredByNoteSeeded, liveStoredIrRows]);
  const setDealRequiredByMutation = useMutation({
    mutationFn: (requiredByNote) => api.storedImportRequests.setRequiredByNote(ticketId, { requiredByNote }),
    // Does NOT blank the field after a save: the typed value is what is now current on the deal.
    onSuccess: () => showToast?.('success', 'บันทึกกำหนดวันที่ต้องการของแล้ว'),
    onError,
  });

  // ── ใบขอซื้อ (F-SM-001) — legacy PREVIEW, per brand ───────────────────────────────────────────
  // One form per BRAND on the deal, generated on demand. Nothing is stored, so the ReF. No. is
  // typed here rather than minted (see ImportRequestQueryRepository's Javadoc). Hidden once
  // `hasStoredIrs`.
  const [irRef, setIrRef] = useState('');
  const brandsQuery = useQuery({
    queryKey: queryKeys.importRequestBrands(ticketId),
    queryFn: () => api.importRequests.brands(ticketId).then((r) => r.brands ?? []),
    // Import/CEO only — the same pair ImportRequestService.IR_ROLES enforces. Gating the QUERY, not just the
    // markup, keeps a 403 out of the console for every sales viewer of this tab.
    enabled: !!ticketId && isFulfilment,
  });
  const irBrands = brandsQuery.data ?? [];

  // Sheet count per brand is advisory, so failures are SWALLOWED: F-SM-001 has no continuation
  // variant, and a 2-sheet form is worth knowing about before printing. allSettled because mockApi
  // refuses this deliberately (it won't reimplement the renderer's pagination), and a mock-mode
  // tester should still see the brand list and download button.
  const irPagesQuery = useQuery({
    queryKey: [...queryKeys.importRequestBrands(ticketId), 'pages', irBrands],
    queryFn: async () => {
      const results = await Promise.allSettled(
        irBrands.map((brand) => api.importRequests.pages(ticketId, brand, null)));
      return Object.fromEntries(irBrands.map((brand, i) => [
        brand,
        results[i].status === 'fulfilled' ? results[i].value?.pageCount ?? null : null,
      ]));
    },
    enabled: !!ticketId && isFulfilment && irBrands.length > 0,
  });
  const irPages = irPagesQuery.data ?? {};

  const downloadIrMutation = useMutation({
    mutationFn: (brand) => api.importRequests.download(ticketId, brand, irRef.trim() || null, null),
    onSuccess: (blob, brand) => {
      // Hand the file over rather than navigating: the response is an authenticated GET, so an would issue a second
      // unauthenticated request in some browsers.
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `IR-${irRef.trim() || 'draft'}-${brand}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
    onError,
  });

  const deliveriesQuery = useQuery({
    queryKey: queryKeys.ticketDeliveries(ticketId),
    queryFn: () => api.tickets.listDeliveries(ticketId).then((r) => r.items ?? []),
    enabled: !!ticketId,
  });
  const deliveryRecords = deliveriesQuery.data ?? [];

  function invalidateAfterFulfilmentChange() {
    // Import's own per-deal page reads fulfillmentStatus/items/rows from GET /api/import/deals/{id}.
    queryClient.invalidateQueries({ queryKey: queryKeys.importDeal(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketActions(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketDeliveries(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.storedImportRequests(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.ticketIncoming(ticketId) });
    queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(ticketId) });
    queryClient.invalidateQueries({ queryKey: ['tickets', 'deliveryAllowance', ticketId] });
    queryClient.invalidateQueries({ queryKey: ['tickets', 'list'] });
    queryClient.invalidateQueries({ queryKey: queryKeys.dashboardSummary() });
    queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
  }

  function onError(err) {
    showToast?.('error', err.message || 'ดำเนินการไม่สำเร็จ');
  }

  const markIrSentMutation = useMutation({
    mutationFn: () => api.tickets.markIrSent(ticketId),
    onSuccess: () => { showToast?.('success', 'ส่งคำขอนำเข้าแล้ว'); invalidateAfterFulfilmentChange(); },
    onError,
  });
  const markShippingMutation = useMutation({
    mutationFn: () => api.tickets.markShipping(ticketId),
    onSuccess: () => { showToast?.('success', 'สินค้าอยู่ระหว่างขนส่ง'); invalidateAfterFulfilmentChange(); },
    onError,
  });
  const markGoodsReceivedMutation = useMutation({
    mutationFn: () => api.tickets.markGoodsReceived(ticketId),
    onSuccess: () => { showToast?.('success', 'รับสินค้าแล้ว'); invalidateAfterFulfilmentChange(); },
    onError,
  });
  const setItemWeightMutation = useMutation({
    mutationFn: (payload) => api.tickets.updateItemWeightMultipliers(ticketId, payload),
    onSuccess: () => { showToast?.('success', 'บันทึกน้ำหนักคอมมิชชั่นต่อรายการแล้ว'); setWeightOpen(false); invalidateAfterFulfilmentChange(); },
    onError,
  });
  // ไม่ได้รับของ (sales manager / CEO): mark a line the factory never sent, or take the mark off
  const [notDeliveredFor, setNotDeliveredFor] = useState(null);
  const clearNotDeliveredMutation = useMutation({
    mutationFn: (item) => api.tickets.clearNotDelivered(ticketId, item.id),
    onSuccess: () => { showToast?.('success', 'ยกเลิกการบันทึกไม่ได้รับของแล้ว'); invalidateAfterFulfilmentChange(); },
    onError: (e) => showToast?.('error', e?.message ?? 'ยกเลิกไม่สำเร็จ'),
  });
  const canMarkNotDelivered = role === 'sales_manager' || role === 'ceo';
  const reserveStockMutation = useMutation({
    mutationFn: ({ itemId, qtyFromStock }) => api.tickets.reserveStock(ticketId, { lines: [{ itemId, qtyFromStock }] }),
    onSuccess: () => { showToast?.('success', 'บันทึกสินค้าจากสต็อกแล้ว'); invalidateAfterFulfilmentChange(); },
    onError,
  });
  // The can.* checks are the status+role permission checks that used to be routed through
  // TicketDetailPage's shared actionMutation/doAction.
  //
  // The status/fulfillmentStatus matching for the four linear fulfilment-chain steps is
  // importActions.js's nextFulfilmentActionCode, shared with
  // ImportFulfilmentPage (งานนำเข้า), so those surfaces never disagree with this panel about which
  // stage a deal is at. ImportFulfilmentPage performs the same four transitions from a list row,
  // so it invalidates the same query-key set as invalidateAfterFulfilmentChange above; change one
  // and change the other, or a deal advanced on one surface renders its old stage on the other.
  // hasAction(...) && isFulfilment still gate whether THIS viewer may act (list rows don't carry
  // availableActions, so that check stays local).
  const fulfilmentActionCode = nextFulfilmentActionCode({ status: st, fulfillmentStatus: fs });
  const can = {
    markIrSent:         hasAction('IR_SENT') && fulfilmentActionCode === 'markIrSent' && isFulfilment,
    markShipping:       hasAction('SHIPPING') && fulfilmentActionCode === 'markShipping' && isFulfilment,
    markGoodsReceived:  hasAction('GOODS_RECEIVED') && fulfilmentActionCode === 'markGoodsReceived' && isFulfilment,
    // There is no reserve-from-stock control: a stock line ends at the CEO's price and waits for delivery.
    // Stages 13-14 (ส่งมอบสินค้า) belong to Sales, additive to import/CEO.
    // `isFulfilment` is not ANDed in here: the backend gate is ownership-aware
    // (TicketService.canWriteDelivery = FULFILMENT_ROLES ∪ (sales ∧ owner)) and `actions()`
    // advertises RECORD_PARTIAL_DELIVERY/COMPLETE_DELIVERY off that same predicate. ANDing the old
    // role set would discard the server's answer, leaving the capability "live but invisible" to
    // the owning rep. hasAction() already carries the ownership rule.
    // Same ownership-aware server answer as recordDelivery (TicketService#canDeclareStockCoverage).
    reserveStock:       hasAction('RESERVE_STOCK'),
    // V148 (per-item stock-commission weighting): sales_manager/ceo only -- unlike reserveStock above, this DOES
    // keep a local role check alongside hasAction(), matching every other entry in this object except
    // reserveStock's own documented exception.
    setItemWeight:      hasAction('SET_ITEM_WEIGHT_MULTIPLIER') && (role === 'sales_manager' || role === 'ceo'),
  };
  // The server refuses the deal-level chain once ANY live per-factory row exists, DRAFT included
  // (TicketRepository#hasLiveImportRequests), so the buttons go with it. There is no one-click
  // issue-IR: a deal issues per factory.
  const showDealLevelChain = !hasStoredIrs;

  function openWeightModal() {
    const lines = {};
    items.forEach((item) => { lines[item.id] = String(item.weightMultiplier ?? 1); });
    setWeightDraft(lines);
    setWeightOpen(true);
  }

  function handleSetItemWeight() {
    const lines = items.map((item) => ({
      itemId: item.id,
      weightMultiplier: Number(weightDraft[item.id] || 1),
    }));
    setItemWeightMutation.mutate({ lines });
  }

  // The deal page's sticky ขั้น 11 button drives this panel's own create (modal + PDF download stay here).
  const showIrSection = () => document.getElementById('deal-fulfilment-stored-ir')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  useImperativeHandle(ref, () => ({
    createIrDrafts: () => { showIrSection(); return requestCreateIrDrafts(); },
    showIrSection,
  }));

  // The create confirm: the factories the server says are uncovered, plus the ones the rep picked for
  // factory-less lines (a pick that already has a live IR, or that the server named, adds nothing).
  // Names unavailable (older backend, or the re-check failed): the generic line, still naming the picks.
  const pickedNames = factorylessLines
    .map((l) => (factoryNamesQuery.data ?? []).find((f) => String(f.id) === String(lineFactories[l.id])))
    .filter((f) => f && !liveStoredIrRows.some((r) => String(r.factoryId) === String(f.id)))
    .map((f) => f.factoryName);
  const serverNames = coverageQuery.isError ? undefined : coverageQuery.data?.uncoveredFactoryNames;
  const confirmNames = serverNames ? [...new Set([...serverNames, ...pickedNames])] : [];
  // Slice 6c: the server's dry run of the split, already including the picks (they went with the read). When it is
  // there it is the whole answer — nothing is added to it by name on this side.
  const splitPreview = coverageQuery.isError ? null : (coverageQuery.data?.splitPreview ?? null);
  // Fix round L5: the warning says the IR cannot be issued while a line has no factory, so the button agrees. The
  // server's 409 (ImportRequestService#resolveFactoryGroups) stays the backstop.
  const hasUnplacedLines = (splitPreview?.linesWithoutFactory?.length ?? 0) > 0;
  const coverageLoading = coverageQuery.isFetching;
  // Drawing m-ir (2026-11-16): "N โรงงาน" and a โรงงาน table. The factories are the same `confirmNames` the old
  // one-line confirm named (the server's coverage names plus the rep's picks). The drawing's per-factory รายการ count
  // and ระยะเวลานำเข้า were not built then because coverage returned names only; slice 6c adds them from
  // `splitPreview` (IrSplitPreview above), and the names-only table stays as the fallback for a backend without it.
  // "ส่งถึงฝ่ายนำเข้าทันที" is what createDrafts does: each new row is issued at once and
  // ImportRequestService#notifyImportOfIssuedIr notifies the import role.
  let createConfirmMessage = 'กำลังตรวจสอบโรงงาน…';
  if (!coverageLoading && allFactoriesCovered) {
    // Another session issued the last one since this page loaded: a create now would only 409.
    createConfirmMessage = 'ทุกโรงงานมีใบขอซื้อแล้ว — ไม่มีใบขอซื้อที่ต้องออก';
  } else if (!coverageLoading) {
    createConfirmMessage = (
      <div className="flex flex-col gap-3.5">
        {/* First in the scrolling body, so a short phone shows it with the footer's ออกใบขอซื้อ (fix round 1, F4).
            Not the drawing's "แก้ไขหรือลบไม่ได้" (F1): an issued IR can be corrected by a ฉบับแก้ไข —
            ImportRequestService#revise, same requireFullWrite gate as createDrafts, until the goods are RECEIVED —
            but it can never be deleted. */}
        {prePortal ? (
          <DialogCallout tone="info" testId="ir-pre-portal-note">
            งานนี้เดินมาก่อนใช้ระบบ ออกใบขอซื้อได้โดยไม่ต้องยืนยันคำสั่งซื้อหรือรับมัดจำในระบบก่อน แต่ต้องมีใบเสนอราคาที่อนุมัติแล้ว
          </DialogCallout>
        ) : null}
        <DialogCallout tone="warn" testId="ir-confirm-warning">
          ออกเลข IR แล้วลบไม่ได้ · ขนาด จำนวน และสินค้าแก้ได้ด้วยการออกฉบับแก้ไขเท่านั้น
        </DialogCallout>
        {splitPreview ? (
          <IrSplitPreview preview={splitPreview} />
        ) : confirmNames.length > 0 ? (
          <>
            <DialogSummary icon="truck" testId="ir-confirm-summary">
              {`${confirmNames.length} โรงงาน · ส่งถึงฝ่ายนำเข้าทันที`}
            </DialogSummary>
            <DialogTable label="โรงงานที่จะออกใบขอซื้อ">
              <thead><tr><th scope="col" className={dialogTh}>โรงงาน</th></tr></thead>
              <tbody>
                {confirmNames.map((name) => <tr key={name}><td className={dialogTd}>{name}</td></tr>)}
              </tbody>
            </DialogTable>
            <p className="m-0 text-xs text-text-muted">รายการและระยะเวลานำเข้าของแต่ละโรงงานจะแสดงในใบขอซื้อแต่ละใบหลังออก</p>
          </>
        ) : (
          // Names unavailable (older backend, or the re-check failed): the generic line, still naming the picks.
          <DialogSummary icon="truck" testId="ir-confirm-summary">
            {`ระบบจะออกเลขใบขอซื้อ (IR) หนึ่งใบต่อโรงงาน · ส่งถึงฝ่ายนำเข้าทันที${pickedNames.length > 0 ? ` (โรงงานที่เลือก: ${pickedNames.join(', ')})` : ''}`}
          </DialogSummary>
        )}
      </div>
    );
  }

  const offersCreate = canReadStoredIr && canFullWriteStoredIr && !allFactoriesCovered && !allLinesFromStock;

  // One import status line per IR card: the step label, plus how much has arrived when only part has. A link to นำของเข้า
  // for this deal only when the viewer may open /my-orders and that list holds a row of this deal.
  const myIncomingQuery = useQuery({
    queryKey: queryKeys.myIncoming(),
    queryFn: () => api.myIncoming.get(),
    enabled: !!ticketId && canAccessPath('/my-orders', user),
    retry: false,
  });
  const linkIncoming = (myIncomingQuery.data?.rows ?? []).some((r) => String(r.ticketId) === String(ticketId));
  // The deal page's old incoming panel gate: the CEO, or the owning or keying sales rep.
  const canMessageImport = role === 'ceo' || (role === 'sales' && isSalesOwner(summary, user));
  const [messaging, setMessaging] = useState(null);
  function irStatusLine(row, prefix = null) {
    const step = importStepMeta(row.importStep);
    const arrival = partialArrival(incomingIrOf(row));
    const arrivalText = !arrival ? null : arrival.mixed ? 'ถึงแล้วไม่ครบ'
      : arrival.notDelivered && arrival.nothing ? `ไม่ได้รับของ ${arrival.notDelivered} ${arrival.unit}`.trim()
        : [['ถึงแล้ว', arrival.received, '/', arrival.ordered, arrival.unit].filter(Boolean).join(' '),
          arrival.notDelivered ? `ไม่ได้รับของ ${arrival.notDelivered}` : null, arrival.missing ? `ขาด ${arrival.missing}` : null].filter(Boolean).join(' · ');
    const text = [prefix, step ? `${step.s} ${step.label}` : row.importStep, arrivalText].filter(Boolean).join(' · ');
    const line = linkIncoming ? (
      <Link to={`/my-orders?leg=in&deal=${ticketId}`} className="font-bold text-link no-underline" data-testid={`ir-status-line-${row.id}`}>{text} ›</Link>
    ) : <span className="font-bold text-text-secondary" data-testid={`ir-status-line-${row.id}`}>{text}</span>;
    const inIr = incomingIrOf(row);
    const lots = inIr?.lots ?? [];
    const docNumber = row.docNumber ?? inIr?.docNumber;
    // Live issued IRs only; an IR with no lot waits for an import round, and that is known only once the incoming data has loaded.
    const live = (row.status ?? 'ISSUED') === 'ISSUED';
    if (!canMessageImport || !docNumber || !live || !incomingQuery.isSuccess) return line;
    return (
      <span className="inline-flex flex-wrap items-center gap-2">{line}
        <Button type="button" size="sm" variant="secondary" data-testid={`ir-message-${row.id}`}
          onClick={() => setMessaging({ ir: inIr ?? { docNumber, factoryName: row.factoryName }, lots })}>ข้อความถึงฝ่ายนำเข้า</Button>
      </span>
    );
  }

  // Spec 0021: the ใบขอซื้อ (IR) block leads the ส่งของ tab, never inside a fold. The strip is its header line.
  const incomingEverywhere = incomingQuery.data?.totalOrdered != null && (incomingQuery.data.irs ?? []).some((ir) => hasArrivedLot(ir) || Number(ir.notDelivered) > 0)
    && Number(incomingQuery.data.totalReceived) < Number(incomingQuery.data.totalOrdered);

  const readsIncoming = (incomingQuery.data?.irs ?? []).length > 0 || incomingQuery.data?.unlinked?.length > 0;

  return (
    <div className="flex flex-col gap-4" data-testid="deal-fulfilment-panel">
      <div className="flex flex-col gap-4">
        {canReadStoredIr || fs || can.setItemWeight || readsIncoming ? (
          <div className={cn(STEP_BOX, 'border-border-strong')} data-testid="deal-fulfilment-ir-block">
            <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
              <div className="flex min-w-0 flex-col gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <strong className={STEP_TITLE}>ใบขอซื้อ (IR)</strong>
                  {offersCreate && missingCodes.length > 0 ? (
                    <StatusBadge tone={waitingCodes ? 'info' : 'warning'}>
                      {waitingCodes ? `รอฝ่ายนำเข้าใส่รหัส ${missingCodes.length} รายการ` : `${missingCodes.length} รายการยังไม่มีรหัสสินค้า`}
                    </StatusBadge>
                  ) : offersCreate && answeredCodes.length > 0 ? <StatusBadge tone="success">รหัสครบแล้ว</StatusBadge> : null}
                </span>
                {/* The same at-a-glance strip import's own per-deal page shows (fulfilment status → ถึงไทย X/N โรงงาน → ส่งมอบ N%). */}
                {fs ? (
                  <ImportStatusStrip
                    testIdPrefix="deal-fulfilment"
                    fulfilment={fsLabel}
                    arrivedCount={arrivedIrCount}
                    issuedCount={issuedIrRows.length}
                    deliveryPct={totalOrdered > 0 ? deliveryProgress : null}
                    goodsArrival={incomingEverywhere
                      ? { received: formatQty(incomingQuery.data.totalReceived), ordered: formatQty(incomingQuery.data.totalOrdered), unit: incomingQuery.data.totalUnit ?? '' } : null}
                  />
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {/* Pending alone: on a new deal the dialog is read-only and only records ยืนยัน, so whoever sees the hint below gets the button it names. */}
                {canReadStoredIr && canDeclareStock && sourcePending && onChooseProcurementSource ? (
                  <Button type="button" size="sm" variant="primary" className="whitespace-nowrap"
                    onClick={onChooseProcurementSource} data-testid="deal-fulfilment-choose-source">
                    จัดซื้อสินค้า
                  </Button>
                ) : null}
                {offersCreate && waitingCodes ? (
                  <Button type="button" size="sm" variant="secondary" className="whitespace-nowrap mobile:min-h-11" onClick={requestCreateIrDrafts} data-testid="deal-fulfilment-type-codes">ใส่รหัสเอง</Button>
                ) : offersCreate ? (
                  <Button type="button" size="sm" variant="primary" className="whitespace-nowrap" disabled={createDraftsMutation.isPending || !allLinesPicked}
                    onClick={requestCreateIrDrafts} data-testid="deal-fulfilment-create-ir-drafts">
                    {/* Once the deal has rows, "ออกใบขอซื้อ (IR)" would read as creating a fresh set
                        for every factory; createDrafts SKIPS factories already covered, so the label
                        says what it does the second time. */}
                    {liveStoredIrRows.length > 0 ? 'ออกใบขอซื้อ (IR) โรงงานที่ยังไม่มี' : 'ออกใบขอซื้อ (IR)'}
                  </Button>
                ) : null}
                {can.setItemWeight ? (
                  <Button type="button" size="sm" variant="secondary" className="whitespace-nowrap" disabled={setItemWeightMutation.isPending}
                    onClick={openWeightModal} data-testid="deal-fulfilment-set-item-weight">
                    ตั้งน้ำหนักคอมมิชชั่นต่อรายการ
                  </Button>
                ) : null}
              </div>
            </div>
            {fs && incomingQuery.isError && incomingQuery.error?.status !== 403 ? (
              <p role="alert" className="m-0 flex flex-wrap items-center gap-2 text-xs font-bold text-danger" data-testid="deal-fulfilment-incoming-error">
                โหลดจำนวนที่ถึงโกดังไม่สำเร็จ ตัวเลขด้านล่างอาจไม่ตรงกับของจริง
                <Button type="button" size="sm" variant="secondary" onClick={() => incomingQuery.refetch()}>ลองอีกครั้ง</Button>
              </p>
            ) : null}
            {/* Legacy deals only: the deal-level chain (fulfillmentStatus null until the first IR; gone once any per-factory row exists). */}
            {fs && showDealLevelChain && (can.markIrSent || can.markShipping || can.markGoodsReceived) ? (
              <div className="flex flex-wrap gap-2">
                {can.markIrSent ? (
                  <Button type="button" variant="primary" disabled={markIrSentMutation.isPending}
                    onClick={() => markIrSentMutation.mutate()} data-testid="deal-fulfilment-mark-ir-sent">
                    ส่งคำขอนำเข้าแล้ว
                  </Button>
                ) : can.markShipping ? (
                  <Button type="button" variant="primary" disabled={markShippingMutation.isPending}
                    onClick={() => markShippingMutation.mutate()} data-testid="deal-fulfilment-mark-shipping">
                    สินค้าออกเดินทาง
                  </Button>
                ) : (
                  <Button type="button" variant="primary" disabled={markGoodsReceivedMutation.isPending}
                    onClick={() => markGoodsReceivedMutation.mutate()} data-testid="deal-fulfilment-mark-goods-received">
                    รับสินค้าแล้ว
                  </Button>
                )}
              </div>
            ) : null}
        {/* ใบขอซื้อรายโรงงาน — the STORED aggregate. Visible to CEO/import/sales_manager
            unrestricted, and to sales only for a deal they own (mirrors
            ImportRequestService#requireRead; canReadStoredIr above). */}
        {incomingQuery.data?.unlinked?.length > 0 ? (
          <div role="alert" className="rounded-md border border-warning-border bg-warning-bg-soft p-3 text-sm text-text" data-testid="incoming-unlinked">
            <b>สินค้าเหล่านี้อยู่ใน IR แต่ไม่อยู่ในรายการของงาน จึงยังส่งมอบครบไม่ได้</b>
            <ul className="my-1 pl-5">
              {incomingQuery.data.unlinked.map((g, i) => <li key={i}>{g.product} {formatQty(g.qty)}{g.unit ? ` ${g.unit}` : ''} ({g.docNumber})</li>)}
            </ul>
            สินค้านี้ถูกพักไว้ ยังส่งมอบครบไม่ได้ — ติดต่อฝ่ายนำเข้าหรือผู้ดูแลระบบ (ฝ่ายขายดูได้อย่างเดียว)
          </div>
        ) : null}
        {!canReadStoredIr && (incomingQuery.data?.irs ?? []).length > 0 ? (
          <div className="flex flex-col gap-1" data-testid="deal-fulfilment-incoming-readonly">
            {incomingQuery.data.irs.map((ir) => <div key={ir.importRequestId} className="text-sm">{irStatusLine({ id: ir.importRequestId, importStep: ir.importStep }, ir.docNumber)}</div>)}
          </div>
        ) : null}
        {canReadStoredIr ? (
          <div className="flex flex-col gap-3" id="deal-fulfilment-stored-ir" data-testid="deal-fulfilment-stored-ir">
            {offersCreate && missingCodes.length > 0 ? (
              <div className="flex flex-col gap-0.5 text-xs text-text-secondary" data-testid="ir-code-hint">
                {waitingCodes ? (
                  <>
                    {missingCodes.map((l) => <span key={l.ticketItemId}><b>{[l.name, l.size].filter(Boolean).join(' ')}</b> · ถามเมื่อ {formatThaiDateTime(l.askedAt)}</span>)}
                    <span className="text-text-muted">ฝ่ายนำเข้าใส่แล้วจะมีแจ้งเตือน กลับมาออก IR ได้เลย</span>
                  </>
                ) : `ระบบจะให้ใส่รหัส ${missingCodes.length} รายการก่อนออกเลข`}
              </div>
            ) : offersCreate && answeredCodes.length > 0 ? (
              <div className="flex flex-col gap-0.5 text-xs text-text-secondary" data-testid="ir-code-answered">
                {answeredCodes.map((l) => <span key={l.ticketItemId}>ฝ่ายนำเข้าใส่รหัส <code className="font-bold">{l.code}</code> ให้แล้ว · {formatThaiDateTime(l.savedAt)}</span>)}
              </div>
            ) : null}
            {canDeclareStock && !allFactoriesCovered && !allLinesFromStock && sourcePending && !waitingCodes ? (
              <p className="m-0 text-xs font-bold text-text-secondary" data-testid="ir-source-hint">โดยปกติกด “จัดซื้อสินค้า” เพื่อเลือกที่มาสินค้าก่อน หรือออกใบขอซื้อ (IR) ได้เลย ระบบถือว่าสั่งนำเข้า</p>
            ) : null}
            {!canDeclareStock && !allFactoriesCovered && !allLinesFromStock && sourcePending ? (
              <p className="m-0 text-xs font-bold text-text-secondary" data-testid="ir-source-wait-hint">โดยปกติ CEO หรือฝ่ายขายเจ้าของงานกด “จัดซื้อสินค้า” ก่อนออกใบขอซื้อ (IR)</p>
            ) : null}
            {allFactoriesCovered ? (
              <p className="m-0 text-xs font-bold text-text-secondary" data-testid="deal-fulfilment-all-covered">
                {liveStoredIrRows.length > 0 ? 'ทุกโรงงานออกใบขอซื้อแล้ว' : 'ไม่มีรายการที่ต้องออกใบขอซื้อ'}
              </p>
            ) : (
              <p className="text-2xs text-text-muted">
                หนึ่งใบต่อหนึ่งโรงงาน — สร้างอัตโนมัติจากรายการสินค้าที่ต้องสั่งนำเข้า (ไม่รวมรายการจากสต็อก)
              </p>
            )}
            {canFullWriteStoredIr && !allFactoriesCovered && factorylessLines.length > 0 ? (
              <div className="grid gap-2 rounded-md border border-dashed border-border-muted p-3" data-testid="ir-line-factory-picker">
                <p className="m-0 text-xs font-bold text-text-secondary">
                  รายการต่อไปนี้ยังไม่มีโรงงาน — เลือกโรงงานก่อนออกใบขอซื้อ (IR)
                </p>
                {factoryNamesQuery.isError ? (
                  <p className="m-0 text-xs font-bold text-danger" data-testid="ir-line-factory-error">
                    โหลดรายชื่อโรงงานไม่สำเร็จ — {factoryNamesQuery.error?.message || 'ลองใหม่อีกครั้ง'}
                  </p>
                ) : null}
                {factorylessLines.map((line) => (
                  <label key={line.id} className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                    <span className="min-w-40 flex-1">{[line.brand, line.model].filter(Boolean).join(' ') || `รายการ ${line.id}`}</span>
                    <select
                      value={lineFactories[line.id] ?? ''}
                      onChange={(e) => setLineFactories((prev) => ({ ...prev, [line.id]: e.target.value }))}
                      data-testid={`ir-line-factory-${line.id}`}
                    >
                      <option value="">เลือกโรงงาน</option>
                      {(factoryNamesQuery.data ?? []).map((f) => (
                        <option key={f.id} value={f.id}>{f.factoryName}</option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            ) : null}
            {canSetRequiredBy && !allFactoriesCovered ? (
              requiredByOpen || dealRequiredByDraft ? (
              <label className="flex flex-wrap items-center gap-2 text-xs font-bold text-text-secondary">
                กำหนดวันที่ต้องการของ (ค่าเริ่มต้นสำหรับใบใหม่)
                <input
                  type="text"
                  className="min-w-48 flex-1"
                  value={dealRequiredByDraft}
                  placeholder="เช่น Within 21/5/26"
                  onChange={(e) => setDealRequiredByDraft(e.target.value)}
                  data-testid="deal-required-by-note"
                />
                <Button type="button" size="sm" variant="secondary" disabled={setDealRequiredByMutation.isPending}
                  onClick={() => setDealRequiredByMutation.mutate(dealRequiredByDraft)}
                  data-testid="deal-required-by-note-save">
                  บันทึก
                </Button>
              </label>
              ) : (
                <button type="button" className="w-fit border-0 bg-transparent p-0 text-xs font-bold text-info underline"
                  onClick={() => setRequiredByOpen(true)} data-testid="deal-required-by-toggle">
                  + กำหนดวันที่ต้องการของ (ไม่บังคับ)
                </button>
              )
            ) : null}
            {storedIrQuery.isLoading ? (
              <p className="text-xs text-text-muted">กำลังโหลดใบขอซื้อ…</p>
            ) : storedIrQuery.isError ? (
              <p className="text-xs font-bold text-danger" data-testid="deal-fulfilment-stored-ir-error">
                โหลดใบขอซื้อรายโรงงานไม่สำเร็จ — {storedIrQuery.error?.message || 'ลองรีเฟรชหน้านี้อีกครั้ง'}
              </p>
            ) : liveStoredIrRows.length === 0 ? (
              <p className="text-xs text-text-muted">ยังไม่มีใบขอซื้อสำหรับงานนี้</p>
            ) : (
              <div className="flex flex-col gap-3">
                {liveStoredIrRows.map((row) => (
                  <ImportRequestFactoryCard
                    key={row.id}
                    row={row}
                    ticketId={ticketId}
                    canFullWrite={canFullWriteStoredIr}
                    canFooterWrite={canFooterWriteStoredIr}
                    canSetLeadTime={canAdvanceStoredIr}
                    canEmailWrite={canEmailWriteStoredIr}
                    showOrderEmail={role !== 'sales'}
                    dealLabel={[summary?.customerName, summary?.code].filter(Boolean).join(' · ')}
                    pageLink={`/tickets/${ticketId}/import-requests/${row.id}`}
                    showToast={showToast}
                    dealNoun="งาน"
                    showReadOnlyChip
                    statusLine={row.importStep ? irStatusLine(row) : null}
                  />
                ))}
              </div>
            )}
          </div>
        ) : null}
          </div>
        ) : null}

        {/* ใบขอซื้อ (F-SM-001) — legacy PREVIEW, one form per BRAND, not a step of its own, so no
            StepNumber. Import/CEO only: ImportRequestService.IR_ROLES is {import, ceo}, so
            rendering this for sales would offer a control that 403s. Hidden once the deal has any
            STORED row; the section above supersedes it. */}
        {isFulfilment && !hasStoredIrs ? (
          <div className={STEP_BOX}
            data-testid="deal-fulfilment-import-request">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <strong className={STEP_TITLE}>ใบขอซื้อ (F-SM-001)</strong>
                <StepRoleTag owners={['import', 'ceo']} viewerRole={role} />
              </div>
              <label className="flex items-center gap-2 text-xs font-bold text-text-secondary">
                เลขที่ (ReF. No.)
                <input
                  className="w-32"
                  value={irRef}
                  placeholder="IR26001"
                  onChange={(event) => setIrRef(event.target.value)}
                  data-testid="deal-fulfilment-ir-ref"
                />
              </label>
            </div>

            {/* กำหนดวันที่ต้องการของ is SALES's field and there is nowhere to store it yet, so it
                prints blank for handwriting. This panel does NOT offer import an input for it:
                filling in another department's field is worse than leaving it empty. */}
            <p className="text-2xs text-text-muted">
              หนึ่งใบต่อหนึ่งแบรนด์ · เว้นเลขที่ว่างไว้ได้ แล้วเขียนบนแบบฟอร์ม ·
              ช่อง “กำหนดวันที่ต้องการของ” และช่องลงนามจะเว้นว่างไว้สำหรับเขียนและเซ็นด้วยมือ
            </p>

            {brandsQuery.isLoading ? (
              <p className="text-xs text-text-muted">กำลังโหลดแบรนด์ในงานนี้…</p>
            ) : brandsQuery.isError ? (
              <p className="text-xs text-danger">ไม่สามารถโหลดแบรนด์ในงานนี้ได้</p>
            ) : irBrands.length === 0 ? (
              <p className="text-xs text-text-muted">
                ยังไม่มีแบรนด์ในรายการสินค้า — ต้องระบุแบรนด์ก่อนจึงจะออกใบขอซื้อได้
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {irBrands.map((brand) => (
                  <div key={brand}
                    className="flex items-center justify-between gap-2 rounded-md border border-border-subtle px-3 py-2 text-xs">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <strong className="min-w-0 truncate">{brand}</strong>
                      {irPages[brand] > 1 ? (
                        <span className="shrink-0 text-2xs text-text-muted">
                          {irPages[brand]} แผ่น
                        </span>
                      ) : null}
                    </span>
                    <Button type="button" size="sm" variant="secondary"
                      disabled={downloadIrMutation.isPending}
                      onClick={() => downloadIrMutation.mutate(brand)}
                      data-testid={`deal-fulfilment-ir-download-${brand}`}>
                      ดาวน์โหลด PDF
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {/* Delivery requests sit between the IR block and the delivery total (the host passes them as children). */}
        {children}

        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <strong className="text-sm" data-testid="delivery-total-line">
            {`ส่งแล้ว ${totalDelivered.toLocaleString('en-US')} / ${totalOrdered.toLocaleString('en-US')} แผ่น (${deliveryProgress}%)`}{totalNotDelivered > 0 ? ` · ไม่ได้รับของ ${totalNotDelivered.toLocaleString('en-US')} แผ่น` : ''}
          </strong>
          <Button type="button" size="sm" variant="secondary" onClick={() => setItemsOpen(true)} data-testid="delivery-items-open">
            ดูรายการ
          </Button>
        </div>
      </div>

      {messaging ? <LotSheet ticketId={ticketId} ir={messaging.ir} lots={messaging.lots} wantedBy={incomingQuery.data?.wantedBy} canMessage={canMessageImport} showToast={showToast} onClose={() => setMessaging(null)} /> : null}

      {itemsOpen ? (
        <Modal
          title="รายการสินค้าที่ส่ง"
          subtitle={[summary?.code, summary?.customerName].filter(Boolean).join(' · ') || undefined}
          size="lg"
          closeLabel="ปิด"
          onClose={() => setItemsOpen(false)}
          testId="delivery-items-sheet"
          footer={<Button type="button" variant="secondary" onClick={() => setItemsOpen(false)}>ปิด</Button>}
        >
          {/* Drawing a-deal-ship: one row per item, สั่ง / ส่งแล้ว / เหลือ / ที่มา. Every figure is the item's own
              qty / qtyDelivered / qtyFromStock, as the list it replaces showed them; ที่มา says คลัง for the part
              reserved from stock and นำเข้า for the rest (the only two sources, see ProcurementSourceDialog). */}
          <div className="-mx-1 overflow-x-auto px-1">
            <table aria-label="การส่งสินค้าให้ลูกค้า" className="w-full min-w-[30rem] border-collapse text-xs">
              <thead>
                <tr className="border-b border-border text-left text-2xs font-bold text-text-muted">
                  <th scope="col" className="py-2 pr-3 font-bold">รายการ</th>
                  <th scope="col" className="px-2 py-2 text-right font-bold">สั่ง</th>
                  <th scope="col" className="px-2 py-2 text-right font-bold">ส่งแล้ว</th>
                  <th scope="col" className="px-2 py-2 text-right font-bold">เหลือ</th>
                  <th scope="col" className="py-2 pl-3 font-bold">ที่มา</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const ordered = Number(item.qty || 0);
                  const delivered = Number(item.qtyDelivered || 0);
                  const notDelivered = Number(item.qtyNotDelivered || 0);
                  const remaining = Math.max(0, ordered - notDelivered - delivered);
                  const fromStock = Math.min(ordered, Number(item.qtyFromStock || 0));
                  // Not reserved from stock is นำเข้า only once the procurement source is decided; while it is
                  // pending (procurementSource.pending) nothing is known yet (fix round 1).
                  // The source is read when this tab opens: until it lands, claim neither.
                  const restLabel = procurementSourceLoading ? '…' : sourcePending ? 'ยังไม่กำหนด' : 'นำเข้า';
                  const restTone = procurementSourceLoading ? 'neutral' : sourcePending ? 'warning' : 'info';
                  const sourceChips = fromStock >= ordered && ordered > 0
                    ? [{ key: 'stock', label: 'คลัง', tone: 'neutral' }]
                    : fromStock > 0
                      ? [
                        { key: 'stock', label: `คลัง ${fromStock.toLocaleString('en-US')}`, tone: 'neutral' },
                        { key: 'rest', label: `${restLabel} ${(ordered - fromStock).toLocaleString('en-US')}`, tone: restTone },
                      ]
                      : [{ key: 'rest', label: restLabel, tone: restTone }];
                  return (
                    <tr key={item.id} className="border-b border-border-subtle align-middle last:border-b-0">
                      <td className="max-w-[16rem] py-2 pr-3 font-bold text-text [overflow-wrap:anywhere]">
                        {`${item.brand ?? ''} ${item.model || ''}`.trim()}
                        {notDelivered > 0 ? (
                          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-2xs font-bold text-danger-dark" data-testid={`not-delivered-note-${item.id}`}>
                            {`ไม่ได้รับของ ${notDelivered.toLocaleString('en-US')} · ${item.notDeliveredReason ?? ''}`}
                            {canMarkNotDelivered ? (
                              <Button type="button" size="sm" variant="text" disabled={clearNotDeliveredMutation.isPending} data-testid={`not-delivered-clear-${item.id}`}
                                onClick={() => clearNotDeliveredMutation.mutate(item)}>ยกเลิก</Button>
                            ) : null}
                          </span>
                        ) : canMarkNotDelivered && remaining > 0 ? (
                          <span className="mt-0.5 flex">
                            <Button type="button" size="sm" variant="secondary" className="min-h-11" data-testid={`not-delivered-open-${item.id}`}
                              onClick={() => setNotDeliveredFor(item)}>ไม่ได้รับของ</Button>
                          </span>
                        ) : null}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">{ordered.toLocaleString('en-US')}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{delivered.toLocaleString('en-US')}</td>
                      <td className={cn('px-2 py-2 text-right tabular-nums', remaining > 0 && 'font-extrabold text-text')}>{remaining.toLocaleString('en-US')}</td>
                      <td className="py-2 pl-3">
                        <span className="flex flex-wrap items-center gap-1.5">
                          {sourceChips.map((chip) => <StatusBadge key={chip.key} tone={chip.tone}>{chip.label}</StatusBadge>)}
                          {can.reserveStock ? (
                            <label className="flex min-h-[44px] items-center gap-1.5 font-bold text-text-secondary">
                              <input
                                type="checkbox" data-testid={`deal-fulfilment-reserve-stock-${item.id}`}
                                checked={Number(item.qtyFromStock || 0) >= ordered}
                                disabled={reserveStockMutation.isPending}
                                onChange={(e) => setPendingStock({ item, qtyFromStock: e.target.checked ? ordered : 0 })}
                              />
                              จากสต็อก
                            </label>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* The record action lives on the round card above (DeliveryRoundsPanel): one primary. */}
          <p className="m-0 mt-3 text-xs text-text-muted" data-testid="delivery-record-hint">
            บันทึกการส่งที่คำขอส่งของด้านบน (ถ้ายังไม่มีใบกำกับ ต้องระบุหมายเหตุหรือเลขอ้างอิง)
          </p>

          <div className="mt-3 flex flex-col gap-1.5 border-t border-border-subtle pt-2.5">
            <span className="text-2xs font-bold text-text-muted">ประวัติส่งมอบ</span>
            {deliveriesQuery.isLoading ? (
              <p className="text-xs text-text-muted">กำลังโหลดประวัติส่งมอบ…</p>
            ) : deliveryRecords.length === 0 ? (
              <p className="text-xs text-text-muted">ยังไม่มีรายการส่งมอบ</p>
            ) : (
              deliveryRecords.map((record) => (
                <div key={record.deliveryId} className="flex flex-wrap items-baseline gap-2 text-xs">
                  <span className="text-text-muted">{formatThaiDate(record.deliveredAt)}</span>
                  <strong>{DELIVERY_SOURCE_LABELS[record.source] ?? record.source}</strong>
                  {record.noInvoiceNote ? (
                    <span className="rounded-full bg-warning-bg px-2 py-0.5 font-bold text-warning" data-testid="delivery-no-invoice">
                      {`ส่งก่อนออกใบกำกับ · ${record.noInvoiceNote}`}
                    </span>
                  ) : null}
                  <span className="text-text-muted">
                    {(record.items ?? []).map((line) => {
                      const item = items.find((i) => String(i.id) === String(line.itemId));
                      const name = [item?.brand, item?.model, item?.size].filter(Boolean).join(' ') || `รายการ ${line.itemId}`;
                      return `${name}: ${Number(line.qty).toLocaleString('en-US')}`;
                    }).join(', ')}
                    {record.deliveredByName ? ` · ${record.deliveredByName}` : ''}
                    {record.note ? ` · ${record.note}` : ''}
                    {/* Slice 6d: a back-dated record says when it was keyed in (created_at), so the date shown
                        first — the delivery day — is not mistaken for the day it was recorded. */}
                    {record.createdAt && bangkokTodayIso(new Date(record.createdAt)) !== bangkokTodayIso(new Date(record.deliveredAt))
                      ? ` · บันทึก ${formatThaiDate(record.createdAt)}` : ''}
                  </span>
                </div>
              ))
            )}
          </div>
        </Modal>
      ) : null}

      {weightOpen ? (
        <Modal
          title="ตั้งน้ำหนักคอมมิชชั่นต่อรายการ"
          onClose={closeWeight}
          footer={(
            <>
              <Button type="button" variant="secondary" onClick={closeWeight}>ยกเลิก</Button>
              <Button type="button" variant="primary" disabled={setItemWeightMutation.isPending}
                onClick={handleSetItemWeight} data-testid="deal-fulfilment-set-item-weight-submit">
                บันทึก
              </Button>
            </>
          )}
        >
          <div className="flex flex-col gap-3">
            <p className="text-xs text-text-muted">
              น้ำหนัก 2 หรือ 3 เท่ามีผลเฉพาะสัดส่วนของแต่ละรายการที่มาจากสต็อกเท่านั้น ส่วนที่สั่งนำเข้ายังคงนับ 1 เท่าเสมอ
              การตั้งค่านี้จะมีผลกับค่าคอมมิชชั่นครั้งถัดไปที่บันทึกสำหรับงานนี้เท่านั้น ไม่กระทบรายการที่บันทึกไปแล้ว
            </p>
            {items.map((item) => (
              <label key={item.id} className="grid grid-cols-[1fr_110px] items-center gap-2.5 text-sm">
                <span>
                  <span className="sr-only">น้ำหนักคอมมิชชั่น</span>
                  <strong>{item.brand} {item.model || ''}</strong>
                  <small className="block text-text-muted">
                    จากสต็อก {Number(item.qtyFromStock || 0).toLocaleString('en-US')} / สั่ง {Number(item.qty || 0).toLocaleString('en-US')}
                  </small>
                </span>
                <select
                  aria-label={`น้ำหนักคอมมิชชั่น ${item.brand} ${item.model || ''}`}
                  value={weightDraft[item.id] ?? 1}
                  onChange={(e) => setWeightDraft((draft) => ({ ...draft, [item.id]: e.target.value }))}
                >
                  <option value={1}>1 เท่า (ปกติ)</option>
                  <option value={2}>2 เท่า</option>
                  <option value={3}>3 เท่า</option>
                </select>
              </label>
            ))}
          </div>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={pendingStock != null}
        title={pendingStock?.qtyFromStock ? 'ยืนยันสินค้าจากสต็อก' : 'ยกเลิกสินค้าจากสต็อก'}
        message={pendingStock?.qtyFromStock
          ? `${pendingStock.item.brand} ${pendingStock.item.model ?? ''} จำนวน ${Number(pendingStock.qtyFromStock).toLocaleString('en-US')} จะถูกบันทึกว่ามาจากสต็อก เมื่อทุกรายการมาจากสต็อก งานจะข้ามขั้นสั่งนำเข้า (IR) และย้ายไปขั้นนัดส่งสินค้าทันที ตัวเลขนี้ใช้คำนวณค่าคอมมิชชั่นส่วนสินค้าจากสต็อก และผู้จัดการฝ่ายขายจะได้รับแจ้งเพื่อตรวจทาน`
          : `${pendingStock?.item.brand} ${pendingStock?.item.model ?? ''} จะกลับไปอยู่ในรายการนำเข้า`}
        confirmLabel={pendingStock?.qtyFromStock ? 'ยืนยันจากสต็อก' : 'กลับไปสั่งนำเข้า'}
        busy={reserveStockMutation.isPending}
        // Close first: a second click on the open dialog would send twice.
        onConfirm={() => {
          const { item, qtyFromStock } = pendingStock;
          setPendingStock(null);
          reserveStockMutation.mutate({ itemId: item.id, qtyFromStock });
        }}
        onCancel={() => setPendingStock(null)}
      />

      {codeStepOpen ? (
        <IrCodeStep ticketId={ticketId} lines={lineCodes} showToast={showToast} onClose={() => setCodeStepOpen(false)}
          onReady={() => { setCodeStepOpen(false); setConfirmingCreate(true); recheckCoverage(); }} />
      ) : null}

      <ConfirmDialog
        open={confirmingCreate}
        title="สร้างใบขอซื้อ (IR)"
        cancelLabel="กลับ"
        message={createConfirmMessage}
        confirmLabel="ออกใบขอซื้อ"
        busy={createDraftsMutation.isPending}
        confirmDisabled={coverageLoading || allFactoriesCovered || hasUnplacedLines}
        confirmDescribedBy={!coverageLoading && hasUnplacedLines ? IR_UNPLACED_REASON_ID : undefined}
        // Close first: a second click on the open dialog would send twice.
        onConfirm={() => { setConfirmingCreate(false); createDraftsMutation.mutate(buildCreatePayload()); }}
        onCancel={() => setConfirmingCreate(false)}
      />

      {leadTimeNames ? (
        <FactoryLeadTimeModal
          key={leadTimeRetryKey}
          factoryNames={leadTimeNames}
          submitting={createDraftsMutation.isPending}
          onClose={() => setLeadTimeNames(null)}
          onSubmit={(leadTimes) => createDraftsMutation.mutate(buildCreatePayload({
            ...(leadTimeCountries ? { newFactoryCountries: leadTimeCountries } : {}), leadTimes,
          }))}
        />
      ) : null}

      {notDeliveredFor ? (
        <NotDeliveredSheet
          ticketId={ticketId}
          item={notDeliveredFor}
          onClose={() => setNotDeliveredFor(null)}
          onDone={() => { setNotDeliveredFor(null); showToast?.('success', 'บันทึกว่าไม่ได้รับของแล้ว'); invalidateAfterFulfilmentChange(); }}
        />
      ) : null}

      {newFactoryNames ? (
        <NewFactoryCountryModal
          // Keyed on the retry key so a retry with a DIFFERENT (e.g. wider) missing-factory set
          // REMOUNTS instead of reusing `entries` state seeded once (lazy useState) for the OLD
          // `factoryNames`; that state has no entry for a newly-added name, and
          // `entries[name].countryCode` would throw on `undefined`.
          key={missingFactoryRetryKey}
          factoryNames={newFactoryNames}
          countries={countriesQuery.data ?? []}
          countriesError={countriesQuery.isError ? countriesQuery.error : null}
          submitting={createDraftsMutation.isPending}
          onClose={() => setNewFactoryNames(null)}
          onSubmit={(newFactoryCountries) => createDraftsMutation.mutate(buildCreatePayload({ newFactoryCountries }))}
        />
      ) : null}
    </div>
  );
});
