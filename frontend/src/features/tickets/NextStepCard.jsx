/**
 * The job page's ONE status card (spec 0015 U1, board RV1): the step the job is at ("ขั้น N จาก M"), what to do now,
 * who acts next, what blocks it, what follows, and the one main button. It stands where the dot stepper, the next step
 * card, the skip box and the adjust box used to be, on the ภาพรวม tab only. S7 opens this same card into the full
 * path (`onViewSteps` is its hook), so it is the only status card on the page.
 *
 * `title` names what the button does (the page passes the resolved action's own label when there is one; nextStep.js's
 * stage title otherwise); `facts` are what a closed or paused job must still say (why and when it was lost, the stage
 * it was left at); `bannerText` is what blocks it (e.g. "รอชำระมัดจำ"); `nextLine` is the page's one "ถัดไป: …"
 * statement. `primaryAction` is the button the page already resolved for this viewer — nothing here decides who may
 * act. On a phone the button is not in the card: PhoneMainAction pins it to the bottom of the screen.
 */
import { useState } from 'react';
import { Icon } from '../../components/common/Icon.jsx';
import { JobPath, laneWho, AI_AWAITING } from './JobPath.jsx';
import { PhoneActionBar } from '../../components/layout/PhoneShell.jsx';
import { cn } from '../../utils/cn.js';

const GATE_ACTOR = Object.freeze({
  sales: 'เซลส์ หรือ Sales Support',
  account: 'ฝ่ายบัญชี',
  import: 'ฝ่ายนำเข้า',
});
export const actorForGate = (gate) => GATE_ACTOR[gate] ?? null;

function Progress({ done, total }) {
  return (
    <div className="flex flex-col gap-1" data-testid="status-progress">
      <span className="text-xs text-text-secondary">{`ทำแล้ว ${done} จาก ${total}`}</span>
      <div role="img" aria-label={`ทำแล้ว ${done} จาก ${total}`} className="flex gap-0.5">
        {Array.from({ length: total }, (_, i) => (
          <i key={i} className={cn('block h-1.5 min-w-0 flex-1 rounded-full', i < done ? 'bg-success' : i === done ? 'bg-primary' : 'bg-border')} />
        ))}
      </div>
    </div>
  );
}

function Fact({ label, children, danger = false }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 mobile:flex-row mobile:gap-3">
      <span className="text-xs text-text-muted mobile:w-16 mobile:flex-none mobile:text-sm">{label}</span>
      <span className={cn('min-w-0 text-sm font-bold leading-snug', danger ? 'text-danger-dark' : 'text-text')}>{children}</span>
    </div>
  );
}

/** The step line the card and the phone bar print: from the eighteen-step path when the service sent one, else the stage's own. */
export function stepFromPath(path, stageStep = null) {
  if (!path?.steps?.length) return stageStep;
  const cur = path.steps.find((x) => x.state === 'CURRENT');
  const finished = path.current === 0 && path.done >= path.total;
  // A lost or cancelled job has no current step: the stage's own line stays.
  if (!cur && !finished) return stageStep;
  return { position: path.current || path.total, total: path.total, finished, phase: cur?.phaseLabel ?? null };
}

