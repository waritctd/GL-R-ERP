import { Link } from 'react-router-dom';
import { PhoneCallout } from '../../components/common/phone.jsx';
import { closedJobNotice } from './quotationMeta.js';

/** Why a quotation of a cancelled or lost job offers no write actions. Nothing renders for any other job. */
export function ClosedJobNotice({ user, quotation, dealHref }) {
  const notice = closedJobNotice(user, quotation);
  if (!notice) return null;
  return (
    <div role="status" data-testid="closed-job-notice">
      <PhoneCallout tone="warn" icon="info">
        <b className="block">{notice.title}</b>
        {notice.body}
        {dealHref ? (
          <Link to={dealHref} className="flex min-h-11 w-fit items-center font-bold text-primary no-underline">เปิดงาน ›</Link>
        ) : null}
      </PhoneCallout>
    </div>
  );
}
