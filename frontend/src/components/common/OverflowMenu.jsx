import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../utils/cn.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { Button } from './Button.jsx';
import { Icon } from './Icon.jsx';
import { Modal } from './Modal.jsx';

/** Generic "⋯" overflow trigger + menu (ticket-detail IA rebuild Phase 1 — see
 * docs/ui-repair/02-information-architecture/TICKET_INFORMATION_ARCHITECTURE.md, "Action bar (sticky)" /
 * Secondary actions). */
// The menu stays inside the viewport wherever the trigger wrapped: its edge is held `MENU_GUTTER` from the screen's.
const MENU_GUTTER = 8;
const MENU_MIN_WIDTH = 192; // min-w-[12rem], until the panel is mounted and can be measured
const keepInside = (offset, menuWidth, viewportWidth) => Math.max(MENU_GUTTER,
  Math.min(offset, viewportWidth - menuWidth - MENU_GUTTER));

// Mirrors the old absolute-positioning classes (`top-full`/`mt-1`, `mobile:top-auto mobile:bottom-full
// mobile:mb-1`, `right-0`/`left-0`) as viewport-relative fixed coordinates. `+ 4` reproduces the old `mt-1`/
// `mb-1` (0.25rem) gap.
function computeMenuPosition(triggerEl, { align, flipUp, menuWidth, menuHeight }) {
  const rect = triggerEl.getBoundingClientRect();
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = document.documentElement.clientHeight;
  const width = menuWidth || MENU_MIN_WIDTH;
  // A long menu on a row near the bottom of the window: open upward when there is more room there, and never taller than the room
  // it has (it scrolls), so the last item (a danger action, say) is always reachable.
  const roomBelow = viewportHeight - rect.bottom - 4 - MENU_GUTTER;
  const roomAbove = rect.top - 4 - MENU_GUTTER;
  const up = flipUp || (Boolean(menuHeight) && menuHeight > roomBelow && roomAbove > roomBelow);
  return {
    ...(up ? { bottom: viewportHeight - rect.top + 4, maxHeight: Math.max(roomAbove, 120) } : { top: rect.bottom + 4, ...(menuHeight && menuHeight > roomBelow ? { maxHeight: Math.max(roomBelow, 120) } : {}) }),
    ...(align === 'end'
      ? { right: keepInside(viewportWidth - rect.right, width, viewportWidth) }
      : { left: keepInside(rect.left, width, viewportWidth) }),
  };
}

