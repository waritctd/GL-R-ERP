/* The delivery statuses (request #141, V286): the built-in eight plus the ones the warehouse manager adds. Every screen that prints a
 * status reads its label here, so her own wording shows everywhere. `group` says what the status counts as: the QUEUE (still to deliver)
 * or DELIVERED (ส่งสินค้าแล้ว). The server's list is kept in a module cache so a plain function can label a code without a hook;
 * a component that prints a label calls useShipStatuses() so it redraws when the list arrives or changes. */
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../api/index.js';
import { queryKeys } from '../../../api/queryKeys.js';

export const BUILTIN_SHIP_STATUSES = [
  ['BY_ROUND', 'ตามรอบรถ', 'QUEUE'], ['PICKUP_WAREHOUSE', 'รับเองที่โกดัง', 'QUEUE'], ['PICKUP_SHOWROOM', 'รับเองที่โชว์รูม', 'QUEUE'],
  ['DELIVERED', 'ส่งมอบสินค้าเรียบร้อย', 'DELIVERED'], ['DAMAGED', 'สินค้าชำรุด (รอส่งเปลี่ยน ทดแทน)', 'QUEUE'], ['DOC_CORRECTED', 'แก้ไขเอกสาร', 'QUEUE'],
  ['CANCELLED', 'ยกเลิก', 'QUEUE'], ['OTHER', 'อื่น ๆ', 'QUEUE'],
].map(([code, label, group]) => ({ code, label, group, system: true, active: true, used: false }));

export const UNSET_LABEL = 'ยังไม่ระบุสถานะ';
let cache = BUILTIN_SHIP_STATUSES;
const find = (code) => cache.find((s) => s.code === code);

export const shipStatusLabel = (code) => (code ? find(code)?.label ?? code : UNSET_LABEL);
/** The label a request shows: no status of its own but an invoiced request with every piece delivered reads as the desk says, ส่งมอบสินค้าเรียบร้อย (server: DeliveryTripService#outbound). */
export const roundShipLabel = (round) => {
  if (round?.shipStatus) return shipStatusLabel(round.shipStatus);
  const lines = round?.lines ?? [];
  const done = round?.status === 'INVOICED' && lines.length > 0 && lines.every((l) => Number(l.coveredQty || 0) - Number(l.deliveredQty || 0) <= 0);
  return done ? find('DELIVERED')?.label ?? 'ส่งมอบสินค้าเรียบร้อย' : UNSET_LABEL;
};
/** QUEUE or DELIVERED; a status nobody knows (and no status at all) counts as the queue. */
export const shipStatusGroup = (code) => find(code)?.group ?? 'QUEUE';

/** The list: [{ code, label, group, system, active, used }], the built-in eight until the server answers. */
export function useShipStatuses() {
  const query = useQuery({
    queryKey: queryKeys.shipStatuses(),
    queryFn: async () => { const res = await api.deliveryRequests.shipStatuses(); cache = res.statuses; return res.statuses; },
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  return query.data ?? cache;
}
