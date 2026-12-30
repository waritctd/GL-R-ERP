/** Words for reversing a payment (drawing UP1). The codes are PaymentReversalService's. */
export const REVERSAL_REASONS = {
  RECORDED_WRONG_JOB: 'บันทึกผิดงาน',
  WRONG_AMOUNT: 'ยอดผิด',
  MONEY_NOT_RECEIVED: 'เงินไม่เข้า',
  OTHER: 'อื่น ๆ',
};

const PAYMENT_STATUS_WORDS = {
  FULLY_PAID: 'ชำระครบแล้ว',
  AWAITING_FINAL_PAYMENT: 'รอชำระส่วนที่เหลือ',
  DEPOSIT_PAID: 'รอชำระส่วนที่เหลือ',
  DEPOSIT_NOTICE_ISSUED: 'รอมัดจำ',
  CUSTOMER_CONFIRMED: 'ยังไม่ได้รับเงิน',
};

export const hasPaymentStatusWords = (status) => status in PAYMENT_STATUS_WORDS;
export const paymentStatusWords = (status) => PAYMENT_STATUS_WORDS[status] ?? status ?? '-';

export const figure = (value) => Number(value ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const baht = (value) => `${figure(value)} บาท`;
