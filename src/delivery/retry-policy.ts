import type { RetryConfig } from '../config/config.ts';

/** Returns a number in the range [0, 1), like Math.random. */
export type RandomSource = () => number;

/**
 * Capped exponential backoff with Equal Jitter: half of the backoff window is always waited
 * and the other half is random. The fixed half rules out immediate retries, and the random
 * half stops many failed deliveries from retrying at the same moment.
 */
export class RetryPolicy {
  private readonly config: RetryConfig;
  private readonly random: RandomSource;

  constructor(config: RetryConfig, random: RandomSource) {
    this.config = config;
    this.random = random;
  }

  /** `attempts` is the number of delivery attempts already started, beginning at one. */
  nextDelayMs(attempts: number): number {
    const { initialDelayMs, maxDelayMs } = this.config;
    const baseDelay = Math.min(initialDelayMs * 2 ** (attempts - 1), maxDelayMs);
    return Math.round(baseDelay / 2 + this.random() * (baseDelay / 2));
  }
}
