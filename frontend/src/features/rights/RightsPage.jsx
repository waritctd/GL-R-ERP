import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api/index.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { PHONE_BTN, PhoneCard, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { DeskHead } from '../../components/common/desk.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { cn } from '../../utils/cn.js';
import {
  CAPABILITIES, SET_LABEL, SET_NAME, dateTime, heldSet, historyLines, historyNote, personSummary, shortDate,
} from './rightsModel.js';

// Rights screen (spec 0015 S6, boards RV8 desktop + phone). System admins only; every switch takes effect at once and is
// logged by the backend (hr.employee_grant). The note is sent with the next grant.

function Switch({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('inline-flex h-[22px] w-[38px] flex-none cursor-pointer items-center rounded-pill border-0 p-0.5 disabled:opacity-60',
        'focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus-ring)]',
        checked ? 'justify-end bg-primary' : 'justify-start bg-border-muted')}
    >
      <i className="block h-[18px] w-[18px] rounded-full bg-surface" />
    </button>
  );
}

function usePeople(q) {
  return useQuery({ queryKey: ['adminGrants', 'people', q], queryFn: () => api.adminGrants.people(q ? { q } : {}) });
}

function useDetail(employeeId) {
  return useQuery({
    queryKey: ['adminGrants', 'detail', employeeId],
    queryFn: () => api.adminGrants.detail(employeeId),
    enabled: Boolean(employeeId),
  });
}

function useChange(employeeId, setError) {
  const client = useQueryClient();
  const done = (detail) => {
    setError('');
    client.setQueryData(['adminGrants', 'detail', employeeId], detail);
    client.invalidateQueries({ queryKey: ['adminGrants', 'people'] });
  };
  const failed = (error) => setError(error?.message || 'บันทึกสิทธิ์ไม่สำเร็จ');
  const grant = useMutation({ mutationFn: (payload) => api.adminGrants.grant(employeeId, payload), onSuccess: done, onError: failed });
  const revoke = useMutation({ mutationFn: (capability) => api.adminGrants.revoke(employeeId, capability), onSuccess: done, onError: failed });
  return { grant, revoke, busy: grant.isPending || revoke.isPending };
}

