import { startBookingService } from './composition-root.ts';
import { loadConfig } from './config/config.ts';
import { runProgram } from './shared/run-program.ts';

await runProgram('booking-service', loadConfig(process.env), startBookingService);
