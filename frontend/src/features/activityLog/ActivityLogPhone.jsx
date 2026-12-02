import { useEffect, useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { PHONE_BTN, PhoneCard, PhoneChips, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';

// Phone (≤720px) of the activity log: board H32. The page owns the queries and turns each tab's rows into
// `items` ({ key, title, lines, pill: { tone, label } }); this only draws them.

const FIRST = 6;
const STEP = 25;

// H32 "มุมมองอื่น": what the other tabs hold, so the person knows before switching.
const OTHER_VIEWS = [
  ['summary', 'สรุป', 'พนักงาน · จำนวนการใช้งาน · เข้าใช้ครั้งแรก · ล่าสุด'],
  ['requests', 'คำขอทั้งหมด', 'เวลา · พนักงาน · วิธี · ปลายทาง · ผล'],
  ['system', 'ระบบและข้อผิดพลาด', 'เวลา · งานเบื้องหลัง/ข้อความระบบ · ระดับ · ที่มา · รายละเอียด · ใช้เวลา'],
];

export function ActivityLogPhone({ tabs, tab, onTab, from, to, onFrom, onTo, items, heading, loading, error, onRetry, emptyMessage }) {
  const [shown, setShown] = useState(FIRST);
  useEffect(() => setShown(FIRST), [tab, from, to]);
  const visible = items.slice(0, shown);
  return (
    <PhoneStack>
      <PhoneHeader title="บันทึกการใช้งานระบบ" back={{ to: '/menu', label: 'เมนู' }} />
      <div className="grid gap-2">
        <p className="m-0 text-sm text-text-muted">ดูว่าใครเข้าใช้ระบบ และใครยื่นหรืออนุมัติอะไรบ้าง</p>
        <div className="flex gap-2">
          <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-bold text-text-secondary">ตั้งแต่วันที่<ThaiDateInput value={from} max={to} onChange={(event) => onFrom(event.target.value)} /></label>
          <label className="grid min-w-0 flex-1 gap-1.5 text-sm font-bold text-text-secondary">ถึงวันที่<ThaiDateInput value={to} min={from} onChange={(event) => onTo(event.target.value)} /></label>
        </div>
      </div>
      <PhoneChips label="มุมมองบันทึกการใช้งาน" items={tabs} value={tab} onChange={onTab} className="[&>*]:flex-[1_1_calc(50%-0.25rem)] [&>*]:justify-center" />
      <PhoneSection title={heading} meta={tab === 'actions' && items.length > visible.length ? `${visible.length} รายการล่าสุด` : `${items.length} รายการ`}>
        <PhoneCard>
          {loading ? <div className="px-4 py-3.5 text-sm text-text-muted">กำลังโหลด…</div> : null}
          {error ? <div className="grid gap-2 px-4 py-3.5 text-sm text-danger">โหลดบันทึกการใช้งานไม่สำเร็จ<Button type="button" variant="secondary" onClick={onRetry}>ลองใหม่</Button></div> : null}
          {!loading && !error && !items.length ? <div className="px-4 py-3.5 text-sm text-text-muted">{emptyMessage}</div> : null}
          {visible.map((item) => (
            <PhoneRow
              key={item.key}
              align="start"
              title={item.title}
              lines={item.lines}
              trailing={item.pill ? <PhonePill tone={item.pill.tone}>{item.pill.label}</PhonePill> : null}
            />
          ))}
        </PhoneCard>
        {items.length > shown ? <Button type="button" variant="secondary" className={PHONE_BTN} onClick={() => setShown(shown + STEP)}>แสดงเพิ่ม</Button> : null}
      </PhoneSection>
      {tab === 'actions' ? (
        <PhoneSection title="มุมมองอื่น" meta="แตะแท็บด้านบนเพื่อสลับ">
          <PhoneCard>
            {OTHER_VIEWS.map(([id, label, columns]) => <PhoneRow key={id} title={label} lines={[columns]} />)}
          </PhoneCard>
          <p className="m-0 px-1 text-sm text-text-muted">ถ้าไม่มีรายการในช่วงเวลานี้ จะขึ้นว่า “ไม่มีการดำเนินการในช่วงเวลานี้”</p>
        </PhoneSection>
      ) : null}
    </PhoneStack>
  );
}
