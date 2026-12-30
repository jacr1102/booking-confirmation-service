import type { FastifyInstance } from 'fastify';
import type { BookingService } from '../application/booking-service.ts';
import type { BookingRequest } from '../domain/booking.ts';
import { errorResponseSchema } from '../shared/http-errors.ts';

const reservationIdSchema = { type: 'string', minLength: 1, maxLength: 64, pattern: '^\\S+$' };

const createBookingBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['reservationId', 'guest'],
  properties: {
    reservationId: reservationIdSchema,
    guest: { type: 'string', minLength: 1, maxLength: 254, pattern: '\\S' },
  },
};

/**
 * Deliberately has no confirmationCode. Fastify serializes only declared properties, so the
 * code cannot reach the response even if a handler returned it by mistake.
 */
const createdBookingSchema = {
  type: 'object',
  required: ['reservationId', 'guest', 'createdAt'],
  properties: {
    reservationId: { type: 'string' },
    guest: { type: 'string' },
    createdAt: { type: 'string' },
  },
};

const bookingDetailsSchema = {
  type: 'object',
  required: ['reservationId', 'guest', 'confirmationCode', 'createdAt'],
  properties: { ...createdBookingSchema.properties, confirmationCode: { type: 'string' } },
};

/** Claim details are internal and stay out of the response. */
const deliveryStatusSchema = {
  type: 'object',
  required: ['reservationId', 'status', 'attempts', 'needsAttention'],
  properties: {
    reservationId: { type: 'string' },
    status: { type: 'string' },
    attempts: { type: 'integer' },
    needsAttention: { type: 'boolean' },
    nextAttemptAt: { type: 'string' },
    acknowledgedAt: { type: 'string' },
  },
};

const reservationParamsSchema = {
  type: 'object',
  required: ['reservationId'],
  properties: { reservationId: reservationIdSchema },
};

const errorResponses = { '4xx': errorResponseSchema, '5xx': errorResponseSchema };

export function registerBookingRoutes(app: FastifyInstance, bookingService: BookingService): void {
  app.post<{ Body: BookingRequest }>(
    '/bookings',
    {
      schema: {
        body: createBookingBodySchema,
        response: { 200: createdBookingSchema, 201: createdBookingSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const { created, booking } = await bookingService.createBooking(request.body);
      request.log.info(
        { reservationId: booking.reservationId, created },
        created ? 'Booking created' : 'Existing booking returned for a repeated request',
      );
      const { reservationId, guest, createdAt } = booking;
      return reply.status(created ? 201 : 200).send({ reservationId, guest, createdAt });
    },
  );

  app.get<{ Params: { reservationId: string } }>(
    '/bookings/:reservationId/delivery',
    {
      schema: {
        params: reservationParamsSchema,
        response: { 200: deliveryStatusSchema, ...errorResponses },
      },
    },
    async (request) => bookingService.getDeliveryStatus(request.params.reservationId),
  );

  app.post<{ Params: { reservationId: string } }>(
    '/bookings/:reservationId/delivery/retry',
    {
      schema: {
        params: reservationParamsSchema,
        response: { 202: deliveryStatusSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const { reservationId } = request.params;
      const delivery = await bookingService.retryDeliveryNow(reservationId);
      request.log.info(
        { reservationId, deliveryJobId: delivery.id, status: delivery.status },
        'Immediate delivery retry requested',
      );
      return reply.status(202).send(delivery);
    },
  );

  app.get(
    '/deliveries/needing-attention',
    {
      schema: {
        response: { 200: { type: 'array', items: deliveryStatusSchema }, ...errorResponses },
      },
    },
    async () => bookingService.getDeliveriesNeedingAttention(),
  );

  app.get<{ Params: { code: string } }>(
    '/:code',
    {
      schema: {
        params: {
          type: 'object',
          required: ['code'],
          properties: { code: { type: 'string', pattern: '^[A-Za-z0-9]{5}$' } },
        },
        response: { 200: bookingDetailsSchema, ...errorResponses },
      },
    },
    // Codes are stored in uppercase; people may type them in either case.
    async (request) => bookingService.getBookingByCode(request.params.code.toUpperCase()),
  );
}
