/* ลูกค้าที่จะออกใบกำกับภาษี (spec 0014): the rep picks it on each round, with nothing selected in advance. One tap
 * choices come from the server (the names already on this job); people who may create quotations also get the deposit
 * notice's customer chooser (search, or add a new customer). The server stores the pick and prints the details.
 */
import { Button } from '../../../components/common/Button.jsx';
import { CustomerChooser } from '../../deposits/AddresseePicker.jsx';
import { differsFrom, PICK_SOURCE_LABELS } from './deliveryRound.js';

const BADGE = 'self-start rounded-full bg-primary-bg px-2 py-0.5 text-2xs font-bold text-primary';

/** `onPick(customerId, source)`, `onClear()`. */
export function InvoiceCustomerField({ round, dealName, canSearch, disabled, onPick, onClear, showToast }) {
  const picked = round?.invoiceCustomerId != null;
  const details = [
    ['เลขผู้เสียภาษี', round?.taxId],
    ['สาขา', round?.branch],
    ['ที่อยู่', round?.customerAddress],
  ];
  return (
    <section className="flex flex-col gap-2.5 rounded-md border border-border-subtle bg-surface-muted p-3" aria-labelledby="invoice-customer-label" data-testid="invoice-customer">
      <div className="flex flex-col gap-0.5">
        <h3 id="invoice-customer-label" className="m-0 text-base font-bold text-text">ลูกค้าที่จะออกใบกำกับภาษี <span className="text-danger">*</span></h3>
        <p className="m-0 text-xs text-text-muted">ฝ่ายบัญชีออกใบกำกับภาษีของคำขอนี้ในชื่อนี้ ชื่ออาจไม่ตรงกับใบเสนอราคาหรือใบแจ้งยอดเงินรับมัดจำ</p>
      </div>
      {picked ? (
        <div className="flex flex-col gap-2.5 rounded-md border border-border bg-surface p-3" data-testid="invoice-customer-card">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <b className="break-words text-base">{round.customerName}</b>
              <span className={BADGE}>{PICK_SOURCE_LABELS[round.invoiceCustomerSource]}</span>
            </div>
            <Button type="button" variant="secondary" className="shrink-0" disabled={disabled} onClick={onClear}>เปลี่ยน</Button>
          </div>
          <dl className="m-0 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
            {details.map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-text-muted">{label}</dt>
                <dd className="m-0 break-words">{value || '-'}</dd>
              </div>
            ))}
          </dl>
          {differsFrom(round.customerName, dealName) ? (
            <p className="m-0 rounded-md bg-warning-bg-soft px-2.5 py-1.5 text-xs text-warning-dark">ชื่อนี้ต่างจากลูกค้าของงาน ({dealName}) ฝ่ายบัญชีจะเห็นหมายเหตุนี้</p>
          ) : null}
        </div>
      ) : round ? (
        <div className="flex flex-col gap-2">
          {round.invoiceNameChoices?.length > 0 ? (
            <>
              <p className="m-0 text-xs text-text-secondary">เลือกจากชื่อที่อยู่ในงานนี้</p>
              <div className="grid grid-cols-3 gap-2 mobile:grid-cols-1">
                {round.invoiceNameChoices.map((choice) => (
                  <button
                    key={choice.customerId}
                    type="button"
                    disabled={disabled}
                    onClick={() => onPick(choice.customerId, choice.source)}
                    className="flex min-h-16 cursor-pointer flex-col gap-1 rounded-md border border-border-input bg-surface px-3 py-2.5 text-left text-text hover:bg-surface-hover"
                  >
                    <span className="break-words text-sm font-semibold">{choice.name}</span>
                    <span className={BADGE}>{PICK_SOURCE_LABELS[choice.source]}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {canSearch ? (
            // a fieldset so every control of the chooser waits while a pick is saving
            <fieldset disabled={disabled} className="m-0 min-w-0 border-0 p-0">
              <CustomerChooser id="invoice-customer" label="หรือค้นหาลูกค้าอื่น" focusSearch={false} placeholder="พิมพ์ชื่อหรือเลขผู้เสียภาษี" showToast={showToast}
                onPick={(c) => onPick(c.id, 'LIST')} />
            </fieldset>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
