import { describe, expect, it } from 'vitest';
import { buildErpAlerts, stageBands } from './erpFormat.js';
import { ERP_EMPTY, ERP_INSIGHT } from '../../../test/fixtures/salesAnalyticsErp.js';

// ควรดูวันนี้ (spec 0020) is computed in the browser from the ERP response alone.
describe('buildErpAlerts', () => {
  it('an empty ERP raises nothing', () => {
    expect(buildErpAlerts(ERP_EMPTY)).toEqual([]);
  });

  it('picks the LARGEST unpaid notice even when the list is not sorted by amount', () => {
    const [first, second] = ERP_INSIGHT.unpaidNotices;
    const alerts = buildErpAlerts({ ...ERP_INSIGHT, unpaidNotices: [second, first] });
    expect(alerts[0].id).toBe('notice');
    expect(alerts[0].head).toBe('ใบแจ้งมัดจำ 2.68 ล้าน ค้าง 11 วัน');
    expect(alerts[0].tab).toBe('ops');
  });

  it('calls out the lowest rate only among reps with at least 10 quoted deals, and only when two such reps exist', () => {
    const rep = (repName, quoted, ordered) => ({ ...ERP_INSIGHT.reps[0], repName, quoted, ordered });
    const ids = (reps) => buildErpAlerts({ ...ERP_EMPTY, reps }).map((a) => a.head);
    expect(ids([rep('Rep A', 10, 5), rep('Rep B', 12, 3), rep('Rep D', 9, 0)])).toEqual(['Rep B ปิดการขายได้ 25%']);
    expect(ids([rep('Rep A', 10, 5), rep('Rep D', 9, 0)])).toEqual([]);
  });

  it('skips the no-notice and imports items when their counts are zero', () => {
    const alerts = buildErpAlerts({ ...ERP_INSIGHT, money: ERP_EMPTY.money, imports: ERP_EMPTY.imports });
    expect(alerts.map((a) => a.id)).toEqual(['notice', 'rep']);
  });
});

describe('stageBands', () => {
  it('folds the per-stage rows into the five approved bands and drops empty bands', () => {
    const bands = stageBands([{ stage: 'QUOTE_BUYER', stageNo: 8, n: 2, value: 100, weight: 0.4, weighted: 40 },
      { stage: 'NEGOTIATION', stageNo: 9, n: 1, value: 50, weight: 0.4, weighted: 20 }]);
    expect(bands).toEqual([{ label: 'เสนอราคาผู้ซื้อ', n: 3, value: 150, weighted: 60, weights: [0.4] }]);
  });
});
