import { Children, cloneElement, Fragment, isValidElement, useRef } from 'react';
import { Icon } from './Icon.jsx';
import { useDialogFocus } from '../../hooks/useDialogFocus.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { Button } from './Button.jsx';
import { cn } from '../../utils/cn.js';

// Sizes carry their own width/height so exactly one w-[...]/max-h-[...] pair is ever present on the panel per
// breakpoint (`wide` adds a `desktop:` pair, which tailwind-merge keeps apart). One size's classes on the element at a
// time sidesteps that.
const SIZE_CLASSNAMES = {
  sm: 'w-[min(420px,100%)] max-h-[min(640px,calc(100dvh-40px))]',
  md: 'w-[min(720px,100%)] max-h-[min(760px,calc(100dvh-40px))]',
  lg: 'w-[min(1040px,100%)] max-h-[calc(100dvh-40px)]',
  // md below desktop, 960px from the desktop band up (the delivery request, #119 IR7).
  wide: 'w-[min(720px,100%)] max-h-[min(760px,calc(100dvh-40px))] desktop:w-[min(960px,100%)] desktop:max-h-[calc(100dvh-40px)]',
};

// On a phone (the `mobile` band) every dialog is a bottom sheet, as drawn on M07, M40-M45, M86, M89, M96:
// grab handle, ยกเลิก / title header, sticky full-width footer. Wider screens keep the centred
// dialog unchanged. `closeLabel` names the sheet's dismiss link (ปิด for a read-only sheet, M86).
// The sheet header already carries ยกเลิก, so a footer button whose only job is closing (onClick === onClose) is
// dropped on the sheet, as the boards draw one cancel. Looks one level into a fragment or a
// wrapping div, where footers group buttons.
function withoutCloseButtons(footer, onClose) {
  // A busy dialog passes no onClose; then drop nothing, or every button without an onClick would go.
  const keep = (node) => !(onClose && isValidElement(node) && node.props.onClick === onClose);
  return Children.toArray(footer).flatMap((node) => (
    isValidElement(node) && node.type === Fragment ? Children.toArray(node.props.children) : [node]
  )).filter(keep).map((node) => (
    isValidElement(node) && node.type === 'div' ? cloneElement(node, undefined, Children.toArray(node.props.children).filter(keep)) : node
  ));
}

function SheetPanel({ title, subtitle, children, footer, onClose, closeLabel }) {
  const sheetFooter = footer ? withoutCloseButtons(footer, onClose) : [];
  return (
    <>
      <div aria-hidden="true" className="mx-auto mt-2 h-1.25 w-9 flex-none rounded-full bg-border-muted" />
      <header className="modal-header flex min-h-13 flex-none items-center border-b border-border-subtle px-2">
        <button
          type="button"
          onClick={onClose}
          className="flex min-h-11 min-w-18 items-center rounded-md border-0 bg-transparent pr-2 pl-0.5 text-lg font-semibold text-primary cursor-pointer focus-visible:outline-none focus-visible:shadow-[var(--shadow-focus-ring)]"
        >
          {closeLabel}
        </button>
        <h2 className="m-0 min-w-0 flex-1 truncate text-center text-phone-title font-bold">{title}</h2>
        <span className="min-w-18" />
      </header>
      <div className="modal-body min-h-0 overflow-auto p-4">
        {/* The sheet's subtitle opens the body, as M40 draws it, so a long one wraps instead of clipping. */}
        {subtitle ? <p className="m-0 mb-4 text-md text-text-muted">{subtitle}</p> : null}
        {children}
      </div>
      {sheetFooter.length ? (
        <footer className="modal-footer flex flex-none flex-col-reverse gap-2 border-t border-border-subtle px-4 pt-3 pb-[max(calc(var(--spacing)*7),env(safe-area-inset-bottom))] [&>*]:w-full">
          {sheetFooter}
        </footer>
      ) : null}
    </>
  );
}

export function Modal({
  title, subtitle, children, footer, onClose, testId, size = 'md', initialFocusRef, closeLabel = 'ยกเลิก',
}) {
  const sheet = useIsMobile();
  const panelRef = useRef(null);
  // Modal is only ever mounted while shown, so the trap is unconditionally active for its lifetime (see
  // useDialogFocus.js -- the payroll detail panel is the other consumer, and gates this on its >=1280px
  // side-by-side vs <1280px overlay mode instead).
  useDialogFocus({ active: true, containerRef: panelRef, onClose, initialFocusRef });

  return (
    <div
      className={cn('modal-backdrop fixed inset-0 z-50 grid bg-overlay', sheet ? 'place-items-end' : 'place-items-center p-5')}
      role="presentation"
      onMouseDown={onClose}
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- dialog only stops backdrop click-through; it is not an interactive control */}
      <section
        ref={panelRef}
        className={cn(
          'modal-panel flex flex-col overflow-hidden bg-surface',
          sheet
            ? 'w-full max-h-[calc(100dvh-var(--spacing)*11)] rounded-t-lg shadow-lg'
            : cn('rounded-md shadow-[var(--shadow-lg-heavy)]', SIZE_CLASSNAMES[size] || SIZE_CLASSNAMES.md),
        )}
        data-placement={sheet ? 'sheet' : 'center'}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        data-testid={testId}
      >
        {sheet ? (
          <SheetPanel title={title} subtitle={subtitle} footer={footer} onClose={onClose} closeLabel={closeLabel}>
            {children}
          </SheetPanel>
        ) : (
          <>
            <header className="modal-header flex items-center justify-between gap-4 px-5 py-[18px] border-b border-border">
              <div className="min-w-0">
                <h2 className="m-0">{title}</h2>
                {subtitle ? <p className="m-0 text-text-muted text-[length:var(--text-sm)]">{subtitle}</p> : null}
              </div>
              <Button variant="icon" onClick={onClose} title="ปิด" aria-label="ปิด" className="shrink-0">
                <Icon name="close" />
              </Button>
            </header>
            <div className="modal-body overflow-auto p-5">{children}</div>
            {footer ? (
              <footer className="modal-footer flex items-center justify-end gap-4 px-5 py-[18px] border-t border-border">
                {footer}
              </footer>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
