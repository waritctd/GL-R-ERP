import { useIsMobile } from '../../hooks/useIsMobile.js';

// The two marks every phone sheet draws beside a label: red จำเป็น for a required field and a muted ไม่บังคับ for an
// optional one. Wider screens keep the red asterisk and the parenthesised hint they always had.
export function Optional() {
  const phone = useIsMobile();
  return <em className="font-normal not-italic text-text-muted">{phone ? 'ไม่บังคับ' : '(ไม่บังคับ)'}</em>;
}

/** The same two marks for markup that only renders on a phone and so needs no breakpoint check of its own. */
export function PhoneMark({ required = false }) {
  return required
    ? <span className="font-bold text-danger-dark">จำเป็น</span>
    : <em className="font-normal not-italic text-text-muted">ไม่บังคับ</em>;
}

export function Required() {
  const phone = useIsMobile();
  return phone
    ? <span className="font-bold text-danger-dark">จำเป็น</span>
    : <span className="text-danger" aria-hidden="true">*</span>;
}
