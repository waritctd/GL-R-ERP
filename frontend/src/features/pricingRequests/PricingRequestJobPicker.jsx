import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { listAllTickets } from '../../api/listAllTickets.js';
import { queryKeys } from '../../api/queryKeys.js';
import { FormField } from '../../components/common/FormField.jsx';
import { addDaysIso, bangkokTodayIso } from '../../utils/format.js';
import { holdsAllSalesDocumentsGrant } from '../tickets/dealOwnership.js';
import { DealCustomerCard } from '../quotations/DealCustomerCard.jsx';
import { matchesDeal } from '../quotations/DealPicker.jsx';
import { InfoNote, RadioCards, WarnNote } from '../tickets/dealDialogParts.jsx';
import { CLOSED_PARTY_STATUSES, PARTY_ROLE_LABEL } from '../tickets/dealPartyMeta.js';
import { useProjectOrders } from '../tickets/OrderSwitcher.jsx';
import { displayOrderCode, nextAddOnCode, openAddOnOrders } from '../tickets/orderChain.js';
import { pricingRequestRoute } from './pricingRequestMeta.js';

// Enough to scroll through on a phone; the search narrows the rest.
const MAX_ROWS = 30;
const PAUSED = ['ON_HOLD', 'DORMANT', 'CLOSED_LOST'];

/** The add-on order has no product lines or parties of its own, so nothing may point at the source job's. */
export function forAddOn(payload) {
  return { ...payload, partyId: null, items: payload.items.map((item) => ({ ...item, sourceTicketItemId: null })) };
}

function jobHint(user, job, linking) {
  const route = pricingRequestRoute(user, job);
  if (job.paymentStatus != null) return linking ? 'ยืนยันคำสั่งซื้อแล้ว เลือกออเดอร์เพิ่มของงานนี้แทน' : 'ยืนยันคำสั่งซื้อแล้ว จะอยู่ในออเดอร์เพิ่ม';
  if (route === 'wake') return job.lifecycle === 'CLOSED_LOST' ? 'เสียงาน เปิดต่อให้เมื่อส่งคำขอ' : 'พักงาน เปิดต่อให้เมื่อส่งคำขอ';
  return job.liveDirectQuotation ? `มี ${job.liveDirectQuotation.number}` : 'ยังไม่มีใบเสนอราคา';
}

/**
 * Which job a pricing request belongs to, for the new-request page (none yet / an existing one / a new one) and for
 * the "ผูกกับงาน" sheet (an existing or a new one). Holds the choice; `resolve()` makes it real when the user saves:
 * a paused or lost job is woken, a new job is created, and the answer says where the request goes.
 * `recipientType` (the link sheet knows it) decides whether a bidding job asks "ขอราคาให้".
 */
