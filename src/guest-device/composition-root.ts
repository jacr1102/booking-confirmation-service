import path from 'node:path';
import type { Logger } from 'pino';
import { systemClock } from '../shared/clock.ts';
import type { ServerConfig } from '../shared/environment.ts';
import { JsonFileStore } from '../shared/json-file-store.ts';
import type { RunningProgram } from '../shared/run-program.ts';
import { createGuestDeviceApp } from './guest-device-app.ts';
import {
  EMPTY_GUEST_INBOX,
  GuestInbox,
  isGuestInboxState,
  type GuestInboxState,
} from './guest-inbox.ts';

/** Builds and starts the simulated phone, which shares no objects or files with the backend. */
export async function startGuestDevice(
  config: ServerConfig,
  logger: Logger,
): Promise<RunningProgram> {
  const store = new JsonFileStore<GuestInboxState>({
    filePath: path.join(config.dataDirectory, 'guest-device.json'),
    initialState: EMPTY_GUEST_INBOX,
    isValidState: isGuestInboxState,
  });
  await store.initialize();

  const app = createGuestDeviceApp(new GuestInbox(store, systemClock), logger);
  const url = await app.listen({ host: config.host, port: config.port });
  return { url, stop: () => app.close() };
}
