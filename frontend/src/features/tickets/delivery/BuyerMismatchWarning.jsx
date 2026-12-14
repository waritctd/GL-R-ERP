/** The server read another buyer off the attached PDF (spec 0014, AC-9). A warning only: nothing is blocked or stored. */
export function BuyerMismatchWarning({ mismatch }) {
  if (!mismatch) return null;
  const line = (name, taxId) => [name || 'อ่านชื่อไม่ได้', taxId ? `เลขผู้เสียภาษี ${taxId}` : null].filter(Boolean).join(' · ');
  return (
    <div role="alert" className="w-full rounded-md bg-warning-bg px-3 py-2 text-left text-sm text-warning [overflow-wrap:anywhere]" data-testid="invoice-buyer-mismatch">
      <b className="block">ชื่อผู้ซื้อในไฟล์ PDF ไม่ตรงกับลูกค้าของคำขอนี้ กรุณาตรวจใบกำกับ</b>
      <span className="block">ในไฟล์: {line(mismatch.pdfName, mismatch.pdfTaxId)}</span>
      <span className="block">ของคำขอนี้: {line(mismatch.roundName, mismatch.roundTaxId)}</span>
    </div>
  );
}
