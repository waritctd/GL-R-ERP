import { cn } from '../../utils/cn.js';

/** The boards' segmented control: a white pill on a grey track. */
export function Segmented({ items, value, onChange, label, idPrefix, className }) {
  const tabs = Boolean(idPrefix);
  return (
    <div role={tabs ? 'tablist' : 'group'} aria-label={label} className={cn('flex gap-0.5 rounded-[10px] bg-border p-0.5', className)}>
      {items.map((item) => {
        const on = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role={tabs ? 'tab' : undefined}
            id={tabs ? `${idPrefix}-tab-${item.id}` : undefined}
            aria-selected={tabs ? on : undefined}
            aria-pressed={tabs ? undefined : on}
            onClick={() => onChange(item.id)}
            data-testid={item.testId}
            className={cn('min-h-11 flex-1 cursor-pointer whitespace-nowrap rounded-md border-0 px-2 font-[inherit] text-md',
              on ? 'bg-surface font-semibold text-primary shadow-sm' : 'bg-transparent font-medium text-text-secondary')}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