export function useJobChoice(user, { allowNone = true, linking = false, recipientType = null } = {}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState(allowNone ? 'none' : 'pick');
  const [search, setSearch] = useState('');
  const [jobId, setJobId] = useState(null);
  const [partyId, setPartyId] = useState(null);
  const [addOnChoice, setAddOnChoice] = useState(null); // an open order's ticketId, or 'new'
  const [dealForm, setDealForm] = useState({ customer: null, project: null, entryChannel: 'UNSPECIFIED' });
  const [errors, setErrors] = useState({});
  // Sales Support may raise the request, or the new job, for any rep; blank = themselves. A plain rep gets no picker.
  const canPickOwner = holdsAllSalesDocumentsGrant(user);
  const [ownerId, setOwnerId] = useState('');
  const ownersQuery = useQuery({
    queryKey: queryKeys.dealQuotationDisplayNameOptions(),
    queryFn: () => api.dealQuotations.displayNameOptions().then((r) => r.items ?? []),
    retry: false,
    enabled: canPickOwner && (mode === 'none' || mode === 'create'),
  });
  const ownerEmployeeId = canPickOwner && ownerId && ownerId !== String(user.id) ? Number(ownerId) : null;
  // Steps already done, so a retry after a later step failed never wakes or creates twice.
  const done = useRef({ woken: new Set(), created: {} });

  const picking = mode === 'pick';
  const jobsQuery = useQuery({
    queryKey: queryKeys.ticketList(''),
    queryFn: () => listAllTickets({}),
    enabled: picking,
  });
  const needle = search.trim().toLowerCase();
  const jobs = useMemo(
    () => (jobsQuery.data ?? []).filter((job) => pricingRequestRoute(user, job) != null && matchesDeal(job, needle)),
    [jobsQuery.data, user, needle],
  );
  const job = picking ? (jobsQuery.data ?? []).find((candidate) => candidate.id === jobId) ?? null : null;
  const paid = job?.paymentStatus != null;
  const wake = job != null && PAUSED.includes(job.lifecycle);
  // Linking never takes the add-on route: an add-on order is itself a job to pick.
  const addOn = paid && !linking;

  const partiesQuery = useQuery({
    queryKey: queryKeys.ticketParties(jobId),
    queryFn: () => api.tickets.parties(jobId).then((r) => r.parties ?? []),
    enabled: job != null && !paid,
  });
  const openParties = (partiesQuery.data ?? []).filter((party) => !CLOSED_PARTY_STATUSES.includes(party.status));
  const buyers = openParties.filter((party) => party.role === 'BUYER');
  // Several contractors still bidding: the price is for one of them.
  const asksParty = job != null && !paid && buyers.length > 1 && !['DESIGNER', 'OWNER'].includes(recipientType);
  const party = asksParty ? buyers.find((candidate) => candidate.id === partyId) ?? null : null;

  const ordersQuery = useProjectOrders(jobId, addOn);
  const openOrders = addOn ? openAddOnOrders(ordersQuery.data?.orders).filter((order) => order.ticketId !== jobId) : [];
  const addOnPick = addOnChoice ?? (openOrders.length === 0 && !ordersQuery.isLoading ? 'new' : null);

  function clearErrors() { setErrors({}); }
  function pickJob(id) { setJobId(id); setPartyId(null); setAddOnChoice(null); clearErrors(); }

  /** Null when the choice is complete, else the Thai reason it is not (also set per field in `errors`). */
  function incomplete() {
    if (mode === 'pick') {
      if (!job) return { error: 'เลือกงานก่อน', errors: { job: 'เลือกงาน' } };
      if (linking && paid) return { error: 'งานนี้ยืนยันคำสั่งซื้อแล้ว ให้เลือกออเดอร์เพิ่มของงานนี้', errors: { job: 'เลือกออเดอร์เพิ่มของงานนี้แทน' } };
      if (partiesQuery.isLoading) return { error: 'กำลังดูผู้รับเหมาของงานนี้ ลองอีกครั้ง', errors: {} };
      if (asksParty && !party) return { error: 'เลือกว่าขอราคาให้รายไหน', errors: { party: 'เลือกผู้รับเหมา' } };
      if (addOn && addOnPick == null) return { error: 'เลือกออเดอร์ที่จะขอราคา', errors: { order: 'เลือกออเดอร์' } };
    }
    if (mode === 'create') {
      const next = {};
      if (!dealForm.customer) next.customer = 'เลือกลูกค้า';
      if (!dealForm.project) next.project = 'เลือกโครงการ';
      if (!dealForm.entryChannel || dealForm.entryChannel === 'UNSPECIFIED') next.entryChannel = 'เลือกช่องทางรับงาน';
      if (Object.keys(next).length > 0) return { error: 'กรอกลูกค้า โครงการ และช่องทางรับงานของงานใหม่ให้ครบ', errors: next };
    }
    return null;
  }

  /**
   * Makes the choice real, once the user saves: wakes a paused or lost job, or creates the new job. Resolves
   * `{ ticketId, addOn }` (`addOn` is 'new' or 'existing' on the add-on route), or ticketId null for "ยังไม่ระบุงาน".
   */
  async function resolve() {
    const problem = incomplete();
    if (problem) {
      setErrors(problem.errors);
      throw new Error(problem.error);
    }
    setErrors({});
    if (mode === 'none') return { ticketId: null, ownerEmployeeId };
    if (mode === 'create') {
      const madeFor = `${dealForm.customer.id}/${dealForm.project.id}/${dealForm.entryChannel}/${ownerEmployeeId ?? ''}`;
      if (!done.current.created[madeFor]) {
        const res = await api.tickets.create({
          title: dealForm.customer.name,
          customerName: dealForm.customer.name,
          customerId: dealForm.customer.id,
          projectId: dealForm.project.id,
          contactId: null,
          entryChannel: dealForm.entryChannel,
          priority: 'NORMAL',
          items: [],
          nextFollowUpAt: addDaysIso(bangkokTodayIso(), 7),
          ...(ownerEmployeeId != null ? { ownerEmployeeId } : {}),
        });
        const id = res?.ticket?.summary?.id;
        if (!id) throw new Error('สร้างงานไม่สำเร็จ');
        done.current.created[madeFor] = id;
        // The job now exists: show it as the picked one, so a failed later step retries on it instead of orphaning it.
        await queryClient.invalidateQueries({ queryKey: ['tickets'] });
        setSearch('');
        setJobId(id);
        setMode('pick');
      }
      return { ticketId: done.current.created[madeFor] };
    }
    if (wake && !done.current.woken.has(job.id)) {
      if (job.lifecycle === 'CLOSED_LOST') await api.tickets.reopen(job.id, {});
      else await api.tickets.resume(job.id, {});
      done.current.woken.add(job.id);
      queryClient.invalidateQueries({ queryKey: ['tickets'] });
    }
    if (addOn) return addOnPick === 'new' ? { ticketId: job.id, addOn: 'new' } : { ticketId: addOnPick, addOn: 'existing' };
    return { ticketId: job.id, partyId: party?.id ?? null };
  }

  const summary = mode === 'pick' ? (job?.code ?? '') : mode === 'create' ? (dealForm.customer?.name ?? 'งานใหม่') : 'ยังไม่ระบุ';
  return {
    mode, setMode: (next) => { setMode(next); clearErrors(); }, search, setSearch, jobs, jobsQuery, job, jobId, pickJob,
    paid, wake, addOn, asksParty, buyers, party, setPartyId, openOrders, ordersQuery, addOnPick, setAddOnChoice,
    canPickOwner, ownerId, setOwnerId, ownersQuery,
    dealForm, setDealForm: (patch) => { setDealForm((prev) => ({ ...prev, ...patch })); clearErrors(); }, errors,
    linking, user, resolve, summary,
  };
}