export function NextStepCard({
  title: stageTitle, hint, facts = [], nextLine: stageNextLine = null, bannerText: stageBanner = null, primaryAction = null,
  step: stageStep = null, actor: stageActor = null, onViewSteps, isPhone = false, path = null, stageText = false,
}) {
  const [open, setOpen] = useState(false);
  const cur = path?.steps?.find((x) => x.state === 'CURRENT') ?? null;
  const step = stepFromPath(path, stageStep);
  // The card reads from the path (title, who, blocker, what follows) unless the job is paused, lost or cancelled:
  // then it keeps the stage's own words, which name the resume / reopen button.
  const fromPath = Boolean(cur) && !stageText;
  const following = fromPath ? path.steps.find((x) => x.no > cur.no && x.state === 'WAITING') : null;
  const title = fromPath ? cur.label : stageTitle;
  const actor = (fromPath && laneWho(cur.lane)) || stageActor;
  const bannerText = fromPath ? (cur.blockedBy ?? stageBanner) : stageBanner;
  const onToggle = path ? () => setOpen((v) => !v) : onViewSteps;
  const toggleLabel = path && open ? 'ซ่อนทุกขั้น' : 'ดูทุกขั้น';
  if (!title && !bannerText && !primaryAction) return null;
  const showStep = step && step.position > 0;
  // AC-13: shown with the path closed too, unless it already is the current step's blocker.
  const aiAwaiting = bannerText !== AI_AWAITING && path?.steps?.some((x) => x.blockedBy === AI_AWAITING);
  return (
    <section
      data-testid="next-step-card"
      aria-label="สถานะงาน"
      className="flex flex-col gap-3 rounded-md border border-info-border bg-info-bg px-4 py-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          {showStep ? (
            <span data-testid="status-step" className="w-fit rounded bg-primary-bg px-2 py-0.5 text-xs font-extrabold text-primary">
              {`ขั้น ${step.position} จาก ${step.total}`}
              {step.phase ? <span className="font-normal text-text-secondary">{` · ${step.phase}`}</span> : null}
            </span>
          ) : <span className="text-2xs font-extrabold tracking-wide text-info">ขั้นต่อไป</span>}
          {title ? <p data-testid="next-step-title" className="m-0 text-lg font-extrabold leading-snug text-text">{title}</p> : null}
          {facts.length > 0 ? (
            <p data-testid="next-step-facts" className="m-0 flex flex-wrap gap-x-2 text-sm leading-snug text-text-secondary [&>*+*]:before:mr-2 [&>*+*]:before:content-['·']">
              {facts.map((fact) => <span key={fact}>{fact}</span>)}
            </p>
          ) : null}
        </div>
        {showStep ? <div className="w-56 mobile:w-full"><Progress done={path ? path.done : step.finished ? step.total : step.position - 1} total={step.total} /></div> : null}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-x-6 gap-y-2 mobile:grid-cols-1">
          {actor ? <Fact label="ผู้ทำต่อ">{actor}</Fact> : null}
          {bannerText ? <Fact label="ติดขัด" danger>{bannerText}</Fact> : null}
          {aiAwaiting ? <Fact label="รอเงิน"><span data-testid="path-ai-awaiting" className="text-warning">{AI_AWAITING}</span></Fact> : null}
          {fromPath && following ? (!isPhone ? <Fact label="ถัดไป">{following.label}</Fact> : null)
            : !stageNextLine && hint ? <Fact label="ถัดไป">{hint}</Fact> : null}
          {/* The stage's own line stays as the small helper under the row: it says who moves the step and whether it
              moves by itself (อัปเดตอัตโนมัติ…), which the path's step name does not. */}
          {stageNextLine ? <div className="col-span-full min-w-0 text-sm">{stageNextLine}</div> : null}
        </div>
        {!isPhone && (primaryAction || onToggle) ? (
          <div className="flex flex-none flex-wrap items-center gap-3">
            {primaryAction}
            {onToggle ? (
              <button type="button" data-testid="view-all-steps" aria-expanded={path ? open : undefined} onClick={onToggle} className="inline-flex min-h-11 cursor-pointer items-center gap-1 border-0 bg-transparent px-1 text-sm font-bold text-primary hover:underline">
                {toggleLabel}{path ? <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} /> : null}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      {isPhone && onToggle ? (
        <button type="button" data-testid="view-all-steps" aria-expanded={path ? open : undefined} onClick={onToggle} className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-sm font-bold text-primary">
          {toggleLabel}{path ? <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} /> : null}
        </button>
      ) : null}
      {path && open ? <JobPath path={path} isPhone={isPhone} /> : null}
    </section>
  );
}

/** Phone: the one fixed main action at the bottom of the screen, on every tab (board RV1). Nothing without a button. */
export function PhoneMainAction({ primaryAction = null, step = null }) {
  if (!primaryAction) return null;
  return (
    <PhoneActionBar data-testid="ticket-action-bar" className="flex shrink-0 items-center gap-2">
      {step && step.position > 0 ? <span className="text-center text-xs text-text-muted">{`ขั้น ${step.position} จาก ${step.total}`}</span> : null}
      {primaryAction}
    </PhoneActionBar>
  );
}
