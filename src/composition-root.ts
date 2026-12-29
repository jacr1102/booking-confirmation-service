import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Logger } from 'pino';
import { BookingService } from './application/booking-service.ts';
import type { AppConfig } from './config/config.ts';
import { DeliveryWorker } from './delivery/delivery-worker.ts';
import { HttpDeliveryChannel } from './delivery/http-delivery-channel.ts';
import { RetryPolicy } from './delivery/retry-policy.ts';
import { generateConfirmationCode } from './domain/confirmation-code.ts';
import { createGuestDeviceApp } from './guest-device/guest-device-app.ts';
import {
  EMPTY_GUEST_INBOX,
  GuestInbox,
  isGuestInboxState,
  type GuestInboxState,
} from './guest-device/guest-inbox.ts';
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

export interface RunningApplication {
  readonly bookingServiceUrl: string;
  readonly guestDeviceUrl: string;
  stop(): Promise<void>;
}

/** The only place where concrete classes are chosen and connected. */
export async function startApplication(
  config: AppConfig,
  logger: Logger,
): Promise<RunningApplication> {
  const guestDevice = await buildGuestDevice(config, logger);
  const guestDeviceUrl = await guestDevice.listen({
    host: config.host,
    port: config.guestDevicePort,
  });
  try {
    const { app, worker } = await buildBookingBackend(config, logger, guestDeviceUrl);
    const bookingServiceUrl = await app.listen({ host: config.host, port: config.port });
    worker.start();
    logger.info({ bookingServiceUrl, guestDeviceUrl }, 'Application started');

    return {
      bookingServiceUrl,
      guestDeviceUrl,
      stop: async () => {
        // The guest device goes last so that a delivery in flight can still be acknowledged.
        await Promise.all([app.close(), worker.stop()]);
        await guestDevice.close();
        logger.info('Application stopped');
      },
    };
  } catch (error) {
    await guestDevice.close();
    throw error;
  }
}

async function buildGuestDevice(config: AppConfig, logger: Logger): Promise<FastifyInstance> {
  const store = new JsonFileStore<GuestInboxState>({
    filePath: path.join(config.dataDirectory, 'guest-device.json'),
    initialState: EMPTY_GUEST_INBOX,
    isValidState: isGuestInboxState,
  });
  await store.initialize();
  return createGuestDeviceApp(
    new GuestInbox(store, systemClock),
    logger.child({ component: 'guest-device' }),
  );
}

async function buildBookingBackend(config: AppConfig, logger: Logger, guestDeviceUrl: string) {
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
    channel: new HttpDeliveryChannel(guestDeviceUrl),
    retryPolicy: new RetryPolicy(config.retry, Math.random),
    clock: systemClock,
    generateId: randomUUID,
    logger: logger.child({ component: 'delivery-worker' }),
  });
  const app = createBookingApp(bookingService, logger.child({ component: 'booking-api' }));
  return { app, worker };
}
