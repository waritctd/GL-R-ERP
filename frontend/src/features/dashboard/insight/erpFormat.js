// Pure helpers for the ERP part of วิเคราะห์ยอดขาย (spec 0020). Every input is the GET /api/sales-analytics/erp response
// (SalesErpRepository.ErpInsightDto); nothing here reads the uploaded file.
import { bangkokTodayIso, thaiMonths } from '../../../utils/format.js';
import { isNum, ml, pctOf, ratio } from './insightFormat.js';

const numeric = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && isNum(Number(v));
/** 3.81 ล้าน: millions with two decimals, for order and per-rep figures that are often under one million. */
export const ml2 = (n) => (numeric(n) ? `${(Number(n) / 1e6).toFixed(2)} ล้าน` : '—');
const list = (v) => (Array.isArray(v) ? v : []);

/** "2026-12" -> "ธ.ค. 69" (or "ธ.ค." without the year). */
export function monthLabel(ym, withYear = true) {
  const [y, m] = String(ym ?? '').split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return '—';
  return withYear ? `${thaiMonths[m - 1]} ${String(y + 543).slice(2)}` : thaiMonths[m - 1];
}
/** The Bangkok "YYYY-MM" of an instant (the server's asOf), so "this month" agrees with the server's. */
export const bangkokMonth = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  return bangkokTodayIso(Number.isNaN(d.getTime()) ? new Date() : d).slice(0, 7);
};
export function previousMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** ordered / quoted as a 0..1 number, null when nothing was quoted. */
export const rateOf = (row) => ratio(row?.ordered, row?.quoted);
export const ratePct = (r) => (r == null ? '—' : `${Math.round(r * 100)}%`);
/** Rate colour: 40% and up good, 30% and up so-so, below that red. */
export const rateTone = (r) => (r == null ? 'muted' : r >= 0.4 ? 'success' : r >= 0.3 ? 'warning' : 'danger');

