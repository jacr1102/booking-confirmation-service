import { mkdir, rm } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import type { Booking } from '../../src/domain/booking.ts';
import {
  SAMPLE_BOOKING,
  createBookingBackend,
  type BookingBackend,
} from '../support/booking-backend.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

const post = (backend: BookingBackend, payload: object) =>
  backend.app.inject({ method: 'POST', url: '/bookings', payload });

const get = (backend: BookingBackend, url: string) => backend.app.inject({ method: 'GET', url });

async function storedBooking(backend: BookingBackend, index = 0): Promise<Booking> {
  const booking = (await backend.store.read()).bookings[index];
  if (booking === undefined) {
    throw new Error('Expected a stored booking');
  }
  return booking;
}

describe('POST /bookings', () => {
  it('persists the booking together with its pending delivery job', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const response = await post(backend, SAMPLE_BOOKING);

    expect(response.statusCode).toBe(201);
    const state = await backend.store.read();
    expect(state.bookings).toHaveLength(1);
    expect(state.bookings[0]).toMatchObject(SAMPLE_BOOKING);
    expect(state.deliveryJobs).toEqual([
      {
        id: 'delivery-1',
        reservationId: 'R123',
        status: 'Pending',
        attempts: 0,
        nextAttemptAt: '2030-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('never returns the confirmation code', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const created = await post(backend, SAMPLE_BOOKING);
    const repeated = await post(backend, SAMPLE_BOOKING);

    const { confirmationCode } = await storedBooking(backend);
    for (const response of [created, repeated]) {
      expect(response.json()).toEqual({ ...SAMPLE_BOOKING, createdAt: '2030-01-01T00:00:00.000Z' });
      expect(response.body).not.toContain(confirmationCode);
    }
  });

  it('returns the original booking when the same request is repeated', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);
    const before = await backend.store.read();

    const response = await post(backend, SAMPLE_BOOKING);

    expect(response.statusCode).toBe(200);
    expect(await backend.store.read()).toEqual(before);
  });

  it('creates one booking when identical requests arrive concurrently', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => post(backend, SAMPLE_BOOKING)),
    );

    expect(responses.filter(({ statusCode }) => statusCode === 201)).toHaveLength(1);
    expect(responses.filter(({ statusCode }) => statusCode === 200)).toHaveLength(9);
    const state = await backend.store.read();
    expect(state.bookings).toHaveLength(1);
    expect(state.deliveryJobs).toHaveLength(1);
  });

  it('rejects a known reservation with different data', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);

    const response = await post(backend, { ...SAMPLE_BOOKING, guest: 'luis@example.com' });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'RESERVATION_CONFLICT' } });
    expect((await storedBooking(backend)).guest).toBe(SAMPLE_BOOKING.guest);
  });

  it('gives concurrent bookings distinct codes', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const responses = await Promise.all(
      Array.from({ length: 30 }, (_, index) =>
        post(backend, { reservationId: `R${index}`, guest: 'jc@example.com' }),
      ),
    );

    expect(responses.every(({ statusCode }) => statusCode === 201)).toBe(true);
    const { bookings } = await backend.store.read();
    expect(new Set(bookings.map((booking) => booking.confirmationCode)).size).toBe(30);
  });

  it('resolves a code collision between concurrent bookings', async () => {
    const generateCode = vi.fn(() => 'BBBBB').mockReturnValueOnce('AAAAA');
    generateCode.mockReturnValueOnce('AAAAA');
    const backend = await createBookingBackend(await createTemporaryDirectory(), { generateCode });

    await Promise.all([
      post(backend, { ...SAMPLE_BOOKING, reservationId: 'R1' }),
      post(backend, { ...SAMPLE_BOOKING, reservationId: 'R2' }),
    ]);

    const { bookings } = await backend.store.read();
    expect(bookings.map((booking) => booking.confirmationCode)).toEqual(['AAAAA', 'BBBBB']);
  });

  it('answers 503 and stores nothing when no code can be allocated', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory(), {
      generateCode: () => 'AAAAA',
    });
    await post(backend, { ...SAMPLE_BOOKING, reservationId: 'R1' });

    const response = await post(backend, { ...SAMPLE_BOOKING, reservationId: 'R2' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: 'CONFIRMATION_CODE_UNAVAILABLE' } });
    expect((await backend.store.read()).bookings).toHaveLength(1);
  });

  it('reports a storage failure without details, and the client can safely retry', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await mkdir(`${backend.stateFile}.tmp`);

    const failed = await post(backend, SAMPLE_BOOKING);
    const stateAfterFailure = await backend.store.read();
    await rm(`${backend.stateFile}.tmp`, { recursive: true });
    const retried = await post(backend, SAMPLE_BOOKING);

    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
    });
    expect(stateAfterFailure).toEqual({ version: 1, bookings: [], deliveryJobs: [] });
    expect(retried.statusCode).toBe(201);
  });

  it.each([
    ['a missing guest', { reservationId: 'R1' }],
    ['a missing reservationId', { guest: 'jc@example.com' }],
    ['an empty reservationId', { ...SAMPLE_BOOKING, reservationId: '' }],
    ['a reservationId with spaces', { ...SAMPLE_BOOKING, reservationId: 'R 1' }],
    ['a blank guest', { ...SAMPLE_BOOKING, guest: '   ' }],
    ['a value of the wrong type', { ...SAMPLE_BOOKING, reservationId: 123 }],
    ['an unknown property', { ...SAMPLE_BOOKING, confirmationCode: 'AAAAA' }],
  ])('rejects %s', async (_description, payload) => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const response = await post(backend, payload);

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect((await backend.store.read()).bookings).toHaveLength(0);
  });

  it('rejects malformed JSON with a structured error', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const response = await backend.app.inject({
      method: 'POST',
      url: '/bookings',
      headers: { 'content-type': 'application/json' },
      payload: '{"reservationId":',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
  });
});

