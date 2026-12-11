// The five tabs of วิเคราะห์ยอดขาย (spec 0018; spec 0020 added เก็บเงินและนำเข้า and the live ERP figures). Two sources,
// each panel chipped with its own: ERP (computed when the page loads) and ไฟล์ค่าคอม (the monthly commission file).
// Every tab renders its ERP panels with no file at all; only the file's own parts fall back to the empty note.
import { useState } from 'react';
import { ErrorBoundary } from '../../../components/common/ErrorBoundary.jsx';
import { Skeleton } from '../../../components/common/Skeleton.jsx';
import { MonthDetail, MonthPicker, MonthSummary, NowDetail, CustomerList } from './insightMonth.jsx';
import { Comm, Cust, Sales } from './insightSections.jsx';
import { PortalPipeline, PortalTeamActivity } from './PortalMetrics.jsx';
import { availableSections } from './insightFormat.js';
import {
  ErpAlerts, ErpBrands, ErpDesigners, ErpFunnel, ErpHeadline, ErpImports, ErpLost, ErpMoney, ErpNotices, ErpOrdersChart,
  ErpOwed, ErpRepCards, ErpStageForecast, ErpTopDeals, ErpWaiting, SourceChip,
} from './erpPanels.jsx';

const Fallback = () => <p role="alert" className="m-0 text-sm text-danger">แสดงหัวข้อนี้ไม่ได้</p>;
/** One boundary per block: a malformed optional section blanks only itself. */
const Guard = ({ children }) => <ErrorBoundary fallback={Fallback}>{children}</ErrorBoundary>;
const TWO = 'grid grid-cols-2 items-start gap-[18px] nav-drawer:grid-cols-1';

/** An ERP block: the panel once the figures are in, a placeholder while they load, nothing after a failed load (the
 * page says so once, above the tabs). */
function Erp({ erp, children, height = 160 }) {
  if (erp.E) return <Guard>{children(erp.E)}</Guard>;
  return erp.isLoading ? <Skeleton height={height} /> : null;
}

/** Heads a block whose every figure comes from the commission file (those panels predate the chips). */
const FileNote = () => (
  <p className="m-0 flex flex-wrap items-center gap-2 text-xs text-text-muted"><SourceChip source="file" /> ตัวเลขในส่วนนี้มาจากไฟล์ค่าคอม</p>
);

/** In place of a file panel when there is no usable file. */
export function FileEmpty({ file }) {
  if (file.isLoading) return <Skeleton height={160} />;
  if (file.isError) return <p role="alert" data-testid="insight-empty" className="m-0 rounded-md border border-border bg-surface p-5 text-sm text-danger">โหลดข้อมูลจากไฟล์ค่าคอมไม่สำเร็จ</p>;
  return (
    <section data-testid="insight-empty" className="rounded-md border border-border bg-surface p-5 text-sm text-text-muted">
      {file.stored ? 'ข้อมูลจากไฟล์ค่าคอมที่มีอยู่อ่านไม่ได้' : 'ยังไม่มีข้อมูลจากไฟล์ค่าคอม'} — อัปโหลดราววันที่ 25 ของทุกเดือน
    </section>
  );
}

/** The file's revenue chart, the selected month in one line, and its detail on request. */
function Months({ K }) {
  const [picked, setPicked] = useState(null);
  const [open, setOpen] = useState(false);
  const last = K.months.length - 1;
  const sel = picked === 'now' && K.now ? 'now' : picked != null && picked >= 0 && picked <= last ? picked : last;
  return (
    <div data-testid="file-months-panel" className="grid min-w-0 content-start gap-3">
      <MonthPicker K={K} sel={sel} onSelect={setPicked} chip={<SourceChip source="file" />} />
      <MonthSummary K={K} sel={sel} open={open} onToggle={() => setOpen((v) => !v)} />
      {open ? (
        <div id="insight-month-detail-region">
          {/* Keyed on the selection: picking another month remounts the detail, so a malformed month can be left. */}
          <ErrorBoundary key={sel} fallback={() => <p role="alert" className="m-0 text-sm text-danger">แสดงเดือนนี้ไม่ได้{K.months.length > 1 || K.now ? ' เลือกเดือนอื่น' : ''}</p>}>
            {sel === 'now' ? <NowDetail now={K.now} /> : <MonthDetail K={K} sel={sel} />}
          </ErrorBoundary>
        </div>
      ) : null}
    </div>
  );
}

