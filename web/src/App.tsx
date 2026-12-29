import { useState } from 'react';
import type { ApiClient } from './api.ts';
import { BookingForm } from './components/BookingForm.tsx';
import { BookingLookup } from './components/BookingLookup.tsx';
import { DeliveryTracker } from './components/DeliveryTracker.tsx';
import { GuestDevice } from './components/GuestDevice.tsx';

export function App({ api }: { readonly api: ApiClient }) {
  const [reservationIds, setReservationIds] = useState<readonly string[]>([]);

  const track = (reservationId: string): void => {
    setReservationIds((known) =>
      known.includes(reservationId) ? known : [reservationId, ...known],
    );
  };

  return (
    <main>
      <header>
        <h1>Booking confirmations</h1>
        <p>
          Take the phone offline, create a booking, and watch the service retry until the phone
          acknowledges the code.
        </p>
      </header>
      <div className="columns">
        <div>
          <BookingForm api={api} onCreated={track} />
          <section aria-labelledby="deliveries-heading">
            <h2 id="deliveries-heading">Deliveries</h2>
            {reservationIds.length === 0 && <p>Bookings you create on this page appear here.</p>}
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
