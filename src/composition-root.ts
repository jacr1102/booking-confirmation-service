import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Logger } from 'pino';
import { BookingService } from './application/booking-service.ts';
import type { AppConfig } from './config/config.ts';
import { DeliveryWorker } from './delivery/delivery-worker.ts';
import { HttpDeliveryChannel } from './delivery/http-delivery-channel.ts';
import { RetryPolicy } from './delivery/retry-policy.ts';
import { generateConfirmationCode } from './domain/confirmation-code.ts';
import { createBookingApp } from './http/booking-app.ts';
import {
  EMPTY_BOOKING_STATE,
  isBookingState,
  type BookingState,
} from './persistence/booking-state.ts';
import { JsonBookingRepository } from './persistence/json-booking-repository.ts';
import { JsonDeliveryJobRepository } from './persistence/json-delivery-job-repository.ts';
import { systemClock } from './shared/clock.ts';
import { JsonFileStore } from './shared/json-file-store.ts';
import type { RunningProgram } from './shared/run-program.ts';

/** The only place where the booking service's concrete classes are chosen and connected. */
export async function startBookingService(
  config: AppConfig,
  logger: Logger,
): Promise<RunningProgram> {
  const store = new JsonFileStore<BookingState>({
    filePath: path.join(config.dataDirectory, 'booking-state.json'),
    initialState: EMPTY_BOOKING_STATE,
    isValidState: isBookingState,
  });
  await store.initialize();

  // Both repositories share one store, and therefore one mutex and one file.
  const deliveryJobs = new JsonDeliveryJobRepository(store);
  const bookingService = new BookingService({
    bookings: new JsonBookingRepository(store),
    deliveryJobs,
    clock: systemClock,
    generateCode: generateConfirmationCode,
    generateId: randomUUID,
  });
  const worker = new DeliveryWorker({
    workerId: `worker-${randomUUID()}`,
    config: config.worker,
    deliveryJobs,
    channel: new HttpDeliveryChannel(config.guestDeviceUrl),
    retryPolicy: new RetryPolicy(config.retry, Math.random),
    clock: systemClock,
    generateId: randomUUID,
    logger: logger.child({ component: 'delivery-worker' }),
  });
  const app = createBookingApp(bookingService, logger.child({ component: 'booking-api' }));

  const url = await app.listen({ host: config.host, port: config.port });
  worker.start();
  return {
    url,
    stop: async () => {
      await Promise.all([app.close(), worker.stop()]);
    },
  };
}
