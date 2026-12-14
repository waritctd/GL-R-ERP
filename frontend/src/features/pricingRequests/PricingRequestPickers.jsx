import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { cn } from '../../utils/cn.js';
import { matchesDeal } from '../quotations/DealPicker.jsx';
import { PARTY_ROLE_LABEL } from '../tickets/dealPartyMeta.js';
import { useProjectOrders } from '../tickets/OrderSwitcher.jsx';
import { displayOrderCode, nextAddOnCode, openAddOnOrders } from '../tickets/orderChain.js';
import { pricingRequestRoute } from './pricingRequestMeta.js';

/** One radio row of the two choice sheets below. */
function ChoiceRow({ name, checked, onSelect, title, hint }) {
  return (
    <label className={cn('grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] content-center gap-x-3 rounded-md px-2 py-2 mobile:min-h-14 mobile:px-3', checked ? 'bg-primary-bg' : 'hover:bg-surface-hover')}>
      <input type="radio" name={name} className="row-span-2 size-4 self-center mobile:size-5" checked={checked} onChange={onSelect} />
      <strong className="break-words text-base text-text">{title}</strong>
      <span className="break-words text-sm text-text-muted">{hint}</span>
    </label>
  );
}

/** Which contractor of a bidding job the price is for. Only that one's quotation is ever replaced. */
export function PricePartyModal({ parties, onClose, onPick }) {
  const [partyId, setPartyId] = useState(null);
  const picked = parties.find((party) => party.id === partyId);
  const hintFor = (party) => [
    party.role === 'BUYER' ? null : PARTY_ROLE_LABEL[party.role],
    party.latestQuotationNumber ? `มี ${party.latestQuotationNumber}` : 'ยังไม่มีใบเสนอราคา',
    party.latestQuotationNumber && picked ? (party === picked ? 'จะถูกแทนที่เมื่อใบใหม่อนุมัติ' : 'ไม่เปลี่ยน') : null,
  ].filter(Boolean).join(' · ');
  return (
    <Modal
      title="สร้างคำขอราคา"
      subtitle="งานประมูลที่มีผู้รับเหมาหลายราย · เลือกว่าขอราคาให้รายไหน"
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button variant="primary" disabled={!picked} onClick={() => onPick(picked)}>ถัดไป</Button>
        </>
      )}
    >
      <div role="radiogroup" aria-label="ขอราคาให้" className="grid gap-1">
        {parties.map((party) => (
          <ChoiceRow key={party.id} name="price-party" checked={party.id === partyId} onSelect={() => setPartyId(party.id)}
            title={party.customerName ?? '-'} hint={hintFor(party)} />
        ))}
      </div>
    </Modal>
  );
}

/** The job is paused or lost: one button wakes it and carries on to the request. */
export function WakeJobModal({ lost, busy, onClose, onConfirm }) {
  return (
    <Modal
      title="สร้างคำขอราคา"
      onClose={busy ? () => {} : onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>ยกเลิก</Button>
          <Button variant="primary" onClick={onConfirm} disabled={busy} data-testid="pcr-wake-confirm">
            {busy ? 'กำลังเปิดงาน…' : lost ? 'เปิดงานอีกครั้งแล้วขอราคา' : 'เปิดงานต่อแล้วขอราคา'}
          </Button>
        </>
      )}
    >
      <div className="grid gap-1.5">
        <p className="m-0 text-xl font-bold leading-snug text-text">{lost ? 'งานนี้ปิดเป็นเสียงานแล้ว' : 'งานนี้พักไว้อยู่'}</p>
        <p className="m-0 text-sm text-text-muted mobile:text-md">
          ต้องเปิดงานก่อน ฝ่ายนำเข้าจึงจะทำราคาให้ได้ งานจะกลับไปที่ขั้นเดิม
        </p>
      </div>
    </Modal>
  );
}

