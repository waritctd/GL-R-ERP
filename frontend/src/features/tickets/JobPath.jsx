/**
 * The full job path inside U1's status card (spec 0015 S7, board RV1): the eighteen steps by phase and by who acts.
 * Desktop opens a matrix (rows = who acts, columns = the seven phases); a phone opens a vertical list that starts at the
 * current step, with the steps already done folded into one row. Tapping a step goes to its `link`. The steps come from
 * GET /api/tickets/{id}/path, already filtered for this reader by the service; nothing here decides who may see what.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/common/Icon.jsx';
import { cn } from '../../utils/cn.js';

const LANES = [
  { key: 'sales', title: 'เซลล์', sub: 'Sales Support', short: 'เซลล์ / Sales Support', who: 'เซลล์ หรือ Sales Support' },
  { key: 'account', title: 'ฝ่ายบัญชี', sub: null, short: 'ฝ่ายบัญชี', who: 'ฝ่ายบัญชี' },
  { key: 'import', title: 'ฝ่ายนำเข้า', sub: null, short: 'ฝ่ายนำเข้า', who: 'ฝ่ายนำเข้า' },
  { key: 'warehouse', title: 'คลังสินค้า', sub: null, short: 'คลังสินค้า', who: 'คลังสินค้า' },
];
export const laneWho = (lane) => LANES.find((l) => l.key === lane)?.who ?? null;

export const AI_AWAITING = 'ออก AI แล้ว รอรับเงิน';
/** AC-13: the step's own note, kept on the step after it is done (the current step's blocker is on the card). */
const aiNote = (step) => (step.blockedBy === AI_AWAITING ? step.blockedBy : null);
const AiNote = ({ step }) => (aiNote(step)
  ? <span className="block text-2xs font-bold text-warning" data-testid="path-ai-note">{aiNote(step)}</span> : null);

const phaseName = (label) => label.replace(/^เฟส \d+ /, '');
const stateWord = { DONE: 'ทำแล้ว', CURRENT: 'ขั้นปัจจุบัน', WAITING: 'ยังไม่ถึง', SKIPPED: 'ข้าม' };

function NoBadge({ step }) {
  return (
    <span className={cn('inline-flex h-6 w-6 flex-none items-center justify-center rounded-full text-xs font-extrabold',
      step.state === 'CURRENT' ? 'bg-primary text-white' : step.state === 'DONE' ? 'bg-success-bg text-success-dark' : 'bg-surface-subtle text-text-secondary')}>
      {step.state === 'DONE' ? <Icon name="check" size={14} /> : step.no}
    </span>
  );
}

function MatrixPill({ step }) {
  const tone = step.state === 'DONE' ? 'border-success-border bg-success-bg text-success-dark'
    : step.state === 'CURRENT' ? 'border-2 border-primary bg-surface font-extrabold text-text'
      : step.state === 'SKIPPED' ? 'border-dashed border-border bg-transparent text-text-muted line-through' : 'border-border bg-surface text-text-secondary';
  return (
    <Link to={step.link ?? '#'} data-testid={`path-step-${step.no}`} data-state={step.state} aria-current={step.state === 'CURRENT' ? 'step' : undefined}
      title={step.doneByName ? `${stateWord[step.state]} · ${step.doneByName}` : stateWord[step.state]}
      className={cn('flex min-h-9 items-center gap-1.5 rounded-full border px-2 py-1 text-xs leading-tight no-underline', tone, !step.link && 'pointer-events-none')}>
      {step.state === 'DONE' ? <Icon name="check" size={13} /> : <span className="font-extrabold">{step.no}</span>}
      <span className="min-w-0">{step.label}<AiNote step={step} /></span>
    </Link>
  );
}

