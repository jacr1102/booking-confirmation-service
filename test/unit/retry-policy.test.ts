import { describe, expect, it } from 'vitest';
import { RetryPolicy } from '../../src/delivery/retry-policy.ts';

const config = { initialDelayMs: 2_000, maxDelayMs: 60_000 };
const ALMOST_ONE = 1 - Number.EPSILON;

describe('RetryPolicy', () => {
  it.each([
    { attempts: 1, minimum: 1_000, maximum: 2_000 },
    { attempts: 2, minimum: 2_000, maximum: 4_000 },
    { attempts: 3, minimum: 4_000, maximum: 8_000 },
    { attempts: 4, minimum: 8_000, maximum: 16_000 },
    { attempts: 5, minimum: 16_000, maximum: 32_000 },
    { attempts: 6, minimum: 30_000, maximum: 60_000 },
    { attempts: 7, minimum: 30_000, maximum: 60_000 },
  ])(
    'waits $minimum to $maximum ms after failed attempt $attempts',
    ({ attempts, minimum, maximum }) => {
      expect(new RetryPolicy(config, () => 0).nextDelayMs(attempts)).toBe(minimum);
      expect(new RetryPolicy(config, () => ALMOST_ONE).nextDelayMs(attempts)).toBe(maximum);
    },
  );

  it('is deterministic for a given random value', () => {
    const policy = new RetryPolicy(config, () => 0.5);

    expect([1, 2, 3].map((attempts) => policy.nextDelayMs(attempts))).toEqual([
      1_500, 3_000, 6_000,
    ]);
  });

  it('stays capped when the exponential term overflows to infinity', () => {
    const policy = new RetryPolicy(config, () => 0.5);

    expect(policy.nextDelayMs(100_000)).toBe(45_000);
  });
});