describe('GET /:code', () => {
  it.each(['A2B34', 'a2b34'])('resolves %s to the booking', async (code) => {
    const backend = await createBookingBackend(await createTemporaryDirectory(), {
      generateCode: () => 'A2B34',
    });
    await post(backend, SAMPLE_BOOKING);

    const response = await get(backend, `/${code}`);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      ...SAMPLE_BOOKING,
      confirmationCode: 'A2B34',
      createdAt: '2030-01-01T00:00:00.000Z',
    });
  });

  it('still resolves the code after a restart', async () => {
    const directory = await createTemporaryDirectory();
    const original = await createBookingBackend(directory);
    await post(original, SAMPLE_BOOKING);
    const { confirmationCode } = await storedBooking(original);

    const restarted = await createBookingBackend(directory);
    const response = await get(restarted, `/${confirmationCode}`);

    expect(response.json()).toMatchObject(SAMPLE_BOOKING);
  });

  it('answers 404 for an unknown code', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const response = await get(backend, '/ZZZZZ');

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: 'BOOKING_NOT_FOUND' } });
  });

  it.each(['/ABCD', '/ABCDEF', '/AB-12'])('answers 400 for the malformed code %s', async (url) => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    expect((await get(backend, url)).statusCode).toBe(400);
  });
});

describe('GET /bookings/:reservationId/delivery', () => {
  it('reports the delivery status without the confirmation code', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);

    const response = await get(backend, '/bookings/R123/delivery');

    expect(response.json()).toEqual({
      reservationId: 'R123',
      status: 'Pending',
      attempts: 0,
      needsAttention: false,
      nextAttemptAt: '2030-01-01T00:00:00.000Z',
    });
  });

  it('answers 404 for an unknown reservation', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    expect((await get(backend, '/bookings/R999/delivery')).statusCode).toBe(404);
  });
});

