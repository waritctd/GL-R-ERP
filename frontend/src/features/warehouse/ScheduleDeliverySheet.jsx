/* Spec 0023 p3-5: the delivery form with its save, in one place. ส่งของออก, the round page and the job's ส่งของ tab all open it
 * when the planner picks ตามรอบรถ, so the three behave the same. It saves through POST /api/delivery-trips/schedule and refreshes
 * every list that shows the request or the trip. */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { queryKeys } from '../../api/queryKeys.js';
import { DeliveryFormSheet } from './DeliveryFormSheet.jsx';

/** `round`: a RoundItem-like { roundId, ticketId, customerName, projectName, displayCode, invoiceNumber, plannedShipDate,
 * deliveryContacts, deliveryAddress, deliveryMapUrl, note }. `trip`: the open trip it is on, to prefill a change of plan.
 * `onDone(trip)` runs after a successful save. */
export function ScheduleDeliverySheet({ round, trip = null, today, onDone, onClose }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (body) => api.deliveryTrips.schedule({ roundId: round.roundId, ...body }),
    onSuccess: (saved) => onDone?.(saved),
    onSettled: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.deliveryTripsHome() }),
      queryClient.invalidateQueries({ queryKey: ['delivery-rounds'] }),
      ...(round.ticketId ? [
        queryClient.invalidateQueries({ queryKey: queryKeys.deliveryRequests(round.ticketId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.ticketDetail(round.ticketId) }),
      ] : []),
    ]),
  });
  return (
    <DeliveryFormSheet round={round} trip={trip} today={today} pending={save.isPending} error={save.error?.message}
      onSubmit={(body) => save.mutate(body)} onClose={onClose} />
  );
}
