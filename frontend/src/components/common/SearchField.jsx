import { cn } from '../../utils/cn.js';
import { Icon } from './Icon.jsx';

/** One text search box: a magnifier, a type="search" input, and a ✕ that clears it (design FS1, GL&R Portal Prototype).
 * Controlled — the caller owns `value`, debouncing and what the text searches. Phone: 44px tall, 16px text. */
export function SearchField({ value, onChange, onClear, placeholder, ariaLabel = 'ค้นหา', className, inputProps }) {
  return (
    <label className={cn('relative flex w-full max-w-[440px] items-center mobile:max-w-none', className)}>
      <span className="sr-only">{ariaLabel}</span>
      <Icon name="search" size={16} className="pointer-events-none absolute left-3 text-icon-muted" aria-hidden="true" />
      <input
        {...inputProps}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-[38px] w-full rounded-md border border-border-input bg-surface py-1.5 pl-9 pr-10 text-sm text-text placeholder:text-text-faint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary mobile:min-h-11 mobile:text-base [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          aria-label="ล้างคำค้น"
          onClick={onClear}
          className="absolute right-0.5 grid size-9 cursor-pointer place-items-center rounded-md border-0 bg-transparent p-0 text-icon-muted hover:text-text mobile:size-11"
        >
          <Icon name="close" size={16} aria-hidden="true" />
        </button>
      ) : null}
    </label>
  );
}

/** `text` with the first case-insensitive occurrence of `term` marked, so a row shows why it matched. */
export function Highlight({ text, term }) {
  const needle = String(term ?? '').trim().toLowerCase();
  const value = String(text ?? '');
  const at = needle ? value.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return value;
  return (
    <>
      {value.slice(0, at)}
      <mark className="rounded-xs bg-warning-bg px-0.5 text-inherit">{value.slice(at, at + needle.length)}</mark>
      {value.slice(at + needle.length)}
    </>
  );
}
