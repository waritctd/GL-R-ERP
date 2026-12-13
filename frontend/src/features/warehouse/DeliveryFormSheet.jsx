/* Tokens only. Spec 0023 p4-5: ตามรอบรถ opens this form for one invoiced request. What sales gave reads at the top (contact,
 * phone, place with its map, the note); the warehouse picks the day, เช้า or บ่าย, the vehicle type and, if known, the driver.
 * The server files the request on the open trip of that day, slot and vehicle type (or opens one) and tells sales and the driver. */
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { Button, buttonVariants } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { cn } from '../../utils/cn.js';
import { mapHref } from './tripText.jsx';

// DeliveryTripDtos.SLOTS / VEHICLE_TYPES (V282 chk_delivery_trip_vehicle_type), in the order the warehouse picks from.
export const TRIP_SLOTS = ['เช้า', 'บ่าย'];
export const VEHICLE_TYPES = ['รถมอไซค์', 'รถกระบะ (บริษัท)', 'รถกระบะ (รถจ้าง)', 'รถ 6 ล้อ (ธรรมดา)', 'รถ 6 ล้อเฮี๊ยบ', 'รถ 10 ล้อ (ธรรมดา)', 'รถ 10 ล้อเฮี๊ยบ'];

const FIELD = 'min-h-12 w-full rounded-md border border-border-input bg-surface px-3 text-base md:min-h-10';
const LABEL = 'flex flex-col gap-1 text-sm font-bold';

const schema = z.object({
  deliveryDate: z.string().min(1, 'ระบุวันที่จัดส่ง'),
  timeSlot: z.enum(TRIP_SLOTS, { message: 'เลือกช่วงเวลา' }),
  vehicleType: z.enum(VEHICLE_TYPES, { message: 'เลือกประเภทรถ' }),
  driver: z.string().trim().max(120, 'ชื่อคนขับยาวเกิน 120 ตัวอักษร'),
  contactName: z.string().trim().max(200, 'ชื่อผู้ติดต่อยาวเกินไป'),
  contactPhone: z.string().trim().max(50, 'เบอร์โทรยาวเกินไป'),
  deliveryAddress: z.string().trim().max(1000, 'ที่อยู่ยาวเกินไป'),
  deliveryMapUrl: z.string().trim().max(500, 'ลิงก์แผนที่ยาวเกินไป'),
});

/** The driver field's line (spec 0023 p14): who gets the bell for the name typed, or that it counts as an outsourced driver. */
function DriverMatch({ name }) {
  const typed = name.trim();
  const match = useQuery({
    queryKey: queryKeys.deliveryDriverMatch(typed),
    queryFn: () => api.deliveryTrips.driverMatch(typed),
    enabled: typed.length >= 2,
    staleTime: 60_000,
  });
  if (typed.length < 2 || !match.data) return null;
  return match.data.name
    ? <small className="font-normal text-text-muted" data-testid="delivery-driver-match">จะแจ้งเตือน {match.data.name} ในระบบ</small>
    : <small className="font-normal text-text-muted" data-testid="delivery-driver-match">นับเป็นคนขับรถจ้าง ไม่มีการแจ้งเตือนในระบบ</small>;
}

/** What sales gave, read only. */
function Given({ label, children }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2 py-1.5 text-sm md:grid-cols-[8rem_minmax(0,1fr)]">
      <span className="text-text-muted">{label}</span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </div>
  );
}

