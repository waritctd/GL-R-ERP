import { FormField } from '../../components/common/FormField.jsx';
import { cn } from '../../utils/cn.js';

// The two way choices of spec 0038, shared by the slip dialog and the new customer form it opens.

export const HEAD_OFFICE = 'สำนักงานใหญ่';
export const ADDRESS_MODES = [['TYPE', 'พิมพ์ที่อยู่'], ['FILE', 'แนบไฟล์ที่อยู่']];
const BRANCH_TYPES = [['HEAD', HEAD_OFFICE], ['BRANCH', 'สาขา']];

/** A two way choice as two big buttons. */
export function Segmented({ label, options, value, onChange, invalid = false, disabledKey }) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 gap-2">
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} disabled={disabledKey === key} onClick={() => onChange(key)}
          className={cn('min-h-11 cursor-pointer rounded-md border border-solid px-3 py-2 text-sm font-bold disabled:cursor-default disabled:opacity-55',
            value === key ? 'border-primary bg-primary-bg text-primary ring-1 ring-primary' : cn('bg-surface text-text', invalid ? 'border-danger' : 'border-border-input'))}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** สำนักงานใหญ่ or a 5 digit branch code (AC-5). */
export function BranchFields({ idPrefix, branchType, branchCode, onChange }) {
  return (
    <>
      <span className="text-sm font-bold text-text">สถานประกอบการ <span className="text-danger">*</span></span>
      <Segmented label="สถานประกอบการ" options={BRANCH_TYPES} value={branchType}
        onChange={(next) => onChange({ branchType: next, branchCode })} />
      {branchType === 'BRANCH' ? (
        <FormField label="รหัสสาขา (5 หลัก)" htmlFor={`${idPrefix}-branch`} required>
          <input id={`${idPrefix}-branch`} inputMode="numeric" maxLength={5} value={branchCode}
            onChange={(e) => onChange({ branchType, branchCode: e.target.value.replace(/\D/g, '') })} />
        </FormField>
      ) : null}
    </>
  );
}
