import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { DeskPanel, DeskTag, deskFoot, deskTable } from '../../components/common/desk.jsx';
import { cn } from '../../utils/cn.js';
import {
  LINE_TYPE_PLAIN, UNLABELLED_LOCATION_TEXT, formatQuotationMoney, isMixedPriceMode,
  isTilePriceChangedFromCeoLocally, lineTypeOf, perSqmIncVatFromPerPiece, rowPriceMode,
  usesDirectNetPriceSqm, usesListPriceSqm,
} from './quotationMeta.js';

const PRICE_HEADS = { NET: 'ราคาตั้ง/ตร.ม.', SPECIAL_SQM: 'ราคาพิเศษ/ตร.ม.', DIRECT_NET: 'ราคาสุทธิ/ตร.ม.' };
const linkButton = 'cursor-pointer border-0 bg-transparent p-0 text-left font-bold text-link';

const blank = (value) => value == null || value === '';

/** What one closed row says. Display only: every figure is the row's own or the server's preview of it. */
function summarize(item, docPriceMode, language) {
  const plain = lineTypeOf(item) === LINE_TYPE_PLAIN;
  if (plain) {
    return {
      name: item.description,
      detail: 'สินค้า/บริการอื่น',
      quantity: blank(item.quantity) ? '-' : `${Number(item.quantity).toLocaleString('en-US')} ${item.unit ?? ''}`,
      price: item.unitPrice,
      discount: item.discountPct,
    };
  }
  const mode = rowPriceMode(docPriceMode, item);
  const thai = language !== 'EN';
  let price;
  if (mode === 'SPECIAL_SQM') price = item.specialPriceSqm;
  else if (!thai) price = mode === 'DIRECT_NET' ? item.directNetPrice : item.unitPrice;
  else if (mode === 'DIRECT_NET') {
    price = usesDirectNetPriceSqm(item, language)
      ? item.directNetPriceSqm : perSqmIncVatFromPerPiece(item.directNetPrice, item.sqmPerPiece);
  } else {
    price = usesListPriceSqm(item, language)
      ? item.listPriceSqm : perSqmIncVatFromPerPiece(item.unitPrice, item.sqmPerPiece);
  }
  return {
    name: [item.brand, item.model, item.color, item.sizeText && `${item.sizeText} ซม.`].filter(Boolean).join(' '),
    detail: [item.texture, item.thicknessMm && `หนา ${item.thicknessMm} มม.`].filter(Boolean).join(' · '),
    quantity: blank(item.piecesFinal) ? '-' : Number(item.piecesFinal).toLocaleString('en-US'),
    price,
    discount: mode === 'NET' ? item.discountPct : null,
  };
}

/**
 * รายการสินค้า on desktop (>=1041px): a compact table whose rows open the same full row editor the
 * phone shows (`renderRow`). A row with anything missing or invalid is opened and cannot be closed;
 * it stays open once fixed, so it never shuts under the rep's cursor.
 */
