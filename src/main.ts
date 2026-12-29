import { pino } from 'pino';
import { startApplication } from './composition-root.ts';
import { loadConfig } from './config/config.ts';

const config = loadConfig(process.env);
const logger = pino({ level: config.logLevel });

try {
  const application = await startApplication(config, logger);

  const shutDown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info({ signal }, 'Shutting down');
    try {
      await application.stop();
    } catch (error) {
      logger.error({ err: error }, 'Shutdown failed');
      process.exitCode = 1;
    }
  };
  process.once('SIGTERM', (signal) => void shutDown(signal));
  process.once('SIGINT', (signal) => void shutDown(signal));
} catch (error) {
  logger.fatal({ err: error }, 'The application could not start');
  process.exitCode = 1;
}
