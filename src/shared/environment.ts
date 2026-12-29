import path from 'node:path';

export type Environment = Readonly<Record<string, string | undefined>>;

export class InvalidConfigurationError extends Error {
  override readonly name = 'InvalidConfigurationError';
}

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];
const MAX_PORT = 65_535;

/** Settings that every program in this repository needs. */
export interface ServerConfig {
  readonly host: string;
  readonly port: number;
  readonly dataDirectory: string;
  readonly logLevel: string;
}

export function readServerConfig(env: Environment, defaultPort: number): ServerConfig {
  const logLevel = env['LOG_LEVEL'] ?? 'info';
  if (!LOG_LEVELS.includes(logLevel)) {
    throw new InvalidConfigurationError(`LOG_LEVEL must be one of: ${LOG_LEVELS.join(', ')}`);
  }
  return {
    host: env['HOST'] ?? '127.0.0.1',
    port: readInteger(env, 'PORT', defaultPort, 0, MAX_PORT),
    dataDirectory: path.resolve(env['DATA_DIR'] ?? 'data'),
    logLevel,
  };
}

export function readInteger(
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
