import { useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { FormField, fieldErrorId } from '../../components/common/FormField.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { FormGrid, formGridSpan2 } from '../../components/common/Layout.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { divisions, statuses } from '../../data/referenceData.js';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { ThaiDateController } from '../../components/common/ThaiDateInput.jsx';
import { uniqueOptions } from './employeeOptions.js';

const employeeFormSchema = z.object({
  nameTh: z.string().min(1, 'กรุณาระบุชื่อ-นามสกุล'),
  nameEn: z.string(),
  nickName: z.string(),
  email: z.string().min(1, 'กรุณาระบุอีเมล').pipe(z.email('รูปแบบอีเมลไม่ถูกต้อง')),
  phone: z.string().min(1, 'กรุณาระบุเบอร์โทร'),
  divisionId: z.string(),
  departmentTh: z.string(),
  positionTh: z.string(),
  level: z.string(),
  salary: z.union([z.string(), z.number()]),
  directorRemuneration: z.union([z.string(), z.number()]),
  // Standing withholding-tax override (V88). Blank string = "compute automatically" (sent as null); a typed
  // value (including 0) is a fixed override.
  withholdingTaxOverride: z.union([z.string(), z.number()]),
  statusId: z.string(),
  hireDate: z.string(),
  // Blank would null the stored location (EmployeeRepository), so require it.
  locationTh: z.string().trim().min(1, 'กรุณาระบุสถานที่ทำงาน'),
  address: z.string(),
  emergencyName: z.string(),
  emergencyPhone: z.string(),
  badge: z.string(),
});

/** An employee with no card carries a generated `BC-<millis>` placeholder, which is not a card number. */
const cardNumber = (badge) => (/^BC-\d+$/.test(badge || '') ? '' : badge || '');

/** H04: on a phone the fields sit in titled cards; wider screens keep the one flat grid. */
function Group({ title, phone, children }) {
  if (!phone) return children;
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
      <legend className="mb-1 px-1 text-sm font-bold text-text-secondary">{title}</legend>
      <div className="grid gap-3 rounded-md border border-solid border-border bg-surface px-4 py-3.5">{children}</div>
    </fieldset>
  );
}

