import { DeskTag } from '../../components/common/desk.jsx';
import { cn } from '../../utils/cn.js';

// Desktop-only (board DK05) pieces shared by the overtime and welfare tabs.

const TONES = { warning: 'warn', info: 'now', success: 'ok', danger: 'bad' };

export function StatusTag({ status }) {
  return <DeskTag tone={TONES[status.tone]}>{status.label}</DeskTag>;
}

/** Re-skins the existing FormField markup to the board's 2-column form. */
export const deskForm = cn(
  'grid grid-cols-2 gap-x-[18px] gap-y-3.5 [&_.field-required]:hidden [&>div]:min-w-0',
  '[&_.content-start]:gap-[5px] [&_.content-start>p:not([role=alert])]:font-normal',
  '[&_input]:text-md [&_select]:text-md [&_textarea]:min-h-[84px] [&_textarea]:text-md',
);

export const deskButton = 'px-[13px] text-sm';
export const deskLink = 'min-h-0 text-left text-xs';
export const deskPanelHead = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 pb-3 pt-4';
export const deskMore = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-0 border-t border-solid border-border-subtle px-5 py-2.5 text-sm text-text-muted';

export function DeskListHead({ title, options, value, onChange }) {
  return (
    <div className={deskPanelHead}>
      <h2 className="m-0 text-lg font-bold">{title}</h2>
      <div role="group" aria-label="กรองตามสถานะ" className="flex flex-wrap gap-1.5">
        {options.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === key}
            className={cn(
              'inline-flex min-h-[30px] appearance-none items-center rounded-pill border border-solid px-3 py-0 text-sm font-bold',
              value === key ? 'border-transparent bg-primary-bg text-primary' : 'border-border bg-surface text-link',
            )}
            onClick={() => onChange(key)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
