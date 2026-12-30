import type {
  BookingRepository,
  CreateBookingOutcome,
  NewBookingRecord,
} from '../application/ports.ts';
import type { Booking } from '../domain/booking.ts';
import type { JsonFileStore } from '../shared/json-file-store.ts';
import type { BookingState } from './booking-state.ts';

export class JsonBookingRepository implements BookingRepository {
  private readonly store: JsonFileStore<BookingState>;

  constructor(store: JsonFileStore<BookingState>) {
    this.store = store;
  }

  async createIfAbsent(
    reservationId: string,
    createRecord: (isCodeTaken: (code: string) => boolean) => NewBookingRecord,
  ): Promise<CreateBookingOutcome> {
    return this.store.update<CreateBookingOutcome>((state) => {
      const existing = state.bookings.find((booking) => booking.reservationId === reservationId);
      if (existing !== undefined) {
        return { result: { created: false, booking: existing } };
      }
      const takenCodes = new Set(state.bookings.map((booking) => booking.confirmationCode));
      const { booking, deliveryJob } = createRecord((code) => takenCodes.has(code));
      return {
        nextState: {
          ...state,
          bookings: [...state.bookings, booking],
          deliveryJobs: [...state.deliveryJobs, deliveryJob],
        },
        result: { created: true, booking },
      };
    });
  }

  async findByConfirmationCode(confirmationCode: string): Promise<Booking | undefined> {
    const { bookings } = await this.store.read();
    return bookings.find((booking) => booking.confirmationCode === confirmationCode);
  }
}
