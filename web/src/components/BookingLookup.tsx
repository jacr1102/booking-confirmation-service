import { useState, type SubmitEvent } from 'react';
import { toErrorMessage, type ApiClient, type BookingDetails } from '../api.ts';

export function BookingLookup({ api }: { readonly api: ApiClient }) {
  const [code, setCode] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [booking, setBooking] = useState<BookingDetails>();
  const [error, setError] = useState<string>();

  const search = async (): Promise<void> => {
    setIsSearching(true);
    setBooking(undefined);
    setError(undefined);
    try {
      setBooking(await api.findBooking(code.trim()));
    } catch (failure) {
      setError(toErrorMessage(failure));
    } finally {
      setIsSearching(false);
    }
  };

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    void search();
  };

  return (
    <section aria-labelledby="lookup-heading">
      <h2 id="lookup-heading">Look up a booking</h2>
      <form onSubmit={handleSubmit}>
        <label>
          Confirmation code
          <input
            required
            maxLength={5}
            autoComplete="off"
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
            }}
          />
        </label>
        <button type="submit" disabled={isSearching}>
          {isSearching ? 'Searching…' : 'Find booking'}
        </button>
      </form>
      {error !== undefined && <p role="alert">{error}</p>}
      {booking !== undefined && (
        <dl aria-label="Booking details">
          <dt>Reservation</dt>
          <dd>{booking.reservationId}</dd>
          <dt>Guest</dt>
          <dd>{booking.guest}</dd>
          <dt>Created</dt>
          <dd>{new Date(booking.createdAt).toLocaleString()}</dd>
        </dl>
      )}
    </section>
  );
}
