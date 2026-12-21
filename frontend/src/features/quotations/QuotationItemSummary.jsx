import { Icon } from '../../components/common/Icon.jsx';
import { formatQuotationMoney, hasTypedPrice, isEnglishPerSqm, usesDirectNetPriceSqm, usesListPriceSqm } from './quotationMeta.js';

// The price as the row holds it, in its own unit. Display only: nothing is computed here.
function priceText(item, priceMode, documentLanguage, currency) {
  const money = (value) => formatQuotationMoney(value, currency);
  if (isEnglishPerSqm(priceMode, documentLanguage)) {
    return hasTypedPrice(item.specialPriceSqm) ? `ราคา ${money(item.specialPriceSqm)}/ตร.ม.` : null;
  }
  if (priceMode === 'SPECIAL_SQM') {
    return hasTypedPrice(item.specialPriceSqm) ? `ราคาพิเศษ ${money(item.specialPriceSqm)}/ตร.ม.` : null;
  }
  if (priceMode === 'DIRECT_NET') {
    if (usesDirectNetPriceSqm(item, documentLanguage)) return `ราคาสุทธิ ${money(item.directNetPriceSqm)}/ตร.ม.`;
    return hasTypedPrice(item.directNetPrice) ? `ราคาสุทธิ ${money(item.directNetPrice)}/แผ่น` : null;
  }
  const list = usesListPriceSqm(item, documentLanguage)
    ? `ราคาตั้ง ${money(item.listPriceSqm)}/ตร.ม.`
    : hasTypedPrice(item.unitPrice) ? `ราคาตั้ง ${money(item.unitPrice)}/แผ่น` : null;
  return list && Number(item.discountPct) > 0 ? `${list} · ส่วนลด ${Number(item.discountPct)}%` : list;
}

/** Phone (M22): one tile line as a tappable summary; the fields live in the add/edit sheet. */
export function QuotationItemSummary({ item, index, priceMode, documentLanguage, currency, incomplete, onOpen }) {
  const quantity = item.piecesFinal != null ? `${item.piecesFinal} แผ่น`
    : item.quantityMode === 'PIECES'
      ? (item.piecesInput ? `${item.piecesInput} แผ่น` : null)
      : (item.areaSqm ? `${item.areaSqm} ตร.ม.` : null);
  const spec = [item.texture ? `ผิว${item.texture}` : null, item.thicknessMm ? `หนา ${item.thicknessMm} มม.` : null, quantity]
    .filter(Boolean).join(' · ');
  const name = [item.brand, item.model, item.sizeText ? `${item.sizeText} ซม.` : null].filter(Boolean).join(' ');
  return (
    <li className="list-none">
      <button
        type="button"
        data-open-item={index}
        onClick={onOpen}
        className="flex min-h-14 w-full cursor-pointer items-start gap-3 rounded-md border border-solid border-border bg-surface px-3.5 py-3 text-left font-[inherit] text-text"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="text-lg break-words">{name || `รายการที่ ${index + 1}`}</b>
          {spec ? <small className="text-sm text-text-muted">{spec}</small> : null}
          <small className="text-sm text-text-muted">{priceText(item, priceMode, documentLanguage, currency) ?? 'ยังไม่ได้กรอกราคา'}</small>
          {item.priceChangedFromCeo ? <small className="text-sm font-bold text-warning">เปลี่ยนจากราคา CEO</small> : null}
          {incomplete ? <small className="text-sm font-bold text-danger">ข้อมูลยังไม่ครบ · แตะเพื่อกรอก</small> : null}
        </span>
        <span className="flex flex-none items-center gap-1">
          <b className="tabular-nums">{item.calcPending ? '...' : formatQuotationMoney(item.lineAmount, currency)}</b>
          <Icon name="chevronRight" size={16} className="text-text-muted" />
        </span>
      </button>
    </li>
  );
}