/** The order is confirmed: the request goes in an add-on order. Offers the ones still open, else says a new one opens. */
export function AddOnPriceModal({ deal, onClose, onPickExisting, onPickNew }) {
  const ordersQuery = useProjectOrders(deal?.id);
  const open = openAddOnOrders(ordersQuery.data?.orders).filter((order) => order.ticketId !== deal?.id);
  const [choice, setChoice] = useState(null); // an open order's ticketId, or 'new'
  const picked = open.find((order) => order.ticketId === choice);
  const newCode = nextAddOnCode(deal);
  const ready = !ordersQuery.isLoading && (open.length === 0 || choice != null);
  return (
    <Modal
      title="สร้างคำขอราคา"
      onClose={onClose}
      testId="pcr-addon-sheet"
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button variant="primary" disabled={!ready} data-testid="pcr-addon-continue"
            onClick={() => (picked ? onPickExisting(picked) : onPickNew())}>
            ไปกรอกคำขอราคา
          </Button>
        </>
      )}
    >
      {ordersQuery.isLoading ? <p className="m-0 text-sm text-text-muted mobile:text-md">กำลังดูออเดอร์ของงานนี้…</p> : open.length > 0 ? (
        <div className="grid gap-3">
          <p className="m-0 text-xl font-bold leading-snug text-text">ขอราคาในออเดอร์ไหน</p>
          <div role="radiogroup" aria-label="ออเดอร์" className="grid gap-1">
            {open.map((order) => (
              <ChoiceRow key={order.ticketId} name="price-order" checked={choice === order.ticketId}
                onSelect={() => setChoice(order.ticketId)}
                title={order.displayCode ?? order.code} hint="เปิดไว้แล้ว · ลูกค้ายังไม่ยืนยัน" />
            ))}
            <ChoiceRow name="price-order" checked={choice === 'new'} onSelect={() => setChoice('new')}
              title={`เปิดออเดอร์ใหม่ ${newCode}`} hint="แยกใบเสนอราคา เงิน และนำเข้าของตัวเอง" />
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <div>
            <p className="m-0 text-xl font-bold leading-snug text-text">ขอราคาในออเดอร์เพิ่ม</p>
            <p className="m-0 mt-1 text-sm text-text-muted mobile:text-md">ลูกค้ายืนยันคำสั่งซื้อของ {displayOrderCode(deal)} แล้ว ราคาใหม่จึงแยกเป็นออเดอร์ใหม่</p>
          </div>
          <div className="divide-y divide-border rounded-md border border-border px-3.5 py-1 text-sm mobile:text-md">
            <div className="flex items-baseline justify-between gap-3 py-1.5"><span className="text-text-muted">ออเดอร์ใหม่</span><b className="tabular-nums">{newCode}</b></div>
            <div className="flex items-baseline justify-between gap-3 py-1.5"><span className="text-text-muted">ลูกค้า / ผู้รับเหมา</span><b className="text-right">เดิม</b></div>
            <div className="flex items-baseline justify-between gap-3 py-1.5"><span className="text-text-muted">ใบเสนอราคา เงิน นำเข้า</span><b className="text-right">แยกของตัวเอง</b></div>
          </div>
        </div>
      )}
      <p className="m-0 mt-3 rounded-md bg-info-bg px-3.5 py-3 text-sm text-text mobile:text-md">
        ออเดอร์เดิมไม่ถูกแก้ไข ออเดอร์ใหม่จะเปิดเมื่อกดบันทึกหรือส่งคำขอ ถ้าปิดก่อนจะไม่มีอะไรเกิดขึ้น
      </p>
    </Modal>
  );
}

// Enough to scroll through on a phone; the search narrows the rest.
const MAX_ROWS = 30;

/** What picking this job leads to, in the row's own words. */
function routeHint(user, job) {
  const route = pricingRequestRoute(user, job);
  if (route === 'addon') return 'ยืนยันคำสั่งซื้อแล้ว จะอยู่ในออเดอร์เพิ่ม';
  if (route === 'wake') return job.lifecycle === 'CLOSED_LOST' ? 'เสียงาน ต้องเปิดงานอีกครั้งก่อน' : 'พักงาน ต้องเปิดงานต่อก่อน';
  return job.liveDirectQuotation ? `มี ${job.liveDirectQuotation.number}` : 'ยังไม่มีใบเสนอราคา';
}

/** คิวขอราคา's create button: pick the job first. The job page then opens the same form it always had. */
export function PriceJobModal({ user, onClose, onPick }) {
  const [search, setSearch] = useState('');
  const [jobId, setJobId] = useState(null);
  const jobsQuery = useQuery({
    queryKey: queryKeys.ticketList(''),
    queryFn: () => api.tickets.list({}).then((response) => response?.tickets ?? []),
  });
  const needle = search.trim().toLowerCase();
  const jobs = useMemo(
    () => (jobsQuery.data ?? []).filter((job) => pricingRequestRoute(user, job) != null && matchesDeal(job, needle)),
    [jobsQuery.data, user, needle],
  );
  const shown = jobs.slice(0, MAX_ROWS);
  const picked = shown.find((job) => job.id === jobId);
  return (
    <Modal
      title="สร้างคำขอราคา"
      subtitle="เลือกงานที่จะขอราคา"
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>ยกเลิก</Button>
          <Button variant="primary" disabled={!picked} onClick={() => onPick(picked)}>ไปกรอกคำขอราคา</Button>
        </>
      )}
    >
      <div className="grid gap-3">
        <input type="search" enterKeyHint="search" aria-label="ค้นหางาน" placeholder="ค้นหาเลขงาน ลูกค้า โครงการ" value={search} onChange={(e) => setSearch(e.target.value)} />
        {jobsQuery.isLoading ? <p className="m-0 text-sm text-text-muted mobile:text-md">กำลังโหลดงาน…</p> : null}
        {jobsQuery.isError ? <p role="alert" className="m-0 text-sm font-bold text-danger-dark mobile:text-md">โหลดรายการงานไม่สำเร็จ ลองปิดแล้วเปิดใหม่</p> : null}
        {jobsQuery.isSuccess && jobs.length === 0 ? <p className="m-0 text-sm text-text-muted mobile:text-md">ไม่พบงานที่ขอราคาได้</p> : null}
        <div role="radiogroup" aria-label="งาน" className="grid gap-1">
          {shown.map((job) => (
            <ChoiceRow key={job.id} name="price-job" checked={job.id === jobId} onSelect={() => setJobId(job.id)}
              title={job.customerName ?? job.projectName ?? '-'}
              hint={[job.code, job.customerName ? job.projectName : null, routeHint(user, job)].filter(Boolean).join(' · ')} />
          ))}
        </div>
        <p className="m-0 text-sm text-text-muted">
          {jobs.length > MAX_ROWS ? `แสดง ${MAX_ROWS} จาก ${jobs.length} งาน พิมพ์ค้นหาเพื่อให้เหลือน้อยลง · ` : ''}
          ไม่แสดงงานที่ยกเลิกแล้ว
        </p>
      </div>
    </Modal>
  );
}
