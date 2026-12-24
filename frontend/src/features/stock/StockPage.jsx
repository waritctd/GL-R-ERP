/* สต็อก, the first thin page (spec 0031, board SK28): what each รุ่น has, where it stands and every change of it. Read only. */
import { Fragment, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { DeskHead, DeskPanel, DeskTag, deskFoot, deskPage, deskTable } from '../../components/common/desk.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PhoneCard } from '../../components/common/phone.jsx';
import { SearchField } from '../../components/common/SearchField.jsx';
import { SkeletonText } from '../../components/common/Skeleton.jsx';
import { StatePanel } from '../../components/common/StatePanel.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';
import { useIsDesktop, useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import { bangkokTodayIso, formatBangkokTime, formatThaiDate } from '../../utils/format.js';

const HISTORY_SIZE = 10;
const TYPES = {
  OPENING: 'ยอดตั้งต้น', RECEIPT: 'รับเข้า', RECEIPT_CORRECTION: 'แก้ยอดรับเข้า', DELIVERY: 'ส่งมอบ', LOAN_OUT: 'ยืม',
  LOAN_RETURN: 'คืนจากยืม', RETURN: 'รับคืน', TRANSFER: 'โอนย้าย', BREAKAGE: 'แตก', SAMPLE_CUT: 'ตัดตัวอย่าง', SHOWROOM: 'โชว์รูม',
  CONSIGN_SALE: 'ขายจากร้านค้าฝาก', COUNT: 'นับสต็อก', REVERSAL: 'ยกเลิกรายการ',
};

const plain = (value, digits = 0) => Math.abs(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits || 2 });
const qty = (value, digits) => (value < 0 ? `– ${plain(value, digits)}` : plain(value, digits));
const change = (value) => (value > 0 ? `+${plain(value)}` : qty(value));
const orDash = (value, digits) => (value == null ? '–' : qty(value, digits));
const joined = (...parts) => parts.filter(Boolean).join(' · ');
const about = (m) => joined(m.brand, m.collection, m.sizeLabel, m.grade, m.surface);
const lastDay = (m) => (m.lastChangedAt ? formatThaiDate(bangkokTodayIso(new Date(m.lastChangedAt))) : '–');
const why = (row) => joined(row.type === 'OPENING' ? 'จากไฟล์ Excel' : row.reason, row.who);
/** The hour is when it was keyed, so it is shown only when that was the day it happened. */
const hour = (row) => (bangkokTodayIso(new Date(row.recordedAt)) === row.occurredOn ? `${formatBangkokTime(row.recordedAt)} น.` : '');
const nextPage = (last) => ((last.page + 1) * last.size < last.total ? last.page + 1 : undefined);
/** A row written between two page reads shifts the pages, so the same row can arrive twice. */
const rowsOf = (query) => [...new Map((query.data?.pages ?? []).flatMap((page) => page.items).map((row) => [row.id, row])).values()];

function LoadFailed({ query, title }) {
  return <StatePanel state="error" title={title} description="ตรวจสอบการเชื่อมต่อ แล้วลองอีกครั้ง" action={<Button variant="secondary" onClick={() => query.refetch()}>ลองอีกครั้ง</Button>} />;
}

function More({ query, children }) {
  if (!query.hasNextPage) return null;
  return (
    <Button variant="secondary" className="nav-drawer:min-h-11" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
      {query.isFetchingNextPage ? 'กำลังโหลด' : query.isFetchNextPageError ? 'โหลดไม่สำเร็จ ลองอีกครั้ง' : children}
    </Button>
  );
}

function Fact({ label, children }) {
  return <div className="flex justify-between gap-3 text-sm nav-drawer:text-md"><span className="text-text-muted">{label}</span><b className="flex-none tabular-nums">{children}</b></div>;
}

function Places({ id, wide }) {
  const query = useQuery({ queryKey: queryKeys.stockModel(id), queryFn: () => api.stock.model(id).then((r) => r.model), refetchOnMount: 'always' });
  if (query.isError && !query.data) return <LoadFailed query={query} title="โหลดที่เก็บไม่สำเร็จ" />;
  if (!query.data) return <SkeletonText lines={3} />;
  const { model, places, pcsPerSqm, pcsPerBox } = query.data;
  const rates = joined(pcsPerSqm != null && `${plain(pcsPerSqm)} แผ่น/ตร.ม.`, pcsPerBox != null && `${plain(pcsPerBox)} แผ่น/กล่อง`);
  return (
    <div className="grid content-start gap-2">
      {places.length === 0 ? <p className="m-0 text-sm text-text-muted">ไม่มีของในที่เก็บใด</p> : null}
      {places.map((place) => <Fact key={place.name} label={place.name}><span className={cn(place.qty < 0 && 'text-danger-dark')}>{qty(place.qty)}</span></Fact>)}
      {wide ? <div className="border-0 border-t border-solid border-border-subtle pt-2"><Fact label="Stock ปัจจุบัน">{qty(model.onHand)}</Fact></div> : null}
      {places.filter((place) => place.qty < 0).map((place) => (
        <p key={place.name} className="m-0 text-sm text-danger-dark">{place.name} จ่ายออกมากกว่ายอดที่ระบบมี ต้องตรวจของจริง</p>
      ))}
      {rates ? <p className="m-0 flex flex-wrap justify-between gap-x-3 text-sm text-text-muted">{wide ? <span>แปลงหน่วย</span> : null}<span>{rates}</span></p> : null}
    </div>
  );
}

function History({ id, wide }) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.stockMovements(id),
    queryFn: ({ pageParam }) => api.stock.movements(id, { page: pageParam, size: HISTORY_SIZE }),
    initialPageParam: 0,
    getNextPageParam: nextPage,
    refetchOnMount: 'always',
  });
  if (query.isError && !query.data) return <LoadFailed query={query} title="โหลดประวัติไม่สำเร็จ" />;
  if (!query.data) return <SkeletonText lines={4} />;
  const rows = rowsOf(query);
  if (rows.length === 0) return <p className="m-0 text-sm text-text-muted">ยังไม่มีรายการ</p>;
  const { th, td, num, small } = deskTable;
  const left = query.data.pages.at(-1).total - rows.length;
  return (
    <div className="grid content-start justify-items-start gap-3">
      {wide ? (
        <table className={deskTable.table}>
          <thead>
            <tr>
              <th className={th}>วันที่</th><th className={th}>รายการ</th><th className={th}>ที่เก็บ</th>
              <th className={cn(th, num)}>เปลี่ยน</th><th className={cn(th, num)}>คงเหลือ</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={cn(td, 'whitespace-nowrap')}>{formatThaiDate(row.occurredOn)}<small className={small}>{hour(row)}</small></td>
                <td className={cn(td, '[overflow-wrap:anywhere]')}><b>{TYPES[row.type] ?? row.type}</b><small className={small}>{why(row)}</small></td>
                <td className={td}>{row.place}</td>
                <td className={cn(td, num)}><b>{change(row.change)}</b></td>
                <td className={cn(td, num, row.after < 0 && 'text-danger-dark')}>{qty(row.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="m-0 grid w-full list-none p-0">
          {rows.map((row) => (
            <li key={row.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 border-0 border-t border-solid border-border-subtle py-2.5 first:border-t-0 first:pt-0">
              <span><b>{TYPES[row.type] ?? row.type}</b> · {row.place}</span>
              <b className="text-right tabular-nums">{change(row.change)}</b>
              <small className="text-sm text-text-muted [overflow-wrap:anywhere]">{joined([formatThaiDate(row.occurredOn), hour(row)].filter(Boolean).join(' '), why(row))}</small>
              <small className={cn('whitespace-nowrap text-right text-sm tabular-nums', row.after < 0 ? 'text-danger-dark' : 'text-text-muted')}>เหลือ {qty(row.after)}</small>
            </li>
          ))}
        </ul>
      )}
      <More query={query}>แสดงเพิ่ม (อีก {left.toLocaleString('en-US')} รายการ)</More>
    </div>
  );
}

function Identity({ m }) {
  return (
    <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
      {m.code ? <span className="font-mono text-sm font-bold text-link">{m.code}</span> : null}
      {m.name || m.negative ? <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">{m.name ? <b>{m.name}</b> : null}{m.negative ? <DeskTag tone="bad">ยอดติดลบ</DeskTag> : null}</span> : null}
      <small className="text-xs text-text-muted nav-drawer:text-sm">{about(m)}</small>
    </span>
  );
}

const TOGGLE = 'cursor-pointer border-0 bg-transparent font-[inherit] text-text focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary';
const toggleLabel = (m, open) => `${open ? 'ปิด' : 'เปิด'}รายละเอียด ${m.code || m.name}`;

function StockTable({ rows, openId, onToggle }) {
  const { th, td, num } = deskTable;
  return (
    <table className={deskTable.table}>
      <thead>
        <tr>
          <th className={cn(th, 'w-11')}><span className="sr-only">เปิด</span></th><th className={th}>รุ่น</th>
          <th className={cn(th, num)}>Stock ปัจจุบัน (แผ่น)</th><th className={cn(th, num)}>ตร.ม.</th><th className={cn(th, num)}>กล่อง</th>
          <th className={cn(th, num)}>เปลี่ยนล่าสุด</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => {
          const open = m.id === openId;
          const cell = cn(td, open && 'border-b-0 bg-info-row-active');
          return (
            <Fragment key={m.id}>
              {/* The button is the control; a click anywhere on the row does the same, unless it ends a text selection. */}
              <tr className="cursor-pointer" onClick={() => { if (!window.getSelection()?.toString()) onToggle(m.id); }}>
                <td className={cn(cell, 'pr-0')}>
                  <button type="button" className={cn(TOGGLE, 'grid size-8 place-items-center rounded-md p-0')} aria-expanded={open} aria-label={toggleLabel(m, open)}
                    onClick={(event) => { event.stopPropagation(); onToggle(m.id); }}>
                    <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} aria-hidden="true" />
                  </button>
                </td>
                <td className={cell}><Identity m={m} /></td>
                <td className={cn(cell, num, 'text-lg font-bold', m.onHand === 0 && 'text-text-faint', m.onHand < 0 && 'text-danger-dark')}>{qty(m.onHand)}</td>
                <td className={cn(cell, num)}>{orDash(m.onHandSqm, 1)}</td>
                <td className={cn(cell, num)}>{orDash(m.onHandBoxes)}</td>
                <td className={cn(cell, num)}>{lastDay(m)}</td>
              </tr>
              {open ? (
                <tr>
                  <td colSpan={6} className={cn(td, 'bg-info-row-active pb-3.5 pt-0')}>
                    <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2.2fr)] rounded-md border border-solid border-info-border bg-surface">
                      <section className="grid content-start gap-3 p-4"><h2 className="m-0 text-sm font-bold text-text-muted">อยู่ที่ไหน</h2><Places id={m.id} wide /></section>
                      <section className="grid content-start gap-3 border-0 border-l border-solid border-info-border p-4">
                        <h2 className="m-0 flex justify-between text-sm font-bold text-text-muted">ประวัติ <span className="font-normal">ล่าสุดอยู่บน</span></h2>
                        <History id={m.id} wide />
                      </section>
                    </div>
                  </td>
                </tr>
              ) : null}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function StockCard({ m, open, onToggle }) {
  const converted = joined(m.onHandSqm != null && `${qty(m.onHandSqm, 1)} ตร.ม.`, m.onHandBoxes != null && `${qty(m.onHandBoxes)} กล่อง`);
  return (
    <PhoneCard>
      <button type="button" className={cn(TOGGLE, 'grid w-full gap-2.5 px-4 py-3.5 text-left text-md')} aria-expanded={open} aria-label={`${toggleLabel(m, open)} ${qty(m.onHand)} แผ่น`} onClick={() => onToggle(m.id)}>
        <span className="flex items-start justify-between gap-3"><Identity m={m} /><Icon name={open ? 'chevronUp' : 'chevronDown'} size={20} className="flex-none" aria-hidden="true" /></span>
        <span className="grid">
          <small className="text-sm text-text-muted">Stock ปัจจุบัน</small>
          <span><b className={cn('text-3xl tabular-nums', m.onHand < 0 && 'text-danger-dark')}>{qty(m.onHand)}</b> <span className="text-text-muted">แผ่น</span></span>
          {converted ? <small className="text-sm text-text-muted">{converted}</small> : null}
        </span>
      </button>
      {open ? (
        <div className="grid gap-4 border-0 border-t border-solid border-border-subtle bg-surface-muted px-4 py-3.5">
          <section className="grid gap-2"><h2 className="m-0 text-sm font-bold text-text-muted">อยู่ที่ไหน</h2><Places id={m.id} /></section>
          <section className="grid gap-2"><h2 className="m-0 text-sm font-bold text-text-muted">ประวัติ · ล่าสุดอยู่บน</h2><History id={m.id} /></section>
        </div>
      ) : null}
    </PhoneCard>
  );
}

/** /stock. Who may read: StockAccess#requireRead. */
export function StockPage() {
  const phone = useIsMobile();
  const wide = useIsDesktop();
  const [text, setText] = useState('');
  const [openId, setOpenId] = useState(null);
  const typed = text.trim();
  // Clearing the box shows everything again at once; typing waits for a pause.
  const paused = useDebouncedValue(typed, 300);
  const q = typed ? paused : '';
  const query = useInfiniteQuery({
    queryKey: queryKeys.stockModels(q),
    queryFn: ({ pageParam }) => api.stock.models({ ...(q ? { q } : {}), page: pageParam }),
    initialPageParam: 0,
    getNextPageParam: nextPage,
    refetchOnMount: 'always',
    placeholderData: keepPreviousData,
  });
  const rows = rowsOf(query);
  const total = query.data?.pages.at(-1).total ?? 0;
  const models = `${total.toLocaleString('en-US')} รุ่น`;
  const uncounted = rows.some((m) => !m.counted);
  const toggle = (id) => setOpenId((now) => (now === id ? null : id));

  const search = <SearchField value={text} onChange={setText} onClear={() => setText('')} ariaLabel="ค้นหาสต็อก" placeholder="ค้นหารหัส ชื่อ หรือยี่ห้อ" className="max-w-[320px] nav-drawer:max-w-none" />;
  let body;
  if (query.isError && !query.data) body = <LoadFailed query={query} title="โหลดสต็อกไม่สำเร็จ" />;
  else if (!query.data) body = <div className="grid gap-5 p-5" aria-busy="true">{[0, 1, 2].map((i) => <SkeletonText key={i} lines={2} />)}</div>;
  else if (rows.length === 0) body = <StatePanel state={q ? 'filtered' : 'empty'} title={q ? `ไม่พบรุ่นที่ตรงกับ “${q}”` : 'ยังไม่มีสต็อกในระบบ'} />;
  else {
    body = (
      <>
        {wide ? <StockTable rows={rows} openId={openId} onToggle={toggle} /> : rows.map((m) => <StockCard key={m.id} m={m} open={m.id === openId} onToggle={toggle} />)}
        <div className={cn(deskFoot, 'justify-between nav-drawer:rounded-md nav-drawer:border')}>
          <span role="status" className="text-sm text-text-muted">แสดง {rows.length.toLocaleString('en-US')} จาก {models}</span>
          <More query={query}>แสดงเพิ่ม</More>
        </div>
      </>
    );
  }
  const note = query.data ? (
    <span className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
      <span>{models}</span>
      {uncounted ? <><span aria-hidden="true">·</span><DeskTag tone="warn">ยังไม่นับ</DeskTag><span>ยอดมาจาก Excel และรายการใน ERP ยังไม่ได้นับของจริง</span></> : null}
    </span>
  ) : null;

  if (phone) return <><PhoneHeader title="สต็อก" back={{ label: 'กลับ' }} /><div className="grid min-w-0 gap-3">{search}{note}{body}</div></>;
  return (
    <div className={deskPage}>
      <DeskHead title="สต็อก" sub={note} />
      {wide ? <DeskPanel><div className="px-5 py-3.5">{search}</div>{body}</DeskPanel> : <div className="grid min-w-0 gap-3">{search}{body}</div>}
    </div>
  );
}
