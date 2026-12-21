import { useEffect, useState } from 'react';

/** `value`, but only after it has stopped changing for `delayMs` — keeps a typed search from firing a request per key. */
export function useDebouncedValue(value, delayMs = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
