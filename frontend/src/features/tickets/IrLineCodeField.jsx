import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { FormField } from '../../components/common/FormField.jsx';
import { useDebouncedValue } from '../../hooks/useDebouncedValue.js';

const digits = (size) => String(size ?? '').match(/\d+(?:\.\d+)?/g)?.slice(0, 2).join('x') ?? '';

/** Catalogue codes near a line, the same size first. Searches what is typed, else the line's own model name. No prices. */
function useCodeSuggestions(typed, seed, size) {
  const q = useDebouncedValue(typed.trim()) || String(seed ?? '').trim();
  const query = useQuery({
    queryKey: ['catalog', 'codes', q],
    queryFn: () => api.catalog.codes(q).then((r) => r.items ?? []),
    enabled: q.length >= 2,
    staleTime: 5 * 60 * 1000,
  });
  const want = digits(size);
  const found = [...(query.data ?? [])].sort((a, b) => (digits(b.size) === want) - (digits(a.size) === want));
  return { found: found.filter((s, i) => s.code !== typed.trim() && found.findIndex((x) => x.code === s.code) === i).slice(0, 4), none: query.isSuccess && query.data.length === 0 };
}

/** The factory's product code for one line, with catalogue suggestions to tap (boards KC1 / KC2). */
export function IrLineCodeField({ id, value, onChange, seed, size, inputRef, testId, children }) {
  const { found, none } = useCodeSuggestions(value, seed, size);
  return (
    <div className="grid gap-2">
      <FormField label="รหัสสินค้า" htmlFor={id} required phoneMarks>
        <input id={id} ref={inputRef} type="text" autoComplete="off" maxLength={200} placeholder="รหัสของโรงงาน" className="min-h-11 w-full text-base font-normal"
          value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
      </FormField>
      {found.length > 0 ? (
        <>
          <p className="m-0 text-xs text-text-muted">ใกล้เคียงในแคตตาล็อก กดเพื่อใส่</p>
          <div className="flex flex-wrap gap-2 mobile:grid" data-testid={`${testId}-suggestions`}>
            {found.map((s) => (
              <button key={s.code} type="button" onClick={() => onChange(s.code)}
                className="inline-flex min-h-9 cursor-pointer flex-wrap items-center gap-x-2 rounded-md border border-solid border-border bg-surface px-3 py-1.5 text-left font-[inherit] text-sm text-text-secondary hover:bg-surface-hover mobile:min-h-11">
                <code className="font-bold text-text">{s.code}</code>
                <span>{[s.collection, s.color, s.size].filter(Boolean).join(' · ')}</span>
              </button>
            ))}
          </div>
        </>
      ) : null}
      {(none && !value.trim()) || children ? (
        <div className="flex flex-wrap items-center justify-between gap-2 mobile:grid">
          <span className="text-xs text-text-muted">{none && !value.trim() ? 'ไม่พบในแคตตาล็อก' : ''}</span>
          {children}
        </div>
      ) : null}
    </div>
  );
}
