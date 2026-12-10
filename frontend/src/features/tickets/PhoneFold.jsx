/* Tokens only. A phone-only fold for panels the phone drawings leave out but whose actions must stay reachable. On a
 * desktop it is just its children, unless `always` (the closed "รายละเอียด" fold of the ส่งของ tab). Controlled, so a jump from the page's primary button can open it first (a dialog
 * opened from inside a closed <details> would not show).
 */
import { useState } from 'react';
import { useIsMobile } from '../../hooks/useIsMobile.js';

export function PhoneFold({ title, open, onToggle, testId, children, always = false }) {
  const isPhone = useIsMobile();
  const [own, setOwn] = useState(false);
  if (!isPhone && !always) return children;
  return (
    <details className="min-w-0" open={open ?? own} onToggle={(e) => (onToggle ?? setOwn)(e.currentTarget.open)} data-testid={testId}>
      <summary className="flex min-h-12 cursor-pointer items-center rounded-md border border-border bg-surface px-4 text-base font-bold text-text-secondary">{title}</summary>
      <div className="mt-3 min-w-0">{children}</div>
    </details>
  );
}