/** The งาน section: the three choices, then the fields of the one picked. */
export function JobChoice({ choice, showToast }) {
  const {
    mode, setMode, search, setSearch, jobs, jobsQuery, job, jobId, pickJob, paid, wake, addOn, asksParty, buyers, party,
    setPartyId, openOrders, ordersQuery, addOnPick, setAddOnChoice, dealForm, setDealForm, errors, linking, user,
    canPickOwner, ownerId, setOwnerId, ownersQuery,
  } = choice;
  const shown = jobs.slice(0, MAX_ROWS);
  // เจ้าของคำขอ / เจ้าของงาน: Sales Support only. Blank = themselves.
  const ownerPicker = canPickOwner && !linking ? (
    <FormField label={mode === 'create' ? 'เจ้าของงาน (พนักงานขาย)' : 'เจ้าของคำขอ (พนักงานขาย)'} htmlFor="pcr-owner"
      hint="เว้นว่างไว้ = ตัวเอง เลือกคนอื่นถ้าคีย์แทนพนักงานขาย">
      <select id="pcr-owner" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
        <option value="">ตัวเอง ({user.name})</option>
        {(ownersQuery.data ?? []).filter((o) => String(o.id) !== String(user.id)).map((o) => <option key={o.id} value={String(o.id)}>{o.name}</option>)}
      </select>
    </FormField>
  ) : null;
  const options = [
    ...(linking ? [] : [{ value: 'none', title: 'ยังไม่ระบุงาน', sub: 'ขอราคาไว้ก่อน ผูกกับงานภายหลังได้' }]),
    { value: 'pick', title: 'เลือกงานที่มีอยู่', sub: 'ค้นหาจากเลขงาน ลูกค้า โครงการ' },
    { value: 'create', title: 'สร้างงานใหม่', sub: 'เปิดงานใหม่พร้อมคำขอราคานี้' },
  ];
  return (
    <div className="grid gap-3.5">
      <RadioCards label="งานของคำขอราคานี้" options={options} value={mode} onChange={setMode} columns={options.length} />
      {mode === 'none' ? (
        <InfoNote>
          ฝ่ายนำเข้าทำราคาได้ตามปกติ เมื่อลูกค้าพร้อมให้กด <b>ผูกกับงาน</b> ในหน้าคำขอราคา ต้องผูกกับงานก่อนจึงจะออกใบเสนอราคาจากราคานี้ได้
        </InfoNote>
      ) : null}
      {mode === 'none' ? ownerPicker : null}

      {mode === 'pick' ? (
        <div className="grid gap-3">
          {jobs.length > 8 || search ? (
            <input type="search" enterKeyHint="search" aria-label="ค้นหางาน" placeholder="ค้นหาเลขงาน ลูกค้า โครงการ" value={search} onChange={(e) => setSearch(e.target.value)} />
          ) : null}
          <div className="grid grid-cols-2 gap-3 mobile:grid-cols-1">
            <FormField label="งาน" htmlFor="pcr-job" required error={errors.job}
              hint={job ? [job.projectName, job.liveDirectQuotation ? `มี ${job.liveDirectQuotation.number}` : null].filter(Boolean).join(' · ') : undefined}>
              <select id="pcr-job" value={jobId ?? ''} onChange={(e) => pickJob(e.target.value ? Number(e.target.value) : null)}>
                <option value="">{jobsQuery.isLoading ? 'กำลังโหลดงาน…' : '-- เลือกงาน --'}</option>
                {shown.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {[candidate.code, candidate.customerName ?? candidate.projectName, jobHint(user, candidate, linking)].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            </FormField>
            {asksParty ? (
              <FormField label="ขอราคาให้" htmlFor="pcr-party" required error={errors.party}
                hint={`งานนี้มีผู้รับเหมา ${buyers.length} ราย เลือกรายที่จะได้ราคานี้`}>
                <select id="pcr-party" value={party?.id ?? ''} onChange={(e) => setPartyId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">-- เลือก --</option>
                  {buyers.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {[candidate.customerName ?? '-', candidate.role === 'BUYER' ? null : PARTY_ROLE_LABEL[candidate.role],
                        candidate.latestQuotationNumber ? `มี ${candidate.latestQuotationNumber}` : 'ยังไม่มีใบเสนอราคา'].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
              </FormField>
            ) : null}
            {addOn ? (
              <FormField label="ออเดอร์" htmlFor="pcr-order" required error={errors.order}>
                <select id="pcr-order" value={addOnPick ?? ''} onChange={(e) => setAddOnChoice(e.target.value === 'new' ? 'new' : e.target.value ? Number(e.target.value) : null)}>
                  {ordersQuery.isLoading ? <option value="">กำลังดูออเดอร์ของงานนี้…</option> : null}
                  {openOrders.length > 0 ? <option value="">-- เลือก --</option> : null}
                  {openOrders.map((order) => (
                    <option key={order.ticketId} value={order.ticketId}>{order.displayCode ?? order.code} · เปิดไว้แล้ว</option>
                  ))}
                  <option value="new">เปิดออเดอร์ใหม่ {nextAddOnCode(job)}</option>
                </select>
              </FormField>
            ) : null}
          </div>
          {wake ? <WarnNote>งานนี้{job.lifecycle === 'CLOSED_LOST' ? 'ปิดเป็นเสียงานแล้ว' : 'พักไว้อยู่'} ส่งคำขอแล้วงานจะเปิดต่อที่ขั้นเดิม</WarnNote> : null}
          {addOn ? (
            <InfoNote>ลูกค้ายืนยันคำสั่งซื้อของ {displayOrderCode(job)} แล้ว ราคาใหม่จึงแยกเป็นออเดอร์เพิ่ม ออเดอร์เดิมไม่ถูกแก้ไข ออเดอร์ใหม่จะเปิดเมื่อกดบันทึกหรือส่งคำขอ</InfoNote>
          ) : null}
          {linking && paid ? <WarnNote>งานนี้ยืนยันคำสั่งซื้อแล้ว ให้เลือกออเดอร์เพิ่มของงานนี้</WarnNote> : null}
          {jobsQuery.isError ? <p role="alert" className="m-0 text-sm font-bold text-danger-dark">โหลดรายการงานไม่สำเร็จ ลองเปิดหน้านี้ใหม่</p> : null}
          {jobsQuery.isSuccess && jobs.length === 0 ? <p className="m-0 text-sm text-text-muted">ไม่พบงานที่ขอราคาได้</p> : null}
          {jobs.length > MAX_ROWS ? <p className="m-0 text-xs text-text-muted">แสดง {MAX_ROWS} จาก {jobs.length} งาน พิมพ์ค้นหาเพื่อให้เหลือน้อยลง</p> : null}
        </div>
      ) : null}

      {mode === 'create' ? (
        <>
          {ownerPicker}
          <DealCustomerCard bare hideRecipient value={dealForm} onChange={setDealForm} errors={errors} showToast={showToast} user={user} />
          <InfoNote>งานใหม่จะเปิดเมื่อกด {linking ? 'สร้างงานแล้วผูก' : 'บันทึกร่าง หรือ ส่งให้ฝ่ายนำเข้า'} ถ้าปิดหน้านี้ก่อนจะไม่มีงานเกิดขึ้น</InfoNote>
        </>
      ) : null}
    </div>
  );
}
