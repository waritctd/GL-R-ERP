import { baseContribution, countsTowardBase } from './commissionRecord.js';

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
];
export const COUNTED = STAGES.map((stage) => stage.status);

export function shiftMonth(yearMonth, delta) {
  const [year, month] = yearMonth.split('-').map(Number);
  const index = year * 12 + (month - 1) + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
}
export const baseOf = (record) => (countsTowardBase(record) ? baseContribution(record) : 0);
