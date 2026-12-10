// The deal page's five tab bodies (drawings a-deal, a-deal-quote, a-deal-money, a-deal-ship; 2026-11-16) — layout
// only. Each slot is a panel the page has already built and gated, so every permission decision stays at one site
// (TicketDetailPage), unchanged from where the old tabs made it; these components only place the panels as drawn.

/** ภาพรวม (board RV1): under the one status card, two columns: orders + เอกสารของงาน | ความเคลื่อนไหวล่าสุด + ผู้ติดต่อ.
 * Below them, full width, the details the board leaves out but that stay reachable: ข้อมูลงาน, ผู้รับเหมาที่เสนอราคา and
 * the full ประวัติและบันทึก. On a phone the columns dissolve and `order` stacks the sections as the phone board does. */
export function DealOverviewTab({
  status = null, projectOrders = null, documents = null, recent = null, contacts = null,
  timeline, info, parties = null, contact = null, banner = null,
}) {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start">
      <div className="min-w-0 empty:hidden mobile:order-0 lg:col-span-2">{status}</div>
      {banner ? <div className="min-w-0 mobile:order-0 lg:col-span-2">{banner}</div> : null}
      <div className="flex min-w-0 flex-col gap-4 mobile:contents">
        <div className="min-w-0 empty:hidden mobile:order-1">{projectOrders}</div>
        <div className="min-w-0 empty:hidden mobile:order-2">{documents}</div>
      </div>
      <div className="flex min-w-0 flex-col gap-4 mobile:contents">
        <div className="min-w-0 empty:hidden mobile:order-4">{recent}</div>
        <div className="min-w-0 empty:hidden mobile:order-3">{contacts}</div>
      </div>
      {contact ? (
        <section className="flex min-w-0 flex-col gap-2 mobile:order-3 lg:col-span-2" aria-label="บันทึกการติดต่อ">
          <h2 className="m-0 px-1 text-sm font-bold text-text-secondary">บันทึกการติดต่อ</h2>
          <div className="flex gap-2 [&>*]:min-h-11 [&>*]:flex-1">{contact}</div>
        </section>
      ) : null}
      <section className="flex min-w-0 flex-col gap-4 mobile:order-5 lg:col-span-2" aria-label="รายละเอียดงาน" data-testid="deal-details-section">
        <h2 className="m-0 px-1 text-md font-extrabold mobile:hidden">รายละเอียดงาน</h2>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start">
          <div className="min-w-0">{timeline}</div>
          <div className="flex min-w-0 flex-col gap-4">
            <div className="min-w-0">{info}</div>
            <div className="min-w-0 empty:hidden">{parties}</div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** ใบเสนอราคา: the สั่งเพิ่ม entry (owner only), this deal's quotations (+ create), the latest quotation's lines, then the items and คำขอราคา. */
export function DealQuoteTab({
  addOn = null, orderQuotations = null, quotations, latestItems = null, items, pricingRequests = null,
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Desktop (drawing DealQuotes): สั่งเพิ่ม heads the list; on a phone it stays under the orders. */}
      {addOn ? <div className="flex justify-end mobile:order-1 mobile:block">{addOn}</div> : null}
      {orderQuotations}
      {quotations}
      <div className="empty:hidden mobile:order-2">{latestItems}</div>
      <div className="empty:hidden mobile:order-2">{items}</div>
      <div className="empty:hidden mobile:order-2">{pricingRequests}</div>
    </div>
  );
}

/** เงิน (board RV3): the one เงิน card (DealPaymentSection) with `expected` under it, and on a wide screen the
 * ใครทำอะไรกับสลิป table (`legend`) beside them. The close-lifecycle action ends the column. */
export function DealMoneyTab({
  orderSwitcher = null, projectTotals = null, payment = null, expected = null, closeActions = null, legend = null,
}) {
  // projectTotals (รวมโครงการ) replaces this order's own money, so the page never shows one order's figures as the project's.
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {orderSwitcher}
      {projectTotals ?? (
        <div className={`grid grid-cols-1 gap-4 lg:items-start ${legend ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]' : ''}`}>
          <div className="flex min-w-0 flex-col gap-4">
            {payment}
            {expected}
            {closeActions}
          </div>
          {legend ? <div className="min-w-0">{legend}</div> : null}
        </div>
      )}
    </div>
  );
}

/** ส่งของ: import tracking (read-only per factory) and delivery to the customer (DealFulfilmentPanel). */
export function DealShipTab({ orderSwitcher = null, fulfilment }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {orderSwitcher}
      {fulfilment}
    </div>
  );
}

/** ไฟล์: the order chips, the document register without its quotation list, one block per delivery round, then the other files.
 * On ทั้งโครงการ only `rounds` (each order's round files, stacked) shows. */
export function DealFilesTab({ orderSwitcher = null, register = null, rounds = null, attachments = null }) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {orderSwitcher}
      {register}
      {rounds}
      {attachments}
    </div>
  );
}