export function EmployeeFormModal({ employee, employees = [], onClose, onSubmit }) {
  const divisionOptions = useMemo(() => {
    const existing = uniqueOptions(employees, 'divisionId', 'divisionTh');
    const known = divisions.map((division) => ({ value: division.id, label: division.th }));
    const merged = new Map([...known, ...existing].map((option) => [option.value, option]));
    if (employee?.divisionId && !merged.has(employee.divisionId)) {
      merged.set(employee.divisionId, { value: employee.divisionId, label: employee.divisionTh || employee.divisionId });
    }
    return [...merged.values()];
  }, [employee, employees]);
  const isMobile = useIsMobile();
  const defaultDivision = employee?.divisionId || divisionOptions[0]?.value || '';

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(employeeFormSchema),
    defaultValues: {
      nameTh: employee?.nameTh || '',
      nameEn: employee?.nameEn || '',
      nickName: employee?.nickName || '',
      email: employee?.email || '',
      phone: employee?.phone || '',
      divisionId: defaultDivision,
      departmentTh: employee?.departmentTh || '',
      positionTh: employee?.positionTh || 'เจ้าหน้าที่',
      level: employee?.level || 'O2',
      salary: employee?.salary || '',
      directorRemuneration: employee?.directorRemuneration || '',
      // `?? ''` not `|| ''`: a stored 0 is a real override (withhold nothing) and must show as "0", only
      // null/undefined means "no override" -> blank.
      withholdingTaxOverride: employee?.withholdingTaxOverride ?? '',
      statusId: employee?.statusId || 'ACT',
      hireDate: employee?.hireDate || '',
      locationTh: employee?.locationTh || 'สำนักงานใหญ่ กรุงเทพฯ',
      address: employee?.currentAddress?.line1 || '',
      emergencyName: employee?.emergencyContact?.name || '',
      emergencyPhone: employee?.emergencyContact?.phone || '',
      badge: cardNumber(employee?.badge),
    },
    mode: 'onChange',
    reValidateMode: 'onChange',
  });

  const formDivisionId = useWatch({ control, name: 'divisionId' });
  const departmentOptions = useMemo(() => uniqueOptions(
    employees.filter((item) => !formDivisionId || item.divisionId === formDivisionId),
    'departmentTh',
    'departmentTh',
  ), [employees, formDivisionId]);

  function submit({ badge: typedBadge, ...values }) {
    const division = divisionOptions.find((item) => item.value === values.divisionId);
    const badge = typedBadge.trim();
    onSubmit({
      ...values,
      // Sent only when changed, so an untouched form can never rewrite or clear a card.
      ...(badge === cardNumber(employee?.badge) ? {} : { badge }),
      divisionTh: division?.label,
      salary: Number(values.salary || 0),
      directorRemuneration: Number(values.directorRemuneration || 0),
      // Blank -> null ("compute automatically"). A typed value (including 0) is a fixed override. Deliberately NOT
      // `Number(x || 0)` like the fields above: that would turn a cleared field into a 0 override (force "withhold
      // nothing") instead of restoring automatic computation.
      withholdingTaxOverride:
        values.withholdingTaxOverride === '' || values.withholdingTaxOverride == null
          ? null
          : Number(values.withholdingTaxOverride),
    });
  }

  return (
    <Modal
      title={employee ? 'แก้ไขข้อมูลพนักงาน' : 'เพิ่มพนักงาน'}
      subtitle={[employee ? employee.code : 'Employee database', isMobile ? 'ช่องที่มี * ต้องกรอก' : null].filter(Boolean).join(' · ')}
      onClose={onClose}
      footer={(
        <>
          <Button variant="secondary" type="button" onClick={onClose}>ยกเลิก</Button>
          <Button type="submit" form="employee-form">
            <Icon name="check" />
            บันทึก
          </Button>
        </>
      )}
    >
      <SafeForm id="employee-form" onSubmit={handleSubmit(submit)} noValidate>
        <FormGrid>
          <Group title="ข้อมูลทั่วไป" phone={isMobile}>
          <FormField label="ชื่อ-นามสกุล" htmlFor="employee-nameTh" error={errors.nameTh?.message} required>
            <input
              id="employee-nameTh"
              {...register('nameTh')}
              aria-invalid={Boolean(errors.nameTh)}
              aria-describedby={errors.nameTh ? fieldErrorId('employee-nameTh') : undefined}
              required
            />
          </FormField>
          <FormField label="Name" htmlFor="employee-nameEn">
            <input id="employee-nameEn" {...register('nameEn')} />
          </FormField>
          <FormField label="ชื่อเล่น" htmlFor="employee-nickName">
            <input id="employee-nickName" {...register('nickName')} />
          </FormField>
          <FormField label="อีเมล" htmlFor="employee-email" error={errors.email?.message} required>
            <input
              id="employee-email"
              type="email"
              {...register('email')}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? fieldErrorId('employee-email') : undefined}
              required
            />
          </FormField>
          <FormField label="เบอร์โทร" htmlFor="employee-phone" error={errors.phone?.message} required>
            <input
              id="employee-phone"
              {...register('phone')}
              aria-invalid={Boolean(errors.phone)}
              aria-describedby={errors.phone ? fieldErrorId('employee-phone') : undefined}
              required
            />
          </FormField>
          </Group>
          <Group title="ตำแหน่งงาน" phone={isMobile}>
          <FormField label="ฝ่าย" htmlFor="employee-divisionId">
            <select id="employee-divisionId" {...register('divisionId', { onChange: () => setValue('departmentTh', '') })}>
              {divisionOptions.map((division) => <option key={division.value} value={division.value}>{division.label}</option>)}
            </select>
          </FormField>
          <FormField label="แผนก" htmlFor="employee-departmentTh">
            <input id="employee-departmentTh" list="department-options" {...register('departmentTh')} />
            <datalist id="department-options">
              {departmentOptions.map((department) => <option key={department.value} value={department.value}>{department.label}</option>)}
            </datalist>
          </FormField>
          <FormField label="ตำแหน่ง" htmlFor="employee-positionTh">
            <input id="employee-positionTh" {...register('positionTh')} />
          </FormField>
          <FormField label="ระดับ" htmlFor="employee-level">
            <input id="employee-level" {...register('level')} />
          </FormField>
          <FormField label="สถานะ" htmlFor="employee-statusId">
            <select id="employee-statusId" {...register('statusId')}>
              {statuses.map((status) => <option key={status.id} value={status.id}>{status.th}</option>)}
            </select>
          </FormField>
          <FormField label="วันที่เริ่มงาน" htmlFor="employee-hireDate">
            <ThaiDateController id="employee-hireDate" control={control} name="hireDate" />
          </FormField>
          <div className={formGridSpan2}>
            <FormField
              label="รหัสบัตรสแกนเวลา"
              htmlFor="employee-badge"
              hint="เลขบัตรที่เครื่องสแกนส่งมา ดูได้ที่หน้าเวลาทำงาน ห้ามซ้ำกับคนอื่น บันทึกแล้ว เวลาที่ค้างของบัตรนี้จะเข้าตารางของพนักงานคนนี้"
            >
              <input id="employee-badge" maxLength={20} autoComplete="off" {...register('badge')} />
            </FormField>
          </div>
          </Group>
          <Group title="ค่าตอบแทนและภาษี" phone={isMobile}>
          <FormField label="เงินเดือน" htmlFor="employee-salary">
            <input id="employee-salary" type="number" {...register('salary')} />
          </FormField>
          <FormField label="ค่าตอบแทนกรรมการ" htmlFor="employee-directorRemuneration">
            <input id="employee-directorRemuneration" type="number" min="0" step="0.01" {...register('directorRemuneration')} />
          </FormField>
          <FormField
            label="ภาษีหัก ณ ที่จ่าย (กำหนดเอง)"
            htmlFor="employee-withholdingTaxOverride"
            hint="เว้นว่าง = คำนวณอัตโนมัติ"
          >
            <input
              id="employee-withholdingTaxOverride"
              type="number"
              min="0"
              step="0.01"
              {...register('withholdingTaxOverride')}
            />
          </FormField>
          </Group>
          <Group title="ที่อยู่และผู้ติดต่อฉุกเฉิน" phone={isMobile}>
          <FormField label="สถานที่ทำงาน" htmlFor="employee-locationTh" error={errors.locationTh?.message} required>
            <input id="employee-locationTh" {...register('locationTh')} />
          </FormField>
          <div className={formGridSpan2}>
            <FormField label="ที่อยู่ปัจจุบัน" htmlFor="employee-address">
              <textarea id="employee-address" rows="2" {...register('address')} />
            </FormField>
          </div>
          <FormField label="ผู้ติดต่อฉุกเฉิน" htmlFor="employee-emergencyName">
            <input id="employee-emergencyName" {...register('emergencyName')} />
          </FormField>
          <FormField label="เบอร์ฉุกเฉิน" htmlFor="employee-emergencyPhone">
            <input id="employee-emergencyPhone" {...register('emergencyPhone')} />
          </FormField>
          </Group>
        </FormGrid>
      </SafeForm>
    </Modal>
  );
}
