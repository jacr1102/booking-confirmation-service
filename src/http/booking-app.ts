import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { BookingService } from '../application/booking-service.ts';
import {
  BookingNotFoundError,
  ConfirmationCodeUnavailableError,
  ReservationConflictError,
} from '../domain/errors.ts';
import { registerErrorHandling, type DomainErrorMapper } from '../shared/http-errors.ts';
import { createHttpServer } from '../shared/http-server.ts';
import { registerBookingRoutes } from './booking-routes.ts';

const mapBookingError: DomainErrorMapper = (error) => {
  if (error instanceof BookingNotFoundError) {
    return { statusCode: 404, code: 'BOOKING_NOT_FOUND', message: error.message };
  }
  if (error instanceof ReservationConflictError) {
    return { statusCode: 409, code: 'RESERVATION_CONFLICT', message: error.message };
  }
  if (error instanceof ConfirmationCodeUnavailableError) {
    return { statusCode: 503, code: 'CONFIRMATION_CODE_UNAVAILABLE', message: error.message };
  }
  return undefined;
};

export function createBookingApp(
  bookingService: BookingService,
  logger: FastifyBaseLogger,
): FastifyInstance {
  const app = createHttpServer(logger);
  registerErrorHandling(app, mapBookingError);
  registerBookingRoutes(app, bookingService);
  return app;
}