export function OverflowMenu({
  items,
  label = 'การดำเนินการเพิ่มเติม',
  align = 'end',
  mobilePlacement = 'down',
  triggerLabel,
  triggerIcon = 'moreHorizontal',
  triggerClassName,
  // Extra attributes for the trigger button (e.g. a data-testid / data-action e2e hook); spread first,
  // so they can never override the menu's own handlers or ARIA.
  triggerProps,
  // Told when the menu opens and closes (also closed on unmount) — the deal page holds its sticky
  // header still while one is open, since condensing it remounts the trigger and closes the menu.
  onOpenChange,
  // On a phone, a title turns the popover into the bottom sheet of the boards (M51): one row per item.
  sheetTitle,
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    onOpenChange?.(true);
    return () => onOpenChange?.(false);
  }, [open, onOpenChange]);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const isMobile = useIsMobile();

  // Position lives in state, computed from the trigger's live rect — not read from `triggerRef.current` during
  // render (React refs must only be read in effects/handlers).
  const [menuPosition, setMenuPosition] = useState(null);
  const flipUp = mobilePlacement === 'up' && isMobile;
  useLayoutEffect(() => {
    if (!open) {
      setMenuPosition(null);
      return undefined;
    }
    function reposition() {
      if (!triggerRef.current) return;
      setMenuPosition(computeMenuPosition(triggerRef.current, { align, flipUp, menuWidth: menuRef.current?.offsetWidth, menuHeight: menuRef.current?.scrollHeight }));
    }
    reposition();
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [open, align, flipUp]);

  // Gated on `menuMounted`, not the raw `open` flag: `open` flips true a render before the position effect above
  // supplies coordinates and the portal mounts, so gating on `open` here raced `menuRef.current` — it was still
  // null when this ran, silently dropping the focus-first-item behaviour.
  const menuMounted = menuPosition !== null;
  // The first position used the minimum width: place it again now that the real panel can be measured.
  useLayoutEffect(() => {
    if (!menuMounted || !triggerRef.current) return;
    setMenuPosition(computeMenuPosition(triggerRef.current, { align, flipUp, menuWidth: menuRef.current?.offsetWidth, menuHeight: menuRef.current?.scrollHeight }));
  }, [menuMounted, align, flipUp]);
  useLayoutEffect(() => {
    if (!menuMounted) return undefined;

    const first = menuRef.current?.querySelector('[role="menuitem"]');
    first?.focus();

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
        return;
      }
      // Tab/Shift+Tab: close the menu and let the browser's own default Tab behaviour carry focus onward. Not
      // preventDefault()'d — the point is to let Tab do its normal thing, just with the menu no longer in the way.
      if (event.key === 'Tab') {
        setOpen(false);
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const menuItems = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? []);
      if (menuItems.length === 0) return;
      event.preventDefault();
      if (event.key === 'Home') { menuItems[0].focus(); return; }
      if (event.key === 'End') { menuItems[menuItems.length - 1].focus(); return; }
      const currentIndex = menuItems.indexOf(document.activeElement);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex = currentIndex === -1
        ? (delta === 1 ? 0 : menuItems.length - 1)
        : (currentIndex + delta + menuItems.length) % menuItems.length;
      menuItems[nextIndex].focus();
    }
    function onPointerDown(event) {
      if (menuRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
      setOpen(false);
    }

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [menuMounted]);

  if (!items || items.length === 0) return null;

  return (
    <div className="relative inline-block">
      {/* Two distinct render paths, not one <Button> with a conditional variant: the labeled path's classes are a
       * hand-rolled style that predates Button.jsx and isn't built from the icon-button legacy class, so it's left
       * untouched rather than guessed into a variant. */}
      {triggerLabel ? (
        <button
          {...triggerProps}
          type="button"
          ref={triggerRef}
          className={cn(
            'inline-flex min-h-[38px] items-center justify-center gap-[7px] rounded-md border-[1.5px] border-solid border-border-input bg-surface px-[13px] py-0 font-bold text-icon-muted mobile:min-h-[44px]',
            triggerClassName,
          )}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label}
          title={label}
          onClick={() => setOpen((v) => !v)}
        >
          {triggerIcon ? <Icon name={triggerIcon} size={18} /> : null}
          <span className="inline-flex items-center gap-[7px]">{triggerLabel}</span>
        </button>
      ) : (
        <Button
          {...triggerProps}
          type="button"
          ref={triggerRef}
          variant="icon"
          className={triggerClassName}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={label}
          title={label}
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name={triggerIcon} size={18} />
        </Button>
      )}
      {open && isMobile && sheetTitle ? (
        <Modal title={sheetTitle} onClose={() => setOpen(false)}>
          <ul className="m-0 list-none overflow-hidden rounded-md border border-border p-0" role="menu" aria-label={label}>
            {items.map((item) => (
              <li key={item.key} className="border-t border-border-subtle first:border-t-0">
                <button
                  type="button"
                  role="menuitem"
                  data-testid={item.testId}
                  aria-disabled={item.disabled || undefined}
                  className={`flex min-h-14 w-full items-center gap-3 border-0 bg-transparent px-4 py-2.5 text-left text-lg font-bold ${
                    item.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                  } ${item.tone === 'danger' ? 'text-danger-dark' : 'text-text'}`}
                  onClick={() => {
                    if (item.disabled) return;
                    setOpen(false);
                    item.onSelect();
                  }}
                >
                  {item.icon ? <Icon name={item.icon} size={20} /> : null}
                  <span className="flex flex-col">
                    {item.label}
                    {item.disabled && item.disabledReason ? <small className="text-sm font-normal text-text-muted">{item.disabledReason}</small> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {items.some((item) => item.disabled) ? <p className="m-0 mt-3 text-md text-text-muted">รายการที่ทำไม่ได้ในขั้นนี้ จะแสดงจางพร้อมเหตุผล</p> : null}
        </Modal>
      ) : null}
      {open && menuPosition && !(isMobile && sheetTitle) ? createPortal(
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          style={{ position: 'fixed', ...menuPosition }}
          // `max-w`: shrink-to-fit now resolves against the viewport instead of the old narrow `relative inline-block`
          // trigger wrapper, so an unlucky long label/disabledReason could otherwise balloon the panel toward full
          // viewport width instead of wrapping the way it already did under the 12rem floor.
          className={`z-20 min-w-[12rem] max-w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-surface py-1 shadow-lg ${
            mobilePlacement === 'up' ? 'mobile:max-h-[calc(100dvh-7rem)] mobile:overflow-y-auto' : ''
          }`}
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              // Roving tabindex: items are reachable only via ArrowUp/ ArrowDown/Home/End (handled above through `.focus`,
              // which works regardless of tabIndex on a natively-focusable <button>).
              tabIndex={-1}
              data-testid={item.testId}
              aria-disabled={item.disabled || undefined}
              title={item.disabled ? item.disabledReason : undefined}
              className={`flex w-full flex-col items-start justify-center gap-0.5 border-0 bg-transparent px-3 py-2 text-left text-sm font-bold mobile:min-h-[44px] mobile:px-4 mobile:py-3 focus-visible:outline-none ${
                item.disabled
                  ? 'cursor-not-allowed opacity-60'
                  : 'hover:bg-surface-hover focus-visible:bg-surface-hover'
              } ${item.tone === 'danger' ? 'text-danger' : 'text-text'}`}
              onClick={() => {
                if (item.disabled) return;
                setOpen(false);
                // Focus back on the trigger first, so a dialog the item opens returns focus there. It
                // was just clicked, so it is on screen: no scroll (a padded scroller would jump).
                triggerRef.current?.focus({ preventScroll: true });
                item.onSelect();
              }}
            >
              <span className="flex items-center gap-2">
                {item.icon ? <Icon name={item.icon} size={14} /> : null}
                {item.label}
              </span>
              {item.disabled && item.disabledReason ? (
                <span className="pl-[22px] text-2xs font-normal normal-case text-text-muted">
                  {item.disabledReason}
                </span>
              ) : null}
            </button>
          ))}
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