function PersonList({ q, onQ, people, selectedId, onPick, phone, searchRef }) {
  const rows = people.data ?? [];
  return (
    <>
      <div className={phone ? '' : 'px-4 py-2'}>
        <input
          ref={searchRef}
          type="search"
          value={q}
          onChange={(event) => onQ(event.target.value)}
          placeholder="ค้นหาชื่อพนักงาน"
          aria-label="ค้นหาชื่อพนักงาน"
          className="min-h-[34px] w-full min-w-0 rounded-md border border-solid border-border-input bg-surface px-2.5 py-1.5 text-md phone:min-h-12"
        />
      </div>
      {people.isLoading ? <p className="m-0 px-4 py-3 text-sm text-text-muted">กำลังโหลด…</p> : null}
      {people.isError ? <p role="alert" className="m-0 px-4 py-3 text-sm text-danger">โหลดรายชื่อไม่สำเร็จ</p> : null}
      {!people.isLoading && !people.isError && !rows.length ? (
        <p className="m-0 px-4 py-3 text-sm text-text-muted">{q ? 'ไม่พบพนักงานที่ค้นหา' : 'ยังไม่มีใครได้รับสิทธิ์'}</p>
      ) : null}
      {phone ? (
        <PhoneCard>
          {rows.map((p) => <PhoneRow key={p.employeeId} to={`/settings/rights/${p.employeeId}`} title={p.name} lines={[personSummary(p.capabilities)]} />)}
        </PhoneCard>
      ) : (
        <ul className="m-0 list-none border-0 border-t border-solid border-border-subtle p-0">
          {rows.map((p) => (
            <li key={p.employeeId} className="border-0 border-t border-solid border-border-subtle first:border-t-0">
              <button
                type="button"
                aria-current={p.employeeId === selectedId ? 'true' : undefined}
                onClick={() => onPick(p.employeeId)}
                className={cn('grid min-h-11 w-full cursor-pointer gap-0 border-0 px-3 py-1.5 text-left font-[inherit]', p.employeeId === selectedId ? 'bg-primary-bg' : 'bg-transparent')}
              >
                <b className="text-md">{p.name}</b>
                <small className="text-xs text-text-muted">{personSummary(p.capabilities)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function RightsList({ detail, phone, busy, onSet, onCapability }) {
  const held = detail.capabilities.filter((c) => c.active).map((c) => c.capability);
  const hasSet = heldSet(held);
  const sub = (c) => (c.active
    ? [c.grantedByName ?? (c.grantedAt ? 'ระบบ' : 'ค่าเดิม'), c.grantedAt ? shortDate(c.grantedAt, !phone) : ''].filter(Boolean).join(' · ')
    : 'ยังไม่ได้รับ');
  const rowCls = phone ? 'min-h-14 px-4 py-2.5' : 'min-h-9 px-4 py-[7px]';
  const setRow = (
    <div className={cn('flex items-center justify-between gap-3 bg-primary-bg', rowCls, phone ? '' : 'border-0 border-b border-solid border-border-subtle')}>
      <span className="grid min-w-0">
        <b className={phone ? 'text-lg' : 'text-md'}>{SET_LABEL}</b>
        <small className={phone ? 'text-sm text-text-muted' : 'text-xs text-text-muted'}>
          {phone ? 'เปิดสี่รายการด้านล่างพร้อมกัน' : 'เห็นทุกงาน ทำได้ทุกขั้นของงานขาย ออกใบกำกับภาษีได้ (เปิดสี่รายการด้านล่างพร้อมกัน)'}
        </small>
      </span>
      <Switch checked={hasSet} disabled={busy} label={SET_LABEL} onChange={(on) => onSet(on)} />
    </div>
  );
  const list = (
    <ul className="m-0 list-none p-0">
      {CAPABILITIES.map(([name, label]) => {
        const state = detail.capabilities.find((c) => c.capability === name);
        return (
          <li key={name} className={cn('flex items-center justify-between gap-3 border-0 border-t border-solid border-border-subtle first:border-t-0', rowCls)}>
            <span className="grid min-w-0">
              <b className={phone ? 'text-lg' : 'text-md'}>{label}</b>
              <small className={phone ? 'text-sm text-text-muted' : 'text-xs text-text-muted'}>{sub(state)}</small>
            </span>
            <Switch checked={state.active} disabled={busy} label={label} onChange={(on) => onCapability(name, on)} />
          </li>
        );
      })}
    </ul>
  );
  if (!phone) return <>{setRow}{list}</>;
  return (
    <>
      <PhoneCard>{setRow}</PhoneCard>
      <PhoneSection title="สิทธิ์ทีละรายการ"><PhoneCard>{list}</PhoneCard></PhoneSection>
    </>
  );
}

function History({ detail, phone }) {
  const lines = historyLines(detail.history);
  const body = lines.length ? (
    <ol className="m-0 list-none p-0">
      {lines.map((line) => (
        <li key={line.key} className="grid grid-cols-[12px_minmax(0,1fr)_auto] gap-x-2.5 gap-y-1 border-0 border-t border-solid border-border-subtle px-4 py-[7px] first:border-t-0">
          <i className={cn('mt-1.5 block h-2 w-2 rounded-full', line.granted ? 'bg-success' : 'bg-danger')} />
          <b className={phone ? 'text-lg' : 'text-md'}>{line.title}</b>
          <small className="whitespace-nowrap text-xs text-text-muted">{line.byName ? dateTime(line.at) : shortDate(line.at, false)}</small>
          <p className="col-span-2 col-start-2 m-0 text-sm text-text-secondary">{historyNote(line)}</p>
        </li>
      ))}
    </ol>
  ) : <p className="m-0 px-4 py-3 text-sm text-text-muted">ยังไม่มีประวัติ</p>;
  if (phone) {
    return <PhoneSection title="ประวัติของคนนี้" meta="ใหม่สุดก่อน"><PhoneCard>{body}</PhoneCard></PhoneSection>;
  }
  return (
    <section className="min-w-0 rounded-md border border-solid border-border bg-surface">
      <div className="flex min-h-10 items-center justify-between gap-3 border-0 border-b border-solid border-border-subtle px-4 py-1.5">
        <h2 className="m-0 text-lg font-semibold">ประวัติของคนนี้</h2>
        <span className="text-xs text-text-muted">ใหม่สุดก่อน</span>
      </div>
      {body}
    </section>
  );
}

function PersonPanel({ employeeId, phone }) {
  const detailQuery = useDetail(employeeId);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const { grant, revoke, busy } = useChange(employeeId, setError);
  useEffect(() => { setNote(''); setError(''); }, [employeeId]);
  if (detailQuery.isLoading) return <p className="m-0 px-1 text-sm text-text-muted">กำลังโหลด…</p>;
  if (detailQuery.isError) {
    const forbidden = detailQuery.error?.status === 403;
    return <p role="alert" className="m-0 px-1 text-sm text-danger">{forbidden ? 'เฉพาะผู้ดูแลระบบ' : 'โหลดข้อมูลไม่สำเร็จ'}</p>;
  }
  const detail = detailQuery.data;
  const count = detail.capabilities.filter((c) => c.active).length;
  const send = (payload) => grant.mutate({ ...payload, note: note.trim() || undefined });
  const rights = (
    <RightsList
      detail={detail}
      phone={phone}
      busy={busy}
      onSet={(on) => (on ? send({ set: SET_NAME }) : revoke.mutate(SET_NAME))}
      onCapability={(name, on) => (on ? send({ capabilities: [name] }) : revoke.mutate(name))}
    />
  );
  const errorLine = error ? <p role="alert" className="m-0 px-1 text-sm text-danger">{error}</p> : null;
  const lockNote = 'แก้สิทธิ์ของตัวเองไม่ได้ · เปลี่ยนแล้วมีผลทันทีและเก็บประวัติ';
  if (phone) {
    return (
      <PhoneStack>
        {rights}
        {errorLine}
        <p className="m-0 px-1 text-sm text-text-muted">{lockNote}</p>
        <History detail={detail} phone />
      </PhoneStack>
    );
  }
  return (
    <>
      <div className="grid min-w-0 content-start gap-3">
        <section className="min-w-0 rounded-md border border-solid border-border bg-surface">
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 border-0 border-b border-solid border-border-subtle px-4 py-1.5">
            <h2 className="m-0 text-lg font-semibold">{detail.name}</h2>
            <span className="text-xs text-text-muted">
              {detail.position ? `ตำแหน่งหลัก ${detail.position} · ` : ''}ให้สิทธิ์แล้ว {count} รายการ
            </span>
          </div>
          {rights}
          <div className="grid gap-1 px-4 pb-3 pt-2">
            <label htmlFor="rights-note" style={{ display: 'block' }} className="text-xs font-semibold text-text-secondary">
              หมายเหตุ <span className="font-normal text-text-muted">(ไม่บังคับ)</span>
            </label>
            <input
              id="rights-note"
              value={note}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
              className="min-h-[34px] min-w-0 rounded-md border border-solid border-border-input bg-surface px-2.5 py-1.5 text-md"
            />
          </div>
        </section>
        {errorLine}
        <div className="flex items-center gap-2 rounded-md border border-solid border-border-subtle bg-surface-subtle px-3 py-1.5 text-sm text-text-secondary">
          <Icon name="lock" size={16} />{lockNote}
        </div>
      </div>
      <div className="grid min-w-0 content-start gap-3"><History detail={detail} phone={false} /></div>
    </>
  );
}

export function RightsPage() {
  const phone = useIsMobile();
  const { employeeId: param } = useParams();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const people = usePeople(q.trim());
  const searchRef = useRef(null);
  const selected = param ? Number(param) : (!phone ? people.data?.[0]?.employeeId : undefined);
  const nameOf = (id) => people.data?.find((p) => p.employeeId === id)?.name;
  const detailName = useDetail(phone && param ? selected : undefined).data?.name;

  if (phone) {
    if (selected) {
      return (
        <PhoneStack>
          <PhoneHeader title={detailName ?? nameOf(selected) ?? 'สิทธิ์การใช้งาน'} back={{ to: '/settings/rights', label: 'สิทธิ์' }} />
          <PersonPanel employeeId={selected} phone />
        </PhoneStack>
      );
    }
    return (
      <PhoneStack>
        <PhoneHeader title="สิทธิ์การใช้งาน" back={{ to: '/menu', label: 'ตั้งค่า' }} />
        <PersonList q={q} onQ={setQ} people={people} phone searchRef={searchRef} />
        <Button type="button" variant="secondary" className={PHONE_BTN} onClick={() => searchRef.current?.focus()}>เพิ่มคนที่ยังไม่มีสิทธิ์</Button>
      </PhoneStack>
    );
  }
  return (
    <div className="grid min-w-0 max-w-page gap-3.5 text-md leading-[1.45]">
      <DeskHead title="สิทธิ์การใช้งานรายบุคคล" sub="เฉพาะผู้ดูแลระบบ · ทุกการเปลี่ยนแปลงมีผลทันทีและเก็บประวัติ" />
      <div className="grid grid-cols-[250px_minmax(0,1fr)_300px] items-start gap-3">
        <section className="min-w-0 rounded-md border border-solid border-border bg-surface">
          <div className="flex min-h-10 items-center border-0 border-b border-solid border-border-subtle px-4 py-1.5"><h2 className="m-0 text-lg font-semibold">พนักงาน</h2></div>
          <PersonList q={q} onQ={setQ} people={people} selectedId={selected} onPick={(id) => navigate(`/settings/rights/${id}`)} searchRef={searchRef} />
          <div className="border-0 border-t border-solid border-border-subtle px-3 py-2">
            <Button type="button" variant="secondary" onClick={() => searchRef.current?.focus()}><Icon name="plus" size={16} />เพิ่มคนที่ยังไม่มีสิทธิ์</Button>
          </div>
        </section>
        {selected ? <PersonPanel key={selected} employeeId={selected} phone={false} /> : <p className="m-0 text-sm text-text-muted">เลือกพนักงานทางซ้าย</p>}
      </div>
    </div>
  );
}
