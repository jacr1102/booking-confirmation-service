import path from 'node:path';

export interface AppConfig {
  readonly host: string;
  readonly port: number;
  readonly guestDevicePort: number;
  readonly dataDirectory: string;
  readonly logLevel: string;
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

export class InvalidConfigurationError extends Error {
  override readonly name = 'InvalidConfigurationError';
}

/** Largest delay Node.js timers accept; larger values silently become 1 ms. */
const MAX_TIMER_MS = 2 ** 31 - 1;
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];
/** A lease this many times the delivery timeout leaves room to persist the outcome. */
const MIN_LEASE_TO_TIMEOUT_RATIO = 2;

type Environment = Readonly<Record<string, string | undefined>>;

export function loadConfig(env: Environment): AppConfig {
  const config: AppConfig = {
    host: env['HOST'] ?? '127.0.0.1',
    port: readInteger(env, 'PORT', 3000, 0, 65_535),
    guestDevicePort: readInteger(env, 'GUEST_DEVICE_PORT', 3001, 0, 65_535),
    dataDirectory: path.resolve(env['DATA_DIR'] ?? 'data'),
    logLevel: env['LOG_LEVEL'] ?? 'info',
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

  if (!LOG_LEVELS.includes(config.logLevel)) {
    throw new InvalidConfigurationError(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}`);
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

function readInteger(
  env: Environment,
  name: string,
  defaultValue: number,
  minimum: number,
  maximum: number,
): number {
  const rawValue = env[name];
  if (rawValue === undefined) {
    return defaultValue;
  }
  const value = Number(rawValue);
  if (rawValue.trim() === '' || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw new InvalidConfigurationError(
      `${name} must be an integer between ${minimum} and ${maximum}`,
    );
  }
  return value;
}
