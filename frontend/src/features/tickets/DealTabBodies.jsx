// The deal page's five tab bodies (drawings a-deal, a-deal-quote, a-deal-money, a-deal-ship; 2026-11-16) — layout
// only. Each slot is a panel the page has already built and gated, so every permission decision stays at one site
// (TicketDetailPage), unchanged from where the old tabs made it; these components only place the panels as drawn.

/** ภาพรวม: the merged timeline beside ออเดอร์ในโครงการนี้ (when there is more than one order, or an add-on may be opened), ข้อมูลงาน and the bidding contractors, under the one status card. */
export function DealOverviewTab({ status = null, timeline, projectOrders = null, info, parties = null, contact = null, banner = null }) {
  // On a phone (M05) the right column dissolves and `order` puts the timeline after the facts and the contact buttons.
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:items-start">
      {/* The one status card (U1), then, on desktop (drawing DealOverview), the orders table: both span the columns. */}
      <div className="min-w-0 empty:hidden mobile:order-0 lg:col-span-2">{status}</div>
      <div className="min-w-0 empty:hidden mobile:order-1 lg:col-span-2">{projectOrders}</div>
      <div className="min-w-0 mobile:order-5">{timeline}</div>
      <div className="flex min-w-0 flex-col gap-4 mobile:contents">
        {banner ? <div className="min-w-0 mobile:order-0">{banner}</div> : null}
        <div className="min-w-0 mobile:order-2">{info}</div>
        <div className="min-w-0 empty:hidden mobile:order-3">{parties}</div>
        {contact ? (
          <section className="flex min-w-0 flex-col gap-2 mobile:order-4" aria-label="บันทึกการติดต่อ">
            <h2 className="m-0 px-1 text-sm font-bold text-text-secondary">บันทึกการติดต่อ</h2>
            <div className="flex gap-2 [&>*]:min-h-11 [&>*]:flex-1">{contact}</div>
          </section>
        ) : null}
      </div>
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

/** เงิน: the KPI tiles + รับแล้ว / เอกสาร (DealPaymentSection), then เงินที่คาดว่าจะเข้า and the close-lifecycle action. */
export function DealMoneyTab({
  orderSwitcher = null, projectTotals = null, payment = null, expected = null, closeActions = null,
}) {
  // projectTotals (รวมโครงการ) replaces this order's own money, so the page never shows one order's figures as the project's.
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {orderSwitcher}
      {projectTotals ?? (
        <>
          {payment}
          {expected}
          {closeActions}
        </>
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
