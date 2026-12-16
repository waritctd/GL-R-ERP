import { useCallback, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { canAccessPath, canReadOutbound, isWarehouseStaff, runsImportSteps } from '../../app/permissions.js';
import { Button } from '../../components/common/Button.jsx';
import { Icon } from '../../components/common/Icon.jsx';
import { OverflowMenu } from '../../components/common/OverflowMenu.jsx';
import { Tabs } from '../../components/common/Tabs.jsx';
import { PhoneChips, PhoneSegmented } from '../../components/common/phone.jsx';
import { PageStack } from '../../components/common/Layout.jsx';
import { PhoneHeader } from '../../components/layout/PhoneShell.jsx';
import { useIsMobile } from '../../hooks/useIsMobile.js';
import { formatThaiDate } from '../../utils/format.js';
import { MyOrdersPage } from '../myOrders/MyOrdersPage.jsx';
import { TripsSchedule } from '../warehouse/TripsSchedule.jsx';
import { WarehouseHome } from '../warehouse/WarehouseHome.jsx';
import { dowLong, NAME_MODES, setNameMode, useNameMode } from '../warehouse/tripText.jsx';
import { ImportFulfilmentPage } from './ImportFulfilmentPage.jsx';
import { ShippingReport } from './ShippingReport.jsx';
import { SalesDocsRow } from '../quotations/DeliveryShortcut.jsx';
import { outboundCount, writeShippingView } from './shippingView.js';

const READ_ONLY_NOTE = {
  in: 'นำของเข้าดูได้อย่างเดียว ฝ่ายนำเข้าเป็นผู้จัดรอบนำเข้าและเลื่อนขั้นตอน',
  out: 'ผู้จัดการคลังเป็นผู้จัดรอบรถและบันทึกการส่งสินค้า ฝ่ายขายติดตามสถานะได้ที่หน้านี้',
  salesOut: 'ผู้จัดการคลังเป็นผู้จัดรอบรถและบันทึกการส่งสินค้า ฝ่ายขายติดตามสถานะได้ที่หน้านี้ · ขอส่งของได้ที่แท็บ ส่งของ ของงานนั้น',
  staffOut: 'ผู้จัดการคลังเป็นผู้จัดรอบรถ บันทึกการส่งสินค้า และเปลี่ยนสถานะ · เลื่อนส่งได้ที่แท็บ รอบการจัดส่ง',
  trips: 'รอบการจัดส่งดูได้อย่างเดียว ฝ่ายคลังสินค้าเป็นผู้จัดรอบรถ',
};

/**
 * การขนส่ง, one page with two legs: นำของเข้า (factory to warehouse, import's rounds) and ส่งของออก (warehouse to customer, the
 * warehouse manager's home). Who may act on which leg is the backend's (import writes the rounds, the warehouse planner writes
 * the trips); the other side reads. `sales` (/my-orders): the sales team's นำของเข้า is its own list (MyOrdersPage), ส่งของออก the
 * same read-only queue. A person who may not read ส่งของออก (canReadOutbound) gets their one leg as before, with no rail.
 * Spec 0023: รอบการจัดส่ง is its own tab (the trips, with the new-trip button). Every warehouse person reads ส่งของออก, the trips
 * and the report, and delays a stop; only the manager (canPlanDeliveries) sets a status or plans. A warehouse person who is
 * not the manager does not read นำของเข้า (the server lets only the planner read it).
 */
export function ShippingPage({ user, showToast, sales = false }) {
  const queryClient = useQueryClient();
  const newTripRef = useRef(null);
  const registerNewTrip = useCallback((fn) => { newTripRef.current = fn; }, []);
  const nameMode = useNameMode();
  const phone = useIsMobile();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { search } = useLocation();
  const view = sales ? 'sales' : 'rounds';
  useEffect(() => writeShippingView(user.id, view), [user.id, view]); // arriving by a link counts as picking the view
  const planner = Boolean(user.canPlanDeliveries);
  const warehouse = isWarehouseStaff(user);
  const twoLegs = canReadOutbound(user);
  const inbound = user.role !== 'account' && (!warehouse || planner);
  const legs = [...(inbound ? ['in'] : []), 'out', 'trips', 'report'];
  const requested = params.get('leg');
  const leg = twoLegs && legs.includes(requested) ? requested : (!inbound || (warehouse && !sales) ? 'out' : 'in');

  // The same keys the legs use, so the rail's counts and the leg below share one request each.
  const inKey = sales ? queryKeys.myIncoming() : queryKeys.shipmentRounds();
  const rounds = useQuery({ queryKey: queryKeys.shipmentRounds(), queryFn: () => api.shipmentRounds.list(), enabled: twoLegs && !sales && inbound });
  const incoming = useQuery({ queryKey: queryKeys.myIncoming(), queryFn: () => api.myIncoming.get(), enabled: twoLegs && sales, retry: false });
  const home = useQuery({ queryKey: queryKeys.deliveryTripsHome(), queryFn: () => api.deliveryTrips.home(), enabled: twoLegs });

  if (!twoLegs) return sales ? <MyOrdersPage user={user} showToast={showToast} /> : <ImportFulfilmentPage user={user} showToast={showToast} />;

  const readOnly = { in: !sales && !runsImportSteps(user), out: !planner, trips: !warehouse };
  const bothViews = canAccessPath('/fulfilment', user) && canAccessPath('/my-orders', user);
  const inCount = sales ? incoming.data?.rows.length : rounds.data?.rounds.length;
  const hd = home.data;
  const outCount = outboundCount(hd);
  const openTrips = hd ? hd.trips.filter((t) => t.status === 'OPEN').length : undefined;
  const tabs = [
    ...(inbound ? [{ id: 'in', label: 'นำของเข้า', ...(bothViews ? {} : { badge: inCount ?? (incoming.isError || rounds.isError ? '—' : '…') }) }] : []),
    { id: 'out', label: 'ส่งของออก', badge: outCount ?? (home.isError ? '—' : '…') },
    { id: 'trips', label: 'รอบการจัดส่ง', badge: openTrips ?? (home.isError ? '—' : '…') },
    { id: 'report', label: 'รายงานขนส่ง' },
  ];

  const refreshAll = () => Promise.all([queryClient.invalidateQueries({ queryKey: inKey }), queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }), queryClient.invalidateQueries({ queryKey: queryKeys.shippingReport().slice(0, 2) })]);
  const canPlan = planner && leg === 'trips' && Boolean(hd) && !home.isError; // the new-trip form lives in the loaded list
  const more = (
    <OverflowMenu
      items={[
        { key: 'refresh', label: 'รีเฟรช', icon: 'refresh', onSelect: refreshAll },
        ...(leg === 'out' || leg === 'trips' ? NAME_MODES.map(([value, label]) => ({ key: value, label: `แสดงชื่อ: ${label}${nameMode === value ? ' ✓' : ''}`, onSelect: () => setNameMode(value) })) : []),
      ]}
    />
  );
  const setLeg = (id) => setParams((p) => { const next = new URLSearchParams(p); next.set('leg', id); return next; }, { replace: true });
  // Both addresses open: one control inside นำของเข้า moves between them, keeping ?leg= and ?deal=.
  const pickView = (id) => { writeShippingView(user.id, id); navigate({ pathname: id === 'sales' ? '/my-orders' : '/fulfilment', search }, { replace: true }); };
  const viewControl = leg === 'in' && bothViews
    ? <PhoneChips label="มุมมองนำของเข้า" value={view} onChange={pickView} items={[{ id: 'rounds', label: 'ตามรอบนำเข้า' }, { id: 'sales', label: 'ตามงานขาย' }]} /> : null;

  return (
    <PageStack>
      {!phone && leg === 'out' ? <SalesDocsRow user={user} count={outCount} /> : null}
      {phone ? (
        <>
          <PhoneHeader title="การขนส่ง" back={warehouse && !sales ? undefined : { to: '/menu', label: 'เมนู' }} action={(
            <div className="flex items-center">
              {canPlan ? <Button type="button" variant="icon" className="border-0 bg-transparent" aria-label="เปิดรอบรถ" data-testid="new-trip" onClick={() => newTripRef.current?.()}><Icon name="plus" size={22} /></Button> : null}
              {more}
            </div>
          )} />
          <PhoneSegmented label="ขาของการขนส่ง" idPrefix="shipping" value={leg} onChange={setLeg}
            items={tabs.map((t) => ({ id: t.id, label: t.id === 'out' ? `${t.label} ${t.badge}` : t.id === 'report' ? 'รายงาน' : t.label }))} />
          {leg === 'out' ? <SalesDocsRow user={user} count={outCount} /> : null}
        </>
      ) : (
        <section className="rounded-md border border-border bg-surface">
          <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-2">
            <div className="min-w-0">
              <h1 className="m-0 text-xl-minus font-bold leading-tight">การขนส่ง</h1>
              <p className="m-0 mt-0.5 text-sm text-text-muted">{hd ? `ของเข้าโกดังและของออกถึงลูกค้า · ${dowLong(hd.today)} ${formatThaiDate(hd.today)}` : 'ของเข้าโกดังและของออกถึงลูกค้า'}</p>
            </div>
            <div className="flex items-center gap-2">
              {canPlan ? <Button type="button" variant="primary" className="min-h-8" data-testid="new-trip" onClick={() => newTripRef.current?.()}><Icon name="plus" size={16} />เปิดรอบรถ</Button> : null}
              {more}
            </div>
          </div>
          <div className="border-0 border-t border-solid border-border-subtle px-3">
            <Tabs items={tabs} value={leg} onChange={setLeg} ariaLabel="ขาของการขนส่ง" idPrefix="shipping" onSurface />
          </div>
        </section>
      )}
      {leg !== 'report' && readOnly[leg] ? (
        <p className="m-0 rounded-md border border-border bg-surface-subtle px-3 py-2 text-sm text-text-secondary" data-testid="leg-readonly-note">
          {READ_ONLY_NOTE[sales && leg === 'out' ? 'salesOut' : warehouse && leg === 'out' ? 'staffOut' : leg]}
        </p>
      ) : null}
      {viewControl}
      {leg === 'report' ? <ShippingReport />
        : leg === 'out' ? <WarehouseHome readOnly={readOnly.out} canIssue={planner || Boolean(user.canIssueTaxInvoice)} userId={user.id} />
        : leg === 'trips' ? <TripsSchedule planner={planner} warehouse={warehouse} userId={user.id} registerNewTrip={registerNewTrip} />
        : sales ? <MyOrdersPage user={user} showToast={showToast} embedded />
          // Only the warehouse gets the stripped rounds view; readers keep the page they had.
          : <ImportFulfilmentPage user={user} showToast={showToast} embedded readOnly={readOnly.in && planner} />}
    </PageStack>
  );
}