describe('deliveries that need attention', () => {
  /** Fails the delivery of R123 the given number of times, one hour apart. */
  async function failDelivery(backend: BookingBackend, times: number): Promise<void> {
    const { clock, deliveryJobs } = backend;
    for (let attempt = 1; attempt <= times; attempt += 1) {
      clock.advance(HOUR_MS);
      const claimToken = `claim-${attempt}`;
      const leaseUntil = new Date(clock.now() + 1_000).toISOString();
      await deliveryJobs.claimNextDue(clock.now(), { claimedBy: 'worker', claimToken, leaseUntil });
      const nextAttemptAt = new Date(clock.now() + HOUR_MS).toISOString();
      await deliveryJobs.scheduleRetry('delivery-1', claimToken, nextAttemptAt);
    }
  }

  const HOUR_MS = 60 * 60 * 1_000;
  const retry = (backend: BookingBackend) =>
    backend.app.inject({ method: 'POST', url: '/bookings/R123/delivery/retry' });

  it('flags a delivery at the tenth failed attempt, not before', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);

    await failDelivery(backend, 9);
    const afterNine = (await get(backend, '/deliveries/needing-attention')).json<unknown>();
    await failDelivery(backend, 1);
    const afterTen = (await get(backend, '/deliveries/needing-attention')).json<unknown>();

    expect(afterNine).toEqual([]);
    expect(afterTen).toEqual([
      expect.objectContaining({
        reservationId: 'R123',
        status: 'Pending',
        attempts: 10,
        needsAttention: true,
      }),
    ]);
  });

  it('clears the flag once the delivery is acknowledged', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);
    await failDelivery(backend, 10);

    await backend.deliveryJobs.acknowledge('delivery-1', backend.clock.now());

    expect((await get(backend, '/deliveries/needing-attention')).json()).toEqual([]);
  });

  it('makes a waiting delivery due at once, keeping its ID and attempt count', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);
    await failDelivery(backend, 10);

    const response = await retry(backend);

    const now = new Date(backend.clock.now()).toISOString();
    expect(response.statusCode).toBe(202);
    expect(response.json()).toMatchObject({ attempts: 10, nextAttemptAt: now });
    expect(await backend.deliveryJobs.findByReservationId('R123')).toMatchObject({
      id: 'delivery-1',
      status: 'Pending',
      attempts: 10,
      nextAttemptAt: now,
    });
  });

  it('does not postpone a delivery that is already due', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);
    const before = await backend.store.read();
    backend.clock.advance(HOUR_MS);

    await retry(backend);

    expect(await backend.store.read()).toEqual(before);
  });

  it('leaves a delivery in progress to the worker that claimed it', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);
    await backend.deliveryJobs.claimNextDue(backend.clock.now(), {
      claimedBy: 'worker',
      claimToken: 'claim-1',
      leaseUntil: new Date(backend.clock.now() + HOUR_MS).toISOString(),
    });
    const before = await backend.store.read();

    const response = await retry(backend);

    expect(response.json()).toMatchObject({ status: 'Processing' });
    expect(await backend.store.read()).toEqual(before);
  });

  it('never delivers an acknowledged confirmation again', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());
    await post(backend, SAMPLE_BOOKING);
    await backend.deliveryJobs.acknowledge('delivery-1', backend.clock.now());
    const before = await backend.store.read();

    const response = await retry(backend);

    expect(response.json()).toMatchObject({ status: 'Acknowledged' });
    expect(await backend.store.read()).toEqual(before);
  });

  it('answers 404 when the reservation does not exist', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    expect((await retry(backend)).statusCode).toBe(404);
  });
});

describe('service endpoints', () => {
  it('reports health', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    expect((await get(backend, '/health')).json()).toEqual({ status: 'ok' });
  });

  it('answers malformed URLs with the common error format', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const response = await get(backend, '/%E0%A4%A');

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
  });

  it('answers unknown routes with the common error format', async () => {
    const backend = await createBookingBackend(await createTemporaryDirectory());

    const response = await get(backend, '/unknown/route');

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
  });
});
