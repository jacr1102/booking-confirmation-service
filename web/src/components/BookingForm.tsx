import { useState, type SubmitEvent } from 'react';
import { toErrorMessage, type ApiClient, type CreatedBooking } from '../api.ts';

interface BookingFormProps {
  readonly api: ApiClient;
  readonly onCreated: (reservationId: string) => void;
}

export function BookingForm({ api, onCreated }: BookingFormProps) {
  const [reservationId, setReservationId] = useState('R123');
  const [guest, setGuest] = useState('jonathan@example.com');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [response, setResponse] = useState<CreatedBooking>();
  const [error, setError] = useState<string>();

  const submit = async (): Promise<void> => {
    setIsSubmitting(true);
    setError(undefined);
    setResponse(undefined);
    try {
      const booking = await api.createBooking({ reservationId, guest });
      setResponse(booking);
      onCreated(booking.reservationId);
    } catch (failure) {
      setError(toErrorMessage(failure));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    void submit();
  };

  return (
    <section aria-labelledby="create-heading">
      <h2 id="create-heading">Create a booking</h2>
      <form onSubmit={handleSubmit}>
        <label>
          Reservation ID
          <input
            required
            value={reservationId}
            onChange={(event) => {
              setReservationId(event.target.value);
            }}
          />
        </label>
        <label>
          Guest contact
          <input
            required
            value={guest}
            onChange={(event) => {
              setGuest(event.target.value);
            }}
          />
        </label>
        <button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating…' : 'Create booking'}
        </button>
      </form>
      {error !== undefined && <p role="alert">{error}</p>}
      {response !== undefined && (
        <div role="status">
          <p>Booking accepted. This is the whole response, and it has no confirmation code:</p>
          <pre>{JSON.stringify(response, null, 2)}</pre>
        </div>
      )}
    </section>
  );
}
