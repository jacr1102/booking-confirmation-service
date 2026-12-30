import { useCallback, useState } from 'react';
import type { ApiClient } from './api.ts';
import { BookingForm } from './components/BookingForm.tsx';
import { BookingLookup } from './components/BookingLookup.tsx';
import { DeliveryTracker } from './components/DeliveryTracker.tsx';
import { GuestDevice } from './components/GuestDevice.tsx';
import { usePolling } from './use-polling.ts';

export function App({ api }: { readonly api: ApiClient }) {
  const [reservationIds, setReservationIds] = useState<readonly string[]>([]);

  const track = (reservationId: string): void => {
    setReservationIds((known) =>
      known.includes(reservationId) ? known : [reservationId, ...known],
    );
  };

  // Also finds deliveries created elsewhere or before a reload, and keeps showing them once found.
  const loadFlagged = useCallback(async () => {
    const flagged = await api.getDeliveriesNeedingAttention();
    setReservationIds((known) => [
      ...known,
      ...flagged.map(({ reservationId }) => reservationId).filter((id) => !known.includes(id)),
    ]);
  }, [api]);
  const { error } = usePolling(loadFlagged);

  return (
    <main>
      <header>
        <h1>Booking confirmations</h1>
      </header>
      <div className="columns">
        <div>
          <BookingForm api={api} onCreated={track} />
          <section aria-labelledby="deliveries-heading">
            <h2 id="deliveries-heading">Deliveries</h2>
            {error !== undefined && <p role="alert">{error}</p>}
            {reservationIds.length === 0 && (
              <p>
                Bookings you create here appear in this list, and so do deliveries that need
                attention.
              </p>
            )}
            <ul>
              {reservationIds.map((reservationId) => (
                <DeliveryTracker key={reservationId} api={api} reservationId={reservationId} />
              ))}
            </ul>
          </section>
        </div>
        <div>
          <GuestDevice api={api} />
          <BookingLookup api={api} />
        </div>
      </div>
    </main>
  );
}
