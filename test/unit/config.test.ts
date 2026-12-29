import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config/config.ts';
import { InvalidConfigurationError } from '../../src/shared/environment.ts';

describe('loadConfig', () => {
  it('provides the documented defaults', () => {
    const config = loadConfig({});

    expect(config).toMatchObject({
      port: 3000,
      guestDeviceUrl: 'http://127.0.0.1:3001',
      worker: { pollIntervalMs: 1_000, deliveryTimeoutMs: 5_000, claimLeaseMs: 30_000 },
      retry: { initialDelayMs: 2_000, maxDelayMs: 60_000 },
    });
  });

  it('reads overrides from the environment', () => {
    const config = loadConfig({ PORT: '8080', RETRY_MAX_DELAY_MS: '9000', LOG_LEVEL: 'debug' });

    expect(config).toMatchObject({ port: 8080, logLevel: 'debug', retry: { maxDelayMs: 9_000 } });
  });

  it.each([
    ['a non-numeric value', { PORT: 'abc' }],
    ['an empty value', { PORT: '' }],
    ['a fractional value', { WORKER_POLL_INTERVAL_MS: '1.5' }],
    ['a zero interval', { WORKER_POLL_INTERVAL_MS: '0' }],
    ['a delay that overflows timers', { RETRY_MAX_DELAY_MS: '2147483648' }],
    ['a guest device address without a protocol', { GUEST_DEVICE_URL: 'guest-device:3001' }],
    ['a malformed guest device URL', { GUEST_DEVICE_URL: 'http://' }],
    ['an unknown log level', { LOG_LEVEL: 'loud' }],
    ['a lease too short to persist the result', { CLAIM_LEASE_MS: '9999' }],
    ['a maximum delay below the initial one', { RETRY_MAX_DELAY_MS: '1999' }],
  ])('rejects %s', (_description, environment) => {
    expect(() => loadConfig(environment)).toThrow(InvalidConfigurationError);
  });
});
