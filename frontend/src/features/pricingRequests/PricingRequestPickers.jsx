import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { cn } from '../../utils/cn.js';
import { matchesDeal } from '../quotations/DealPicker.jsx';
import { PARTY_ROLE_LABEL } from '../tickets/dealPartyMeta.js';
import { canCreatePricingRequest } from './pricingRequestMeta.js';

/** One radio row of the two choice sheets below. */
function ChoiceRow({ name, checked, onSelect, title, hint }) {
  return (
    <label className={cn('grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)] content-center gap-x-3 rounded-md px-2 py-2', checked ? 'bg-primary-bg' : 'hover:bg-surface-hover')}>
      <input type="radio" name={name} className="row-span-2 h-4 w-4 self-center" checked={checked} onChange={onSelect} />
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

// Enough to scroll through on a phone; the search narrows the rest.
const MAX_ROWS = 30;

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
    () => (jobsQuery.data ?? []).filter((job) => canCreatePricingRequest(user, job) && matchesDeal(job, needle)),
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
        <input type="search" aria-label="ค้นหางาน" placeholder="ค้นหาเลขงาน ลูกค้า โครงการ" value={search} onChange={(e) => setSearch(e.target.value)} />
        {jobsQuery.isLoading ? <p className="m-0 text-sm text-text-muted">กำลังโหลดงาน…</p> : null}
        {jobsQuery.isError ? <p role="alert" className="m-0 text-sm font-bold text-danger-dark">โหลดรายการงานไม่สำเร็จ ลองปิดแล้วเปิดใหม่</p> : null}
        {jobsQuery.isSuccess && jobs.length === 0 ? <p className="m-0 text-sm text-text-muted">ไม่พบงานที่ขอราคาได้</p> : null}
        <div role="radiogroup" aria-label="งาน" className="grid gap-1">
          {shown.map((job) => (
            <ChoiceRow key={job.id} name="price-job" checked={job.id === jobId} onSelect={() => setJobId(job.id)}
              title={job.customerName ?? job.projectName ?? '-'}
              hint={[job.code, job.customerName ? job.projectName : null,
                job.liveDirectQuotation ? `มี ${job.liveDirectQuotation.number}` : 'ยังไม่มีใบเสนอราคา'].filter(Boolean).join(' · ')} />
          ))}
        </div>
        <p className="m-0 text-sm text-text-muted">
          {jobs.length > MAX_ROWS ? `แสดง ${MAX_ROWS} จาก ${jobs.length} งาน พิมพ์ค้นหาเพื่อให้เหลือน้อยลง · ` : ''}
          แสดงเฉพาะงานที่ลูกค้ายังไม่ยืนยันคำสั่งซื้อ
        </p>
      </div>
    </Modal>
  );
}