export function QuotationDeskItems({
  groups, items, errorsByRow, priceMode, documentLanguage, currency, renderRow, locked, recentPicks,
  duplicateGroupIds, emptyGroupIds, onRenameGroup, onRemoveGroup, onAddItem, onAddPlain, onAddGroup,
  adjustments, onAddAdjustment,
}) {
  const [openIds, setOpenIds] = useState(() => new Set());
  const [renaming, setRenaming] = useState(false);
  const invalid = (item) => Object.keys(errorsByRow[items.indexOf(item)] ?? {}).length > 0;

  useEffect(() => {
    setOpenIds((prev) => {
      const added = items.filter((item, i) => !prev.has(item.clientId) && Object.keys(errorsByRow[i] ?? {}).length > 0);
      return added.length ? new Set([...prev, ...added.map((item) => item.clientId)]) : prev;
    });
  }, [items, errorsByRow]);

  const toggle = (clientId) => setOpenIds((prev) => {
    const next = new Set(prev);
    if (!next.delete(clientId)) next.add(clientId);
    return next;
  });

  const mixed = isMixedPriceMode(priceMode);
  const priceHead = documentLanguage === 'EN' ? 'ราคา/หน่วย' : (mixed ? 'ราคา/ตร.ม.' : PRICE_HEADS[priceMode] ?? 'ราคา');
  const single = groups.length === 1;
  const recentNames = recentPicks
    .map((cat) => cat.collection ?? cat.productName ?? cat.productCode)
    .filter(Boolean).slice(0, 2).join(', ');

  const groupNameInput = (group, index) => (
    <input
      id={`group-label-${index}`}
      aria-label={`ตำแหน่งติดตั้งที่ ${index + 1} (ไม่บังคับ)`}
      className="min-h-[34px] w-full max-w-[320px]"
      value={group.label}
      placeholder={UNLABELLED_LOCATION_TEXT}
      onChange={(e) => onRenameGroup(group.groupId, e.target.value)}
    />
  );

  return (
    <DeskPanel aria-label="รายการสินค้า" className="[&_:is(input:not([type=checkbox],[type=radio]),select,textarea)]:text-md">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 pb-3 pt-4">
        <h2 className="m-0 text-lg font-bold">รายการสินค้า</h2>
        <span className="flex flex-wrap items-center gap-1 text-xs text-text-muted">
          {items.length} รายการ
          {single ? (
            <>
              {' · ตำแหน่งติดตั้ง: '}
              {renaming ? groupNameInput(groups[0], 0) : (groups[0].label || 'ไม่ระบุ')}
              <button type="button" className={cn(linkButton, 'text-xs')} onClick={() => setRenaming((v) => !v)}>
                {renaming ? 'เสร็จ' : 'เปลี่ยนชื่อ'}
              </button>
            </>
          ) : null}
          {locked ? <span className="font-bold"> · เพิ่มรายการอื่นได้ที่คำขอราคา</span> : null}
        </span>
      </div>

      {groups.map((group, groupIndex) => {
        const groupItems = items.filter((it) => it.groupId === group.groupId);
        return (
          <section key={group.groupId}>
            {!single ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-0 border-t border-solid border-border-subtle px-5 py-2.5">
                <span className="text-sm font-bold text-text-secondary">ตำแหน่งติดตั้งที่ {groupIndex + 1}</span>
                <div className="min-w-0 flex-1">{groupNameInput(group, groupIndex)}</div>
                <span className="text-xs text-text-muted">{groupItems.length} รายการ</span>
                {groupItems.length === 0 ? (
                  <Button variant="icon" size="sm" onClick={() => onRemoveGroup(group.groupId)} title="ลบตำแหน่งนี้" aria-label={`ลบตำแหน่งติดตั้งที่ ${groupIndex + 1}`}>
                    <Icon name="close" size={16} />
                  </Button>
                ) : null}
              </div>
            ) : null}
            {duplicateGroupIds.has(group.groupId) ? (
              <p role="alert" className="m-0 px-5 pb-2 text-xs font-bold text-danger">ชื่อตำแหน่งซ้ำกับตำแหน่งก่อนหน้า — เอกสารจะรวมสองตำแหน่งนี้เป็นตำแหน่งเดียว</p>
            ) : null}
            {emptyGroupIds.has(group.groupId) ? (
              <p className="m-0 px-5 pb-2 text-xs text-warning">ยังไม่มีรายการในตำแหน่งนี้ — ตำแหน่งที่ไม่มีรายการจะไม่ถูกบันทึกและไม่ปรากฏในเอกสาร</p>
            ) : null}
            <table className={cn(deskTable.table, 'table-fixed')}>
              <thead>
                <tr>
                  <th className={deskTable.th}>รายการ</th>
                  <th className={cn(deskTable.th, deskTable.num, 'w-[116px]')}>จำนวน (แผ่น)</th>
                  <th className={cn(deskTable.th, deskTable.num, 'w-[116px]')}>{priceHead}</th>
                  <th className={cn(deskTable.th, deskTable.num, 'w-[76px]')}>ส่วนลด</th>
                  <th className={cn(deskTable.th, deskTable.num, 'w-[132px]')}>จำนวนเงิน</th>
                </tr>
              </thead>
              <tbody>
                {groupItems.map((item) => {
                  const row = summarize(item, priceMode, documentLanguage);
                  const bad = invalid(item);
                  const open = bad || openIds.has(item.clientId);
                  const ceoChanged = item.ceoNetUnitPrice != null
                    && (item.priceChangedFromCeo || isTilePriceChangedFromCeoLocally(item, rowPriceMode(priceMode, item)));
                  return [
                    <tr key={item.clientId} className="cursor-pointer" onClick={() => toggle(item.clientId)}>
                      <td className={deskTable.td}>
                        <button type="button" aria-expanded={open} className={cn(linkButton, 'text-sm [overflow-wrap:anywhere]')}>
                          {row.name || `รายการที่ ${items.indexOf(item) + 1}`}
                        </button>
                        {row.detail ? <span className={deskTable.small}>{row.detail}</span> : null}
                        {bad ? <DeskTag tone="bad">ข้อมูลไม่ครบ</DeskTag> : null}
                        {ceoChanged ? <DeskTag tone="warn">เปลี่ยนจากราคา CEO</DeskTag> : null}
                      </td>
                      <td className={cn(deskTable.td, deskTable.num)}>{row.quantity}</td>
                      <td className={cn(deskTable.td, deskTable.num)}>{blank(row.price) ? '-' : formatQuotationMoney(row.price, currency)}</td>
                      <td className={cn(deskTable.td, deskTable.num)}>{blank(row.discount) ? '-' : `${row.discount}%`}</td>
                      <td className={cn(deskTable.td, deskTable.num)}>{formatQuotationMoney(item.lineAmount, currency)}</td>
                    </tr>,
                    open ? (
                      <tr key={`${item.clientId}-edit`}>
                        <td colSpan={5} className={deskTable.td}>
                          <ul className="m-0 list-none pl-0">{renderRow(item)}</ul>
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
                {!locked ? (
                  <tr>
                    <td colSpan={5} className={deskTable.td}>
                      <div className="flex flex-wrap items-center gap-x-5">
                        <button type="button" className={cn(linkButton, 'inline-flex items-center gap-1.5 text-sm')} onClick={() => onAddItem(group.groupId)}>
                          <Icon name="plus" size={16} />
                          เพิ่มรายการในตำแหน่งนี้
                        </button>
                        {!single ? (
                          <button type="button" className={cn(linkButton, 'text-sm')} aria-label="เพิ่มสินค้าหรือบริการอื่นในตำแหน่งนี้" onClick={() => onAddPlain(group.groupId)}>
                            สินค้า/บริการอื่น
                          </button>
                        ) : null}
                      </div>
                      <span className={deskTable.small}>ค้นหาจากแคตตาล็อก{recentNames ? ` ใช้ล่าสุด: ${recentNames}` : ''}</span>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </section>
        );
      })}

      {adjustments ? <div className="border-0 border-t border-solid border-border-subtle px-5 py-3.5">{adjustments}</div> : null}

      {!locked ? (
        <div className={cn(deskFoot, 'justify-start')}>
          {single ? (
            <Button variant="secondary" aria-label="เพิ่มสินค้าหรือบริการอื่นในตำแหน่งนี้" onClick={() => onAddPlain(groups[0].groupId)}>สินค้า/บริการอื่น</Button>
          ) : null}
          <Button
            variant="secondary"
            onClick={() => {
              // addGroup refuses an unnamed ตำแหน่ง and focuses its box, so a lone one must show it first.
              if (single && !(groups[0]?.label ?? '').trim()) flushSync(() => setRenaming(true));
              onAddGroup();
            }}
          >
            เพิ่มตำแหน่ง
          </Button>
          <span className="min-w-0 flex-1 text-right text-sm text-text-muted">
            {items.length === 0
              ? 'เพิ่มรายการสินค้าก่อน จึงจะใส่ส่วนลดพิเศษได้'
              : `ส่วนลดพิเศษ คิดจากยอดรวมรายการข้างบนทั้งหมด และพิมพ์เป็นรายการสุดท้าย`}
          </span>
          <Button variant="secondary" disabled={items.length === 0} onClick={onAddAdjustment}>เพิ่มส่วนลดพิเศษ</Button>
        </div>
      ) : null}
    </DeskPanel>
  );
}
