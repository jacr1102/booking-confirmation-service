import {
  InvalidConfigurationError,
  readInteger,
  readServerConfig,
  type Environment,
  type ServerConfig,
} from '../shared/environment.ts';

export interface AppConfig extends ServerConfig {
  readonly guestDeviceUrl: string;
  readonly worker: WorkerConfig;
  readonly retry: RetryConfig;
}

export interface WorkerConfig {
  readonly pollIntervalMs: number;
  readonly deliveryTimeoutMs: number;
  readonly claimLeaseMs: number;
}

export interface RetryConfig {
  readonly initialDelayMs: number;
  readonly maxDelayMs: number;
}

/** Largest delay Node.js timers accept; larger values silently become 1 ms. */
const MAX_TIMER_MS = 2 ** 31 - 1;
/** A lease this many times the delivery timeout leaves room to persist the outcome. */
const MIN_LEASE_TO_TIMEOUT_RATIO = 2;

export function loadConfig(env: Environment): AppConfig {
  const config: AppConfig = {
    ...readServerConfig(env, 3000),
    guestDeviceUrl: env['GUEST_DEVICE_URL'] ?? 'http://127.0.0.1:3001',
    worker: {
      pollIntervalMs: readInteger(env, 'WORKER_POLL_INTERVAL_MS', 1_000, 1, MAX_TIMER_MS),
      deliveryTimeoutMs: readInteger(env, 'DELIVERY_TIMEOUT_MS', 5_000, 1, MAX_TIMER_MS),
      claimLeaseMs: readInteger(env, 'CLAIM_LEASE_MS', 30_000, 1, MAX_TIMER_MS),
    },
    retry: {
      initialDelayMs: readInteger(env, 'RETRY_INITIAL_DELAY_MS', 2_000, 1, MAX_TIMER_MS),
      maxDelayMs: readInteger(env, 'RETRY_MAX_DELAY_MS', 60_000, 1, MAX_TIMER_MS),
    },
  };

  if (!/^https?:$/.test(URL.parse(config.guestDeviceUrl)?.protocol ?? '')) {
    throw new InvalidConfigurationError('GUEST_DEVICE_URL must be an HTTP URL');
  }
  const { claimLeaseMs, deliveryTimeoutMs } = config.worker;
  if (claimLeaseMs < deliveryTimeoutMs * MIN_LEASE_TO_TIMEOUT_RATIO) {
    throw new InvalidConfigurationError(
      `CLAIM_LEASE_MS must be at least ${MIN_LEASE_TO_TIMEOUT_RATIO} times DELIVERY_TIMEOUT_MS`,
    );
  }
  if (config.retry.maxDelayMs < config.retry.initialDelayMs) {
    throw new InvalidConfigurationError(
      'RETRY_MAX_DELAY_MS must not be lower than RETRY_INITIAL_DELAY_MS',
    );
  }
  return config;
}
