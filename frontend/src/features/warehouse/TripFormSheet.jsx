/* Tokens only. Create or edit one trip (canvas WH3): the date required, the rest optional. Spec 0023: เช้า or บ่าย, the
 * vehicle type and the driver as on the delivery form; สายส่ง stays for the trips that had one, optional. */
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '../../components/common/Button.jsx';
import { Modal } from '../../components/common/Modal.jsx';
import { SafeForm } from '../../components/common/SafeForm.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';
import { cn } from '../../utils/cn.js';
import { TRIP_SLOTS, VEHICLE_TYPES } from './DeliveryFormSheet.jsx';
import { RoundText } from './tripText.jsx';

const FIELD = 'min-h-12 w-full rounded-md border border-border-input bg-surface px-3 text-base';
const OPTIONAL = [
  ['driver', 'คนขับ', 'พิมพ์ชื่อพนักงานเพื่อแจ้งเตือน หรือชื่อคนขับรถจ้าง', 120],
  ['route', 'สายส่ง', 'เช่น สายบางนา–สมุทรปราการ', 120],
  ['vehicle', 'ทะเบียนรถหรือรายละเอียดรถ', 'เช่น 1กข 1234', 120],
  ['note', 'หมายเหตุถึงฝ่ายขาย', 'เช่น โทรแจ้งลูกค้าก่อนถึง 30 นาที', 500],
];

const schema = z.object({
  deliveryDate: z.string().min(1, 'ระบุวันที่ส่ง'),
  route: z.string(),
  timeSlot: z.string(),
  vehicleType: z.string(),
  driver: z.string(),
  vehicle: z.string(),
  note: z.string(),
  roundIds: z.array(z.number()),
});

export function TripFormSheet({ trip, today, routes = [], waiting, initialIds, pending, error, onSubmit, onClose }) {
  const { register, control, handleSubmit, setValue, watch } = useForm({
    resolver: zodResolver(schema),
    defaultValues: {
      deliveryDate: trip?.deliveryDate ?? '', route: trip?.route ?? '', timeSlot: trip?.timeSlot ?? '', vehicleType: trip?.vehicleType ?? '',
      driver: trip?.driver ?? '', vehicle: trip?.vehicle ?? '', note: trip?.note ?? '', roundIds: initialIds,
    },
  });
  const values = watch();
  const ids = values.roundIds;
  const planned = trip?.rounds.filter((r) => r.state === 'PLANNED') ?? [];
  const choices = [...planned, ...waiting];
  const blocked = !values.deliveryDate ? 'ระบุวันที่ส่ง' : !trip && !ids.length ? 'เลือกออเดอร์อย่างน้อย 1 รายการ' : null;
  // An older trip may carry a free-text slot: it stays offered until another is picked.
  const slots = trip?.timeSlot && !TRIP_SLOTS.includes(trip.timeSlot) ? [...TRIP_SLOTS, trip.timeSlot] : TRIP_SLOTS;
  const toggle = (id) => setValue('roundIds', ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  return (
    <Modal
      title={trip ? 'แก้ไขรอบรถ' : 'สร้างรอบรถ'}
      onClose={pending ? () => {} : onClose}
      testId="trip-form"
      footer={(
        <div className="flex w-full flex-col gap-1">
          {error ? <p role="alert" className="m-0 text-sm text-danger">{error}</p> : null}
          <Button type="submit" form="trip-form-fields" variant="primary" className="w-full" disabled={pending || Boolean(blocked)}>
            {pending ? 'กำลังบันทึก…' : trip ? 'บันทึกการแก้ไข' : 'สร้างรอบรถและแจ้งฝ่ายขาย'}
          </Button>
          <small className="text-center text-xs text-text-muted">{blocked ?? (trip
            ? 'ฝ่ายขายเจ้าของออเดอร์จะได้รับการแจ้งเตือนและอีเมล'
            : `ฝ่ายขายเจ้าของออเดอร์ทั้ง ${ids.length} ออเดอร์จะได้รับการแจ้งเตือนและอีเมล วันส่งและรอบรถ`)}</small>
        </div>
      )}
    >
      <SafeForm
        id="trip-form-fields"
        className="flex flex-col gap-4"
        canSubmit={!blocked && !pending}
        onSubmit={handleSubmit(onSubmit)}
      >
        <label className="flex flex-col gap-1 text-sm font-bold" htmlFor="trip-date">
          วันที่ส่ง
          <Controller
            name="deliveryDate"
            control={control}
            render={({ field }) => <ThaiDateInput id="trip-date" {...field} min={trip && trip.deliveryDate < today ? trip.deliveryDate : today} />}
          />
        </label>
        <fieldset className="m-0 flex flex-col border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-bold">ช่วงเวลา <span className="font-normal text-text-muted">ไม่บังคับ</span></legend>
          <div className="flex flex-wrap gap-2" role="group" aria-label="ช่วงเวลา">
            {slots.map((slot) => (
              <Button key={slot} type="button" variant="secondary" aria-pressed={values.timeSlot === slot}
                className={cn('min-h-11 flex-1', values.timeSlot === slot && 'border-primary bg-primary-bg text-primary')}
                onClick={() => setValue('timeSlot', values.timeSlot === slot ? '' : slot)}>
                {slot}
              </Button>
            ))}
          </div>
        </fieldset>
        <label className="flex flex-col gap-1 text-sm font-bold">
          <span>ประเภทรถ <span className="font-normal text-text-muted">ไม่บังคับ</span></span>
          <select className={FIELD} data-testid="trip-vehicle-type" {...register('vehicleType')}>
            <option value="">ไม่ระบุ</option>
            {VEHICLE_TYPES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
        {OPTIONAL.map(([key, label, placeholder, max]) => (
          <div key={key} className="flex flex-col gap-2">
            <label className="flex flex-col gap-1 text-sm font-bold">
              <span>{label} <span className="font-normal text-text-muted">ไม่บังคับ</span></span>
              {key === 'note'
                ? <textarea rows={3} className={`${FIELD} py-2`} maxLength={max} placeholder={placeholder} {...register(key)} />
                : <input className={FIELD} maxLength={max} placeholder={placeholder} {...register(key)} />}
            </label>
            {key === 'route' && routes.length ? (
              <span className="flex flex-wrap gap-2" role="group" aria-label="สายที่เคยใช้">
                <small className="w-full text-xs text-text-muted" aria-hidden="true">สายที่เคยใช้</small>
                {routes.map((route) => (
                  <Button key={route} type="button" variant="secondary" aria-pressed={values.route === route} className={values.route === route ? 'border-primary bg-primary-bg text-primary' : ''} onClick={() => setValue('route', route)}>
                    {route}
                  </Button>
                ))}
              </span>
            ) : null}
          </div>
        ))}
        <fieldset className="m-0 flex flex-col border-0 p-0">
          <legend className="mb-1 p-0 text-sm font-bold">ออเดอร์ในรอบรถนี้ {ids.length} ออเดอร์</legend>
          <ul className="m-0 list-none divide-y divide-border-subtle overflow-hidden rounded-md border border-border p-0">
            {choices.map((r) => (
              <li key={r.roundId}>
                <label className="flex min-h-14 cursor-pointer items-start gap-3 px-3 py-2">
                  <input type="checkbox" className="mt-1 size-5 shrink-0 accent-primary" checked={ids.includes(r.roundId)} onChange={() => toggle(r.roundId)} />
                  <RoundText round={r} />
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      </SafeForm>
    </Modal>
  );
}