const moneyOf = (E, status) => list(E?.money).find((m) => m.paymentStatus === status) ?? { n: 0, value: 0 };
/** Confirmed orders whose money is not in yet: no deposit notice issued, or a notice issued and not paid. */
export function toCollect(E) {
  const a = moneyOf(E, 'CUSTOMER_CONFIRMED');
  const b = moneyOf(E, 'DEPOSIT_NOTICE_ISSUED');
  return { noNotice: a, noticeIssued: b, value: (Number(a.value) || 0) + (Number(b.value) || 0) };
}
const sum = (rows, key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
export const pipelineTotal = (E) => ({ n: sum(list(E?.stages), 'n'), value: sum(list(E?.stages), 'value'), weighted: sum(list(E?.stages), 'weighted') });

// The prototype's five forecast rows, by DealStage order (stage_no). The weights themselves come from the server
// (SalesErpRepository.STAGE_WEIGHTS); a band shows the distinct weights of the stages it holds.
const BANDS = [
  { label: 'หาโอกาส · สเปกผ่าน', to: 3 },
  { label: 'เสนอราคาฝั่งออกแบบ', to: 4 },
  { label: 'เสนอราคาเจ้าของงาน', to: 7 },
  { label: 'เสนอราคาผู้ซื้อ', to: 9 },
  { label: 'ได้ออเดอร์ ถึง ส่งของแล้ว', to: Infinity },
];
export function stageBands(stages) {
  return BANDS.map((band, i) => {
    const from = i === 0 ? -Infinity : BANDS[i - 1].to;
    const rows = list(stages).filter((s) => (isNum(s.stageNo) ? s.stageNo : Infinity) > from && (isNum(s.stageNo) ? s.stageNo : Infinity) <= band.to);
    return { label: band.label, n: sum(rows, 'n'), value: sum(rows, 'value'), weighted: sum(rows, 'weighted'),
      weights: [...new Set(rows.map((r) => Number(r.weight)))].sort((a, b) => a - b) };
  }).filter((b) => b.n > 0);
}
/** [0.05, 0.1] -> "5–10%". */
export const weightsText = (w) => (w.length ? `${[Math.round(w[0] * 100), ...(w.length > 1 ? [Math.round(w[w.length - 1] * 100)] : [])].join('–')}%` : '—');

/**
 * ควรดูวันนี้, in a fixed order, each only when it has something to say: the largest unpaid deposit notice, confirmed
 * orders with no notice yet, import requests waiting at the factory, and the rep with the lowest quote-to-order rate
 * among reps with at least 10 quoted deals (only when two or more reps qualify, so "lowest in the team" means something).
 */
export function buildErpAlerts(E) {
  const out = [];
  const notices = list(E?.unpaidNotices);
  if (notices.length) {
    const top = notices.reduce((a, b) => ((Number(b.totalPayable) || 0) > (Number(a.totalPayable) || 0) ? b : a));
    const who = `${top.customerName || 'ไม่ระบุลูกค้า'}${top.repName ? ` (${top.repName})` : ''}`;
    out.push({ id: 'notice', tab: 'ops', link: 'ดูเงินรอเก็บ',
      head: `ใบแจ้งมัดจำ ${ml2(top.totalPayable)}${isNum(top.days) ? ` ค้าง ${top.days} วัน` : ''}`,
      text: `${who} คิดเป็น ${pctOf(top.totalPayable, E.unpaidNoticeTotal)} ของมัดจำที่ค้างทั้งหมด` });
  }
  const noNotice = moneyOf(E, 'CUSTOMER_CONFIRMED');
  if (noNotice.n > 0) {
    out.push({ id: 'no-notice', tab: 'ops', link: 'ดูเงินรอเก็บ', head: `${noNotice.n} ออเดอร์ยังไม่ออกใบแจ้งมัดจำ`,
      text: `มูลค่า ${ml(noNotice.value)} ลูกค้ายืนยันแล้วแต่ยังไม่เรียกเก็บ` });
  }
  const ordered = list(E?.imports).find((s) => s.step === 'ORDERED');
  if (ordered?.n > 0) {
    out.push({ id: 'imports', tab: 'ops', link: 'ดูการนำเข้า',
      head: `${ordered.n} ใบขอนำเข้ารอโรงงาน${isNum(ordered.avgDays) ? ` เฉลี่ย ${Math.round(ordered.avgDays)} วัน` : ''}`,
      text: list(E?.waitingBrands).slice(0, 3)
        .map((w, i) => `${w.brand || 'ไม่ระบุแบรนด์'} ${i === 0 ? 'เก่าสุด ' : ''}${w.oldestDays ?? '—'} วัน`).join(' · ') });
  }
  const eligible = list(E?.reps).filter((r) => Number(r.quoted) >= 10);
  if (eligible.length >= 2) {
    const low = eligible.slice().sort((a, b) => rateOf(a) - rateOf(b) || b.quoted - a.quoted)[0];
    out.push({ id: 'rep', tab: 'team', link: 'ดูทีมขาย', head: `${low.repName} ปิดการขายได้ ${ratePct(rateOf(low))}`,
      text: `ต่ำสุดในทีม จาก ${low.quoted} งานที่เสนอราคา · งานในมือ ${ml(low.pipeline?.value)}` });
  }
  return out;
}

export const PAYMENT_STEP_LABEL = {
  CUSTOMER_CONFIRMED: 'ยืนยันสั่งซื้อ ยังไม่ออกใบแจ้งมัดจำ',
  DEPOSIT_NOTICE_ISSUED: 'ออกใบแจ้งแล้ว รอชำระมัดจำ',
  DEPOSIT_PAID: 'ชำระมัดจำแล้ว',
  AWAITING_FINAL_PAYMENT: 'รอชำระงวดสุดท้าย',
  FULLY_PAID: 'ชำระครบแล้ว',
};
