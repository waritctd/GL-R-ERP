// Desktop (>=1041px) look of the new/edit form. Applied only when the page is on desktop, so no
// breakpoint prefixes. Child selectors, so they win over the controls' own single classes.

// The main column's padded panels (not the flush attachments one): board paddings, 14px controls.
export const DESK_FORM_COLUMN = '[&>section.p-5]:px-5 [&>section.p-5]:pt-4 [&>section.p-5]:pb-[18px] [&>section.p-5>div:first-child:has(>h2)]:min-h-0 [&>section.p-5>div:first-child:has(>h2)]:mb-[26px] [&_:is(input:not([type=checkbox],[type=radio]),select,textarea)]:text-md';

// A row of equal-width choice boxes; put it on the buttons' direct parent.
export const DESK_PICK = 'grid grid-flow-col auto-cols-fr items-stretch gap-2 [&>button]:min-h-[41px] [&>button]:border-[1.5px] [&>button]:border-solid [&>button]:px-3 [&>button]:text-left [&>button]:text-md [&>button[aria-pressed=true]]:bg-primary-bg [&>button[aria-pressed=true]]:text-text [&>button[aria-checked=true]]:bg-primary-bg [&>button[aria-checked=true]]:text-text';
