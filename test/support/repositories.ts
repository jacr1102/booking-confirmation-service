import path from 'node:path';
import { createDeliveryJob } from '../../src/domain/delivery-job.ts';
import {
  EMPTY_BOOKING_STATE,
  isBookingState,
  type BookingState,
} from '../../src/persistence/booking-state.ts';
import { JsonBookingRepository } from '../../src/persistence/json-booking-repository.ts';
import { JsonDeliveryJobRepository } from '../../src/persistence/json-delivery-job-repository.ts';
import { JsonFileStore } from '../../src/shared/json-file-store.ts';
import { TEST_EPOCH } from './fake-clock.ts';

/** Opens the real repositories on a directory; opening it again simulates a restart. */
export async function openRepositories(directory: string) {
  const stateFile = path.join(directory, 'state.json');
  const store = new JsonFileStore<BookingState>({
    filePath: stateFile,
    initialState: EMPTY_BOOKING_STATE,
    isValidState: isBookingState,
  });
  await store.initialize();
  return {
    stateFile,
    store,
    bookings: new JsonBookingRepository(store),
    deliveryJobs: new JsonDeliveryJobRepository(store),
  };
}

export type Repositories = Awaited<ReturnType<typeof openRepositories>>;

/** Stores booking `R<number>` with code `AAAA<number>` and job `delivery-<number>`, due at `dueAt`. */
export async function seedBooking(
  { bookings }: Repositories,
  number: number,
  dueAt: number = TEST_EPOCH,
): Promise<void> {
  const reservationId = `R${number}`;
  await bookings.createIfAbsent(reservationId, () => ({
    booking: {
      reservationId,
      guest: 'jonathan@example.com',
      confirmationCode: `AAAA${number}`,
      createdAt: new Date(TEST_EPOCH).toISOString(),
    },
    deliveryJob: createDeliveryJob(`delivery-${number}`, reservationId, dueAt),
  }));
}
