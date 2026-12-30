import { pino, type Logger } from 'pino';
import type { ServerConfig } from './environment.ts';

export interface RunningProgram {
  readonly url: string;
  stop(): Promise<void>;
}

/** Process-level behavior of an entry point: logging, startup failure and graceful shutdown. */
export async function runProgram<Config extends ServerConfig>(
  service: string,
  config: Config,
  start: (config: Config, logger: Logger) => Promise<RunningProgram>,
): Promise<void> {
  const logger = pino({ level: config.logLevel, base: { service } });

  let program: RunningProgram;
  try {
    program = await start(config, logger);
  } catch (error) {
    logger.fatal({ err: error }, 'Could not start');
    process.exitCode = 1;
    return;
  }
  logger.info({ url: program.url }, 'Started');

  const shutDown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'Shutting down');
    try {
      await program.stop();
      logger.info('Stopped');
    } catch (error) {
      logger.error({ err: error }, 'Shutdown failed');
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', (signal) => void shutDown(signal));
  process.once('SIGINT', (signal) => void shutDown(signal));
}
