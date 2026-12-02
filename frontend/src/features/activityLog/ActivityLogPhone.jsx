import { useEffect, useState } from 'react';
import { Button } from '../../components/common/Button.jsx';
import { PHONE_BTN, PhoneCard, PhoneChips, PhonePill, PhoneRow, PhoneSection, PhoneStack } from '../../components/common/phone.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { ThaiDateInput } from '../../components/common/ThaiDateInput.jsx';

// Phone (≤720px) of the activity log: board H32. The page owns the queries and turns each tab's rows into
// `items` ({ key, title, lines, pill: { tone, label } }); this only draws them.

const FIRST = 6;
const STEP = 25;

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
      <PhoneSection title={heading} meta={`${items.length} รายการ`}>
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
    </PhoneStack>
  );
}
