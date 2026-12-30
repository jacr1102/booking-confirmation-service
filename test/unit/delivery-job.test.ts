import { describe, expect, it } from 'vitest';
import { needsAttention } from '../../src/domain/delivery-job.ts';

const base = { id: 'delivery-1', reservationId: 'R1' };
const timestamp = '2030-01-01T00:00:00.000Z';

describe('needsAttention', () => {
  it.each([
    { attempts: 9, expected: false },
    { attempts: 10, expected: true },
    { attempts: 11, expected: true },
  ])('is $expected for a pending job after $attempts attempts', ({ attempts, expected }) => {
    const job = { ...base, status: 'Pending', attempts, nextAttemptAt: timestamp } as const;

    expect(needsAttention(job)).toBe(expected);
  });

  it.each([
    { attempts: 10, expected: false },
    { attempts: 11, expected: true },
  ])('does not count the running attempt $attempts as failed', ({ attempts, expected }) => {
    const claim = { claimedBy: 'worker', claimToken: 'claim', leaseUntil: timestamp };
    const job = { ...base, status: 'Processing', attempts, ...claim } as const;

    expect(needsAttention(job)).toBe(expected);
  });

  it('is false once acknowledged, however many attempts it took', () => {
    const job = {
      ...base,
      status: 'Acknowledged',
      attempts: 50,
      acknowledgedAt: timestamp,
    } as const;

    expect(needsAttention(job)).toBe(false);
  });
});