function Matrix({ steps }) {
  const phases = [...new Set(steps.map((s) => s.phase))];
  const lanes = LANES.filter((l) => steps.some((s) => s.lane === l.key));
  const label = (p) => phaseName(steps.find((s) => s.phase === p).phaseLabel);
  return (
    <div className="overflow-x-auto rounded-md border border-info-border bg-surface" data-testid="path-matrix">
      <table className="w-full min-w-[56rem] table-fixed border-collapse text-sm">
        <thead>
          <tr className="bg-surface-muted text-xs text-text-secondary">
            <th className="w-24 p-2 text-left font-bold">ผู้ทำ</th>
            {phases.map((p) => <th key={p} className="p-2 text-left font-bold">{`${p} ${label(p)}`}</th>)}
          </tr>
        </thead>
        <tbody>
          {lanes.map((lane) => (
            <tr key={lane.key} className="border-t border-border align-top">
              <th scope="row" className="bg-surface-muted p-2 text-left text-xs font-bold leading-snug">
                {lane.title}{lane.sub ? <><br />{lane.sub}</> : null}
              </th>
              {phases.map((p) => (
                <td key={p} className="p-1.5">
                  <div className="flex flex-col gap-1.5">
                    {steps.filter((s) => s.lane === lane.key && s.phase === p).map((s) => <MatrixPill key={s.key} step={s} />)}
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-4 border-t border-border px-3 py-2 text-xs text-text-secondary">
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm bg-success-bg ring-1 ring-success-border" />ทำแล้ว</span>
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border-2 border-primary" />ขั้นปัจจุบัน</span>
        <span><i className="mr-1 inline-block h-2.5 w-2.5 rounded-sm ring-1 ring-border" />ยังไม่ถึง</span>
      </div>
    </div>
  );
}

function PhoneList({ steps }) {
  const [showDone, setShowDone] = useState(false);
  const done = steps.filter((s) => s.state === 'DONE');
  const rest = steps.filter((s) => s.state !== 'DONE');
  const rows = (list) => {
    let phase = null;
    return list.flatMap((s) => {
      const head = s.phase !== phase ? (
        <div key={`h${s.phase}-${s.no}`} className="bg-surface-muted px-3 py-1 text-xs font-bold text-text-secondary">{s.phaseLabel}</div>
      ) : null;
      phase = s.phase;
      return [head, (
        <Link key={s.key} to={s.link ?? '#'} data-testid={`path-step-${s.no}`} data-state={s.state} aria-current={s.state === 'CURRENT' ? 'step' : undefined}
          className={cn('flex min-h-11 items-center gap-3 border-t border-border px-3 py-2 text-sm no-underline',
            s.state === 'CURRENT' ? 'bg-info-bg font-extrabold text-text' : s.state === 'WAITING' || s.state === 'SKIPPED' ? 'text-text' : 'text-text-secondary',
            s.state === 'SKIPPED' && 'line-through opacity-60')}>
          <NoBadge step={s} />
          <span className="min-w-0 flex-1">{s.label}<AiNote step={s} /></span>
          <span className="flex-none text-xs font-normal text-text-secondary">{LANES.find((l) => l.key === s.lane)?.short}</span>
        </Link>
      )];
    });
  };
  return (
    <div className="overflow-hidden rounded-md border border-info-border bg-surface" data-testid="path-list">
      {done.length > 0 ? (
        <>
          <button type="button" data-testid="path-done-toggle" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}
            className="flex min-h-11 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-3 py-2 text-left text-sm font-extrabold">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-success text-white"><Icon name="check" size={14} /></span>
            <span className="flex-1">{`ทำแล้ว ${done.length} ขั้น`}</span>
            <span className="text-xs font-normal text-text-secondary">{`ขั้น ${done[0].no} ถึง ${done[done.length - 1].no}`}</span>
            <Icon name={showDone ? 'chevronUp' : 'chevronDown'} size={16} />
          </button>
          {showDone ? rows(done) : null}
        </>
      ) : null}
      {rows(rest)}
    </div>
  );
}

export function JobPath({ path, isPhone }) {
  if (!path?.steps?.length) return null;
  return isPhone ? <PhoneList steps={path.steps} /> : <Matrix steps={path.steps} />;
}