/** `round`: a RoundItem of the warehouse list. `trip`: the open trip it is on, to prefill a change of plan. */
export function DeliveryFormSheet({ round, trip = null, today, pending, error, onSubmit, onClose }) {
  const { register, control, handleSubmit } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      deliveryDate: trip?.deliveryDate && trip.deliveryDate >= today ? trip.deliveryDate : round.plannedShipDate && round.plannedShipDate >= today ? round.plannedShipDate : '',
      timeSlot: TRIP_SLOTS.includes(trip?.timeSlot) ? trip.timeSlot : '',
      vehicleType: VEHICLE_TYPES.includes(trip?.vehicleType) ? trip.vehicleType : '',
      driver: trip?.driver ?? '',
      contactName: round.deliveryContacts?.[0]?.name ?? '',
      contactPhone: round.deliveryContacts?.[0]?.phone ?? '',
      deliveryAddress: round.deliveryAddress ?? '',
      deliveryMapUrl: round.deliveryMapUrl ?? '',
    },
  });
  const values = useWatch({ control });
  const blocked = !values.deliveryDate ? 'ระบุวันที่จัดส่ง' : !values.timeSlot ? 'เลือกช่วงเวลา เช้า หรือ บ่าย' : !values.vehicleType ? 'เลือกประเภทรถ' : null;
  const contacts = round.deliveryContacts ?? [];
  const map = mapHref({ deliveryMapUrl: values.deliveryMapUrl?.trim() || null, deliveryAddress: values.deliveryAddress?.trim() || null });
  const name = round.customerName || round.projectName || round.displayCode;

  return (
    <Modal
      title="ข้อมูลการจัดส่ง"
      subtitle={[name, round.invoiceNumber].filter(Boolean).join(' · ')}
      onClose={pending ? () => {} : onClose}
      testId="delivery-form"
      closeLabel="ปิด"
      footer={(
        <div className="flex w-full flex-col gap-1">
          {error ? <p role="alert" className="m-0 text-sm text-danger" data-testid="delivery-form-error">{error}</p> : null}
          <Button type="submit" form="delivery-form-fields" variant="primary" className="min-h-11 w-full" disabled={pending || Boolean(blocked)} data-testid="delivery-form-save">
            {pending ? 'กำลังบันทึก…' : 'บันทึกข้อมูลการจัดส่ง'}
          </Button>
          <small className="text-center text-xs text-text-muted">{blocked ?? 'ฝ่ายขายเจ้าของงานและคนขับ (ถ้าเป็นพนักงาน) จะได้รับการแจ้งเตือน'}</small>
        </div>
      )}
    >
      <SafeForm id="delivery-form-fields" className="flex flex-col gap-4" canSubmit={!blocked && !pending} onSubmit={handleSubmit((v) => onSubmit({ ...v, driver: v.driver.trim() || null }))}>
        <p className="m-0 text-xs text-text-muted">ข้อมูลที่ฝ่ายขายกรอกไว้อยู่ด้านล่าง แก้ได้ถ้าไม่ตรงกับที่ลูกค้าแจ้ง การแก้จะบันทึกลงคำขอส่งของและลงประวัติ</p>
        <section className="flex flex-col gap-3 rounded-md border border-border bg-surface-subtle px-3 py-3" aria-label="ข้อมูลจากฝ่ายขาย" data-testid="delivery-form-given">
          <label className={LABEL}>
            ชื่อผู้ติดต่อ
            <input className={FIELD} maxLength={200} data-testid="delivery-contact-name" {...register('contactName')} />
          </label>
          <label className={LABEL}>
            เบอร์โทร
            <input className={FIELD} type="tel" inputMode="tel" maxLength={50} data-testid="delivery-contact-phone" {...register('contactPhone')} />
          </label>
          {contacts.length > 1 ? (
            <small className="font-normal text-text-muted">ผู้ติดต่อคนอื่นที่ฝ่ายขายใส่ไว้: {contacts.slice(1).map((c) => [c.name, c.phone].filter(Boolean).join(' ')).join(', ')}</small>
          ) : null}
          <label className={LABEL}>
            สถานที่ส่ง
            <textarea className={cn(FIELD, 'min-h-20 py-2')} rows={3} maxLength={1000} placeholder="ยังไม่ระบุที่ส่ง" data-testid="delivery-address" {...register('deliveryAddress')} />
          </label>
          <label className={LABEL}>
            ลิงก์แผนที่ <span className="font-normal text-text-muted">ไม่บังคับ</span>
            <input className={FIELD} type="url" inputMode="url" maxLength={500} placeholder="https://maps.google.com/…" data-testid="delivery-map-url" {...register('deliveryMapUrl')} />
          </label>
          {map ? (
            <a href={map} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: 'secondary' }), 'min-h-11 gap-2 md:min-h-8')} data-testid="delivery-form-map">
              <Icon name="mapPin" size={16} />เปิด Google Maps
            </a>
          ) : null}
          <Given label="หมายเหตุจากฝ่ายขาย">{round.note || '—'}</Given>
        </section>

        <label className={LABEL} htmlFor="delivery-date">
          วันที่จัดส่ง
          <Controller name="deliveryDate" control={control} render={({ field }) => <ThaiDateInput id="delivery-date" {...field} min={today} />} />
        </label>

        <fieldset className="m-0 flex flex-col gap-1 border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-bold">ช่วงเวลา</legend>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="ช่วงเวลา">
            {TRIP_SLOTS.map((slot) => (
              <label key={slot} className={cn('flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-border-input px-3 text-base font-semibold md:min-h-10',
                values.timeSlot === slot && 'border-primary bg-primary-bg text-primary')} data-testid={`delivery-slot-${slot}`}>
                <input type="radio" value={slot} className="sr-only" {...register('timeSlot')} />{slot}
              </label>
            ))}
          </div>
        </fieldset>

        <label className={LABEL}>
          ประเภทรถ
          <select className={FIELD} data-testid="delivery-vehicle" {...register('vehicleType')}>
            <option value="">เลือกประเภทรถ</option>
            {VEHICLE_TYPES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>

        <label className={LABEL}>
          <span>คนขับ <span className="font-normal text-text-muted">ไม่บังคับ · พิมพ์ชื่อพนักงานเพื่อแจ้งเตือน หรือชื่อคนขับรถจ้าง</span></span>
          <input className={FIELD} maxLength={120} placeholder="เช่น คุณสมชาย" data-testid="delivery-driver" {...register('driver')} />
          <DriverMatch name={values.driver ?? ''} />
        </label>
      </SafeForm>
    </Modal>
  );
}
