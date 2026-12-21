import { StatusBadge } from '../../../components/common/StatusBadge.jsx';
import { formatMoney } from '../../../utils/format.js';
import { Bars, InsightPanel, InsightTable, Pad, Pairs, Small, Td } from './insightParts.jsx';
import { CustomerList } from './insightMonth.jsx';
import { isNum, ml, num, quarterOf, rangeText, signed } from './insightFormat.js';

const range = (K) => (rangeText(K) ? <span>{rangeText(K)}</span> : null);

export function Sales({ K }) {
  const sorted = K.reps.slice().sort((a, b) => b.rev - a.rev);
  const q = quarterOf(K);
  return (
    <>
      <InsightPanel id="sales-table" title="ยอดขายตามพนักงานขาย" side={range(K)} foot="ความแกว่ง = ส่วนเบี่ยงเบนของรายรับรายเดือนหารค่าเฉลี่ย">
        <InsightTable cols={[['พนักงานขาย'], ['รายรับ 12 เดือน', true], ['สัดส่วน', true], ...(q ? [[q.prev_label, true], [q.label, true], ['เปลี่ยนแปลง', true]] : []), ['เดือนสูงสุด', true], ['ความแกว่ง', true], ['ใบเสร็จกลาง ๆ', true]]}>
          {sorted.map((x, i) => (
            <tr key={`${i}-${x.rep}`}>
              <Td><b>{x.rep}</b></Td><Td right>{ml(x.rev)}</Td><Td right>{num(x.share, '%')}</Td>
              {q ? (
                <>
                  <Td right>{ml(x.q_prev)}</Td><Td right>{ml(x.q_cur)}</Td>
                  <Td right><StatusBadge tone={x.qchg < 0 ? 'danger' : 'success'}>{signed(x.qchg)}</StatusBadge></Td>
                </>
              ) : null}
              <Td right>{ml(x.max)}<Small>{x.maxm}</Small></Td>
              <Td right>{x.cv >= 0.7 ? <StatusBadge tone="warning">สูง · {x.cv}</StatusBadge> : num(x.cv)}</Td>
              <Td right>{formatMoney(x.med_ticket)}</Td>
            </tr>
          ))}
        </InsightTable>
      </InsightPanel>
      <InsightPanel id="sales-share" title="สัดส่วนรายรับ 12 เดือน">
        <Pad><Bars rows={sorted.map((x) => [x.rep, x.rev, `${ml(x.rev)} · ${num(x.share, '%')}`])} max={sorted[0].rev} /></Pad>
      </InsightPanel>
    </>
  );
}

export function Comm({ K }) {
  const c = K.comm;
  return (
    <InsightPanel id="comm-panel" title="ค่าคอมมิชชัน 12 เดือน" side={range(K)}>
      <Pad>
        <dl className="m-0 grid grid-cols-3 gap-4 mobile:grid-cols-1">
          <div><dt className="text-xs font-bold text-text-muted">จ่ายจริง</dt><dd className="m-0 text-xl font-extrabold">{ml(c.paid)}</dd><small className="text-xs text-text-muted">{num(c.rate, '% ของรายรับ')}</small></div>
          <div><dt className="text-xs font-bold text-text-muted">ตามสูตรขั้นบันได</dt><dd className="m-0 text-xl font-extrabold">{ml(c.formula)}</dd></div>
          <div><dt className="text-xs font-bold text-text-muted">รายการแจ้งแก้ไข</dt><dd className="m-0 text-xl font-extrabold">{num(c.corr)} จาก {num(c.n)}</dd></div>
        </dl>
      </Pad>
      {K.reps?.length ? (
        <InsightTable cols={[['พนักงานขาย'], ['รายรับ', true], ['ค่าคอมจ่ายจริง', true], ['% ของรายรับ', true], ['ตามสูตร', true], ['เดือนที่แจ้งแก้ไข', true]]}>
          {K.reps.map((x, i) => (
            <tr key={`${i}-${x.rep}`}>
              <Td><b>{x.rep}</b></Td><Td right>{ml(x.rev)}</Td><Td right>{formatMoney(x.comm)}</Td><Td right>{num(x.rate, '%')}</Td><Td right>{formatMoney(x.formula)}</Td>
              <Td right>{x.corr ? <StatusBadge tone={x.corr >= 9 ? 'warning' : 'neutral'}>{x.corr} จาก {num(x.n)}</StatusBadge> : '—'}</Td>
            </tr>
          ))}
        </InsightTable>
      ) : null}
    </InsightPanel>
  );
}

export function Cust({ K }) {
  const c = K.cust;
  return (
    <>
      <div className="grid grid-cols-2 items-start gap-[18px] nav-drawer:grid-cols-1">
        <InsightPanel id="cust-panel" title="ลูกค้า" side="12 เดือนล่าสุด" foot={`ใบเสร็จกลาง ๆ ${formatMoney(c.med)} · ลูกค้า ${num(c.n80)} รายให้รายรับ 80%`}>
          <Pad>
            <dl className="m-0 grid grid-cols-3 gap-4 mobile:grid-cols-1">
              <div><dt className="text-xs font-bold text-text-muted">ลูกค้าที่รับเงิน</dt><dd className="m-0 text-xl font-extrabold">{num(c.n, ' ราย')}</dd><small className="text-xs text-text-muted">{isNum(c.lines) ? `${c.lines.toLocaleString()} ใบเสร็จ` : '—'}</small></div>
              <div><dt className="text-xs font-bold text-text-muted">10 รายใหญ่สุด</dt><dd className="m-0 text-xl font-extrabold">{num(c.top10, '%')}</dd><small className="text-xs text-text-muted">ของรายรับ</small></div>
              <div><dt className="text-xs font-bold text-text-muted">ซื้อซ้ำ</dt><dd className="m-0 text-xl font-extrabold">{num(c.repeat_n, ' ราย')}</dd><small className="text-xs text-text-muted">{num(c.repeat_share, '% ของรายรับ')}</small></div>
            </dl>
          </Pad>
        </InsightPanel>
        {c.buckets ? <InsightPanel id="ticket" title="ขนาดใบเสร็จ (บาท)"><Pad><Pairs rows={c.buckets} a="สัดส่วนจำนวน" b="สัดส่วนยอดเงิน" /></Pad></InsightPanel> : null}
      </div>
      <CustomerList id="topc" testId="insight-customers-year" title={`ลูกค้า ${K.top_customers?.length ?? 0} อันดับแรก`} side="12 เดือนล่าสุด" rows={K.top_customers} total={K.t12_total} />
    </>
  );
}
