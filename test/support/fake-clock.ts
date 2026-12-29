import type { Clock } from '../../src/shared/clock.ts';

export const TEST_EPOCH = Date.parse('2030-01-01T00:00:00.000Z');

export class FakeClock implements Clock {
  private time = TEST_EPOCH;

  now(): number {
    return this.time;
  }

  advance(milliseconds: number): void {
    this.time += milliseconds;
  }
}
