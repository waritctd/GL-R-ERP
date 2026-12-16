import { baseContribution, countsTowardBase, isUnlinkedReceipt } from './commissionRecord.js';

// Shared by the approval board (desktop and tablet) and its phone view (ApprovalBoardPhone.jsx).
export const STAGES = [
  { status: 'SUBMITTED', label: 'รอผู้จัดการ', dot: 'bg-warning-border' },
  { status: 'MANAGER_APPROVED', label: 'รอ CEO', dot: 'bg-info' },
  { status: 'APPROVED', label: 'อนุมัติแล้ว · พร้อมเข้า Payroll', dot: 'bg-success' },
];
export const CHIPS = [
  { key: 'all', label: 'ทั้งหมด' },
  { key: 'SUBMITTED', label: 'รอผู้จัดการ' },
  { key: 'MANAGER_APPROVED', label: 'รอ CEO' },
  { key: 'APPROVED', label: 'อนุมัติแล้ว' },
  { key: 'REJECTED', label: 'ไม่อนุมัติ' },
  { key: 'UNLINKED', label: 'ยังไม่ผูกงาน' },
];
export const COUNTED = STAGES.map((stage) => stage.status);

export function shiftMonth(yearMonth, delta) {
  const [year, month] = yearMonth.split('-').map(Number);
  const index = year * 12 + (month - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}
export const baseOf = (record) => (countsTowardBase(record) ? baseContribution(record) : 0);

// The round's rows under one chip. ยังไม่ผูกงาน is a view across statuses: receipt lines still waiting for their งาน.
// Like REJECTED it only shows when it has rows.
export function rowsForChip(key, counted, rejected) {
  if (key === 'REJECTED') return rejected;
  if (key === 'UNLINKED') return counted.filter(isUnlinkedReceipt);
  return counted.filter((r) => key === 'all' || r.status === key);
}
export const chipHidden = (key, count) => (key === 'REJECTED' || key === 'UNLINKED') && count === 0;
