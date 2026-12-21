import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

// Spec 0021 AC-12: the old names stay gone. An import shipment is a รอบนำเข้า, a delivery request is a คำขอส่งของ,
// a warehouse truck trip is a รอบรถ. "รอบส่ง" also catches "รอบส่งของ"; "รอบรถ" does not match. Comments count too.
const SRC = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC, '../..');
const OLD_NAMES = /รอบขนส่ง|รอบส่ง/;

const ROOTS = [
  'frontend/src/features/fulfilment',
  'frontend/src/features/warehouse',
  'frontend/src/features/myOrders',
  'frontend/src/features/tickets/delivery',
  'frontend/src/features/tickets/DealFulfilmentPanel.jsx',
  ...['importrequest', 'deliverytrip', 'deliveryrequest'].map((p) => `backend/src/main/java/th/co/glr/hr/${p}`),
];

function files(p, out = []) {
  const abs = path.join(REPO, p);
  if (fs.statSync(abs).isDirectory()) fs.readdirSync(abs).forEach((e) => files(path.join(p, e), out));
  else if (/\.(jsx?|java)$/.test(p) && !/\.test\.jsx?$/.test(p)) out.push(p);
  return out;
}

describe('shipping wording (spec 0021)', () => {
  it('no รอบขนส่ง or รอบส่ง in screens, mock-facing code or backend messages', () => {
    const offenders = ROOTS.flatMap((r) => files(r)).flatMap((f) =>
      fs.readFileSync(path.join(REPO, f), 'utf8').split('\n')
        .map((line, i) => (OLD_NAMES.test(line) ? `${f}:${i + 1} ${line.trim().slice(0, 100)}` : null))
        .filter(Boolean));
    expect(offenders).toEqual([]);
  });
});
