import { pino } from 'pino';
import { BookingService } from '../../src/application/booking-service.ts';
import {
  generateConfirmationCode,
  type ConfirmationCodeGenerator,
} from '../../src/domain/confirmation-code.ts';
import { createBookingApp } from '../../src/http/booking-app.ts';
import { FakeClock } from './fake-clock.ts';
import { openRepositories } from './repositories.ts';

export const silentLogger = pino({ level: 'silent' });

export const SAMPLE_BOOKING = { reservationId: 'R123', guest: 'jonathan@example.com' };

interface BackendOptions {
  readonly clock?: FakeClock;
  readonly generateCode?: ConfirmationCodeGenerator;
}

/**
 * Builds the real booking backend on a directory. Calling it again with the same directory
 * reconstructs every object from disk, which is how tests simulate an application restart.
 */
export async function createBookingBackend(directory: string, options: BackendOptions = {}) {
  const clock = options.clock ?? new FakeClock();
  const { stateFile, store, bookings, deliveryJobs } = await openRepositories(directory);

  let nextId = 0;
  const bookingService = new BookingService({
    bookings,
    deliveryJobs,
    clock,
    generateCode: options.generateCode ?? generateConfirmationCode,
    generateId: () => `delivery-${++nextId}`,
  });
  const app = createBookingApp(bookingService, silentLogger);
  return { app, bookingService, bookings, deliveryJobs, clock, store, stateFile };
}

export type BookingBackend = Awaited<ReturnType<typeof createBookingBackend>>;
