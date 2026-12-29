import { readServerConfig } from '../shared/environment.ts';
import { runProgram } from '../shared/run-program.ts';
import { startGuestDevice } from './composition-root.ts';

await runProgram('guest-device', readServerConfig(process.env, 3001), startGuestDevice);