export function DataNotes() {
  return (
    <section className="rounded-md border border-border bg-surface px-5 py-4 mobile:px-3.5">
      <details>
        <summary className="cursor-pointer font-bold">หมายเหตุข้อมูล</summary>
        <ul className="mb-0 mt-2 grid gap-1.5 pl-5 text-xs text-text-muted">
          <li>ตัวเลขที่มีป้าย ERP คำนวณจากข้อมูลในระบบทุกครั้งที่เปิดหน้านี้ ไม่นับงานทดสอบ มูลค่างานไม่รวม VAT (ยกเว้นใบแจ้งมัดจำซึ่งรวม VAT)</li>
          <li>ออเดอร์ = งานที่ลูกค้ายืนยันสั่งซื้อครั้งแรกในเดือนนั้น (ตามเวลาไทย) และไม่ได้ยกเลิก</li>
          <li>เสนอราคาแล้วได้ออเดอร์ = งานที่ได้ออเดอร์ ÷ งานที่ออกใบเสนอราคาแล้ว ไม่นับงานที่บันทึกย้อนหลังก่อนใช้ระบบ</li>
          <li>ประมาณการ = มูลค่างานเปิด × โอกาสตามขั้นงาน: หาโอกาส 5% · สเปกผ่าน 10% · เสนอราคาฝั่งออกแบบ 20% · เสนอราคาเจ้าของงาน 30% · เสนอราคาผู้ซื้อ 40% · ได้ออเดอร์ขึ้นไป 90%</li>
          <li>เงินรอเก็บ = งานที่ลูกค้ายืนยันแล้วแต่ยังไม่ออกใบแจ้งมัดจำ รวมกับงานที่ออกใบแจ้งแล้วแต่ยังไม่ชำระมัดจำ</li>
          <li>ตัวเลขที่มีป้ายไฟล์ค่าคอมมาจากไฟล์ค่าคอมของเซลส์ (ถอด VAT แล้ว) อัปโหลดราววันที่ 25 ของทุกเดือน จับคู่กับ ERP ด้วยชื่อพนักงานที่ตรงกันเท่านั้น</li>
          <li>มูลค่า pipeline และกิจกรรมทีมขายมาจากพอร์ทัล คำนวณใหม่ทุกเช้า 06:00 เทียบกับสิ้นสัปดาห์ก่อน</li>
          <li>หน้านี้มีตัวเลขภายใน ห้ามส่งต่อนอก GL&amp;R</li>
        </ul>
      </details>
    </section>
  );
}

export function OverviewTab({ K, erp, file, onTab }) {
  return (
    <>
      <Erp erp={erp} height={120}>{(E) => <ErpHeadline E={E} />}</Erp>
      <Erp erp={erp}>{(E) => <ErpAlerts E={E} onTab={onTab} />}</Erp>
      <div className={TWO}>
        <Erp erp={erp}>{(E) => <ErpOrdersChart E={E} />}</Erp>
        {K ? <Months K={K} /> : <FileEmpty file={file} />}
      </div>
    </>
  );
}

export function TeamTab({ K, erp }) {
  const have = K ? availableSections(K) : null;
  return (
    <>
      <Erp erp={erp}>{(E) => <ErpRepCards E={E} K={K} />}</Erp>
      <details data-testid="insight-team-detail" className="group rounded-md border border-border bg-surface open:border-transparent open:bg-transparent">
        <summary className="cursor-pointer px-5 py-4 font-bold group-open:px-0 group-open:pt-0 mobile:px-3.5">ตารางรายละเอียด</summary>
        <div className="grid gap-[18px]">
          {have?.sales ? <div data-testid="insight-section-sales" className="grid gap-[18px]"><FileNote /><Guard><Sales K={K} /></Guard></div> : null}
          <Guard><PortalTeamActivity /></Guard>
        </div>
      </details>
    </>
  );
}

export function PipeTab({ erp }) {
  return (
    <>
      <div className={TWO}>
        <Erp erp={erp}>{(E) => <ErpFunnel E={E} />}</Erp>
        <Erp erp={erp}>{(E) => <ErpStageForecast E={E} />}</Erp>
      </div>
      <Guard><PortalPipeline /></Guard>
      <div className={TWO}>
        <Erp erp={erp}>{(E) => <ErpBrands E={E} />}</Erp>
        <Erp erp={erp}>{(E) => <ErpLost E={E} />}</Erp>
      </div>
      <div className={TWO}>
        <Erp erp={erp}>{(E) => <ErpTopDeals E={E} />}</Erp>
        <Erp erp={erp}>{(E) => <ErpDesigners E={E} />}</Erp>
      </div>
    </>
  );
}

export function OpsTab({ erp }) {
  return (
    <>
      <div className={TWO}>
        <Erp erp={erp}>{(E) => <ErpMoney E={E} />}</Erp>
        <Erp erp={erp}>{(E) => <ErpNotices E={E} />}</Erp>
      </div>
      <Erp erp={erp}>{(E) => <ErpOwed E={E} />}</Erp>
      <div className={TWO}>
        <Erp erp={erp}>{(E) => <ErpImports E={E} />}</Erp>
        <Erp erp={erp}>{(E) => <ErpWaiting E={E} />}</Erp>
      </div>
    </>
  );
}

export function CustTab({ K, file }) {
  if (!K) return <FileEmpty file={file} />;
  const have = availableSections(K);
  return (
    <>
      <FileNote />
      {have.cust ? <Guard><Cust K={K} /></Guard> : <Guard><CustomerList id="topc" testId="insight-customers-year" title="ลูกค้ารายใหญ่" side="12 เดือนล่าสุด" rows={K.top_customers} total={K.t12_total} /></Guard>}
      {have.comm ? <Guard><Comm K={K} /></Guard> : null}
    </>
  );
}
