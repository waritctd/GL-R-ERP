import { currentQuarter, quarterLabel, quarterMonths, shiftQuarter } from '../../utils/quarter.js';
import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';

/**
 * The shared quarter picker (spec 0036): one quarter back, the quarter's name ("Q4/69") with its months, one quarter
 * forward. `value` and `onChange` speak "YYYY-Qn". It never steps past `max` (the current quarter unless told
 * otherwise) and has no whole year view. On a phone it fills the row and the buttons are 44px tap targets.
 */
export function QuarterStepper({ value, onChange, max = currentQuarter(), className = '' }) {
  const atMax = value >= max;
  const isCurrent = value === currentQuarter();
  return (
    <div
      role="group"
      aria-label="เลือกไตรมาส"
      className={`inline-flex items-center gap-1 rounded-md border border-border bg-surface mobile:flex mobile:w-full mobile:justify-between ${className}`}
    >
      <Button type="button" variant="icon" className="border-0" aria-label="ไตรมาสก่อนหน้า" onClick={() => onChange(shiftQuarter(value, -1))}>
        <Icon name="chevronLeft" size={18} />
      </Button>
      <span className="grid min-w-[9.5rem] justify-items-center px-1 leading-tight" aria-live="polite">
        <b className="text-md font-bold tabular-nums text-text">{quarterLabel(value)}</b>
        <small className="text-xs tabular-nums text-text-muted">
          {quarterMonths(value)}{isCurrent ? ' · ไตรมาสนี้' : ''}
        </small>
      </span>
      <Button type="button" variant="icon" className="border-0" aria-label="ไตรมาสถัดไป" disabled={atMax} onClick={() => onChange(shiftQuarter(value, 1))}>
        <Icon name="chevronRight" size={18} />
      </Button>
    </div>
  );
}
