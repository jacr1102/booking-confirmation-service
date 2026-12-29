import { describe, expect, it } from 'vitest';
import { isBookingState } from '../../src/persistence/booking-state.ts';

const timestamp = '2030-01-01T00:00:00.000Z';
const booking = {
  reservationId: 'R1',
  guest: 'jonathan@example.com',
  confirmationCode: 'AAAAA',
  createdAt: timestamp,
};
const base = { id: 'delivery-1', reservationId: 'R1', attempts: 0 };
const pending = { ...base, status: 'Pending', nextAttemptAt: timestamp };
const state = (bookings: unknown, deliveryJobs: unknown) => ({
  version: 1,
  bookings,
  deliveryJobs,
});

describe('isBookingState', () => {
  it.each([
    ['Pending', pending],
    [
      'Processing',
      { ...base, status: 'Processing', claimedBy: 'w', claimToken: 't', leaseUntil: timestamp },
    ],
    ['Acknowledged', { ...base, status: 'Acknowledged', acknowledgedAt: timestamp }],
  ])('accepts a booking with a %s job', (_status, job) => {
    expect(isBookingState(state([booking], [job]))).toBe(true);
  });

  it.each([
    ['a non-object', null],
    ['an unknown version', { ...state([], []), version: 2 }],
    ['malformed bookings', state([{ ...booking, confirmationCode: 'abc' }], [pending])],
    ['a job that is not an object', state([booking], ['job'])],
    ['an unknown job status', state([booking], [{ ...pending, status: 'Failed' }])],
    ['a negative attempt count', state([booking], [{ ...pending, attempts: -1 }])],
    ['a fractional attempt count', state([booking], [{ ...pending, attempts: 1.5 }])],
    ['a pending job without a schedule', state([booking], [{ ...base, status: 'Pending' }])],
    ['a booking without a delivery job', state([booking], [])],
    ['a job for an unknown booking', state([booking], [{ ...pending, reservationId: 'R2' }])],
    [
      'two bookings sharing a confirmation code',
      state(
        [booking, { ...booking, reservationId: 'R2' }],
        [pending, { ...pending, id: 'delivery-2', reservationId: 'R2' }],
      ),
    ],
  ])('rejects %s', (_description, value) => {
    expect(isBookingState(value)).toBe(false);
  });
});
