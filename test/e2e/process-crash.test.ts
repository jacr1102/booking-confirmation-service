import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { isRecord } from '../../src/shared/type-guards.ts';
import { SAMPLE_BOOKING } from '../support/booking-backend.ts';
import { atLeast, requestJson, setConnectivity } from '../support/http-client.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

const MAIN = path.resolve(import.meta.dirname, '../../src/main.ts');

/** Runs the real entry point in its own process, unlike the reconstruction tests elsewhere. */
async function startProcess(directory: string) {
  const child = spawn(process.execPath, [MAIN], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...process.env,
      PORT: '0',
      GUEST_DEVICE_PORT: '0',
      DATA_DIR: directory,
      LOG_LEVEL: 'info',
      WORKER_POLL_INTERVAL_MS: '20',
      // Short enough to recover quickly if the crash happens in the middle of an attempt.
      DELIVERY_TIMEOUT_MS: '500',
      CLAIM_LEASE_MS: '1000',
      RETRY_INITIAL_DELAY_MS: '50',
      RETRY_MAX_DELAY_MS: '100',
    },
  });
  const exited = once(child, 'exit');
  onTestFinished(() => {
    child.kill('SIGKILL');
  });
  const stop = async (signal: NodeJS.Signals) => {
    child.kill(signal);
    await exited;
    return child.exitCode;
  };
  for await (const line of createInterface({ input: child.stdout })) {
    const entry: unknown = JSON.parse(line);
    if (
      isRecord(entry) &&
      typeof entry['bookingServiceUrl'] === 'string' &&
      typeof entry['guestDeviceUrl'] === 'string'
    ) {
      // Keep draining the pipe so that later log lines cannot block the child.
      child.stdout.resume();
      return { api: entry['bookingServiceUrl'], guest: entry['guestDeviceUrl'], stop };
    }
  }
  throw new Error('The application exited before it was ready');
}

const waitForDelivery = (api: string, expected: object) =>
  vi.waitFor(
    async () => {
      const { body } = await requestJson('GET', `${api}/bookings/R123/delivery`);
      expect(body).toMatchObject(expected);
    },
    { timeout: 10_000, interval: 20 },
  );

describe('real process crash', { timeout: 30_000 }, () => {
  it.each([
    { mode: 'offline', receivedBeforeCrash: 0 },
    { mode: 'losing-acknowledgements', receivedBeforeCrash: 1 },
  ])(
    'delivers exactly one visible confirmation after SIGKILL while $mode',
    async ({ mode, receivedBeforeCrash }) => {
      const directory = await createTemporaryDirectory();
      const crashed = await startProcess(directory);
      await setConnectivity(crashed.guest, mode);
      await requestJson('POST', `${crashed.api}/bookings`, SAMPLE_BOOKING);
      await waitForDelivery(crashed.api, { attempts: atLeast(2) });
      const inboxBeforeCrash = await requestJson('GET', `${crashed.guest}/messages`);
      await crashed.stop('SIGKILL');

      const restarted = await startProcess(directory);
      await waitForDelivery(restarted.api, { status: 'Acknowledged' });

      const inbox = await requestJson('GET', `${restarted.guest}/messages`);
      expect(inboxBeforeCrash.body).toHaveLength(receivedBeforeCrash);
      expect(inbox.body).toHaveLength(1);
    },
  );

  it('exits cleanly on SIGTERM', async () => {
    const { stop } = await startProcess(await createTemporaryDirectory());

    expect(await stop('SIGTERM')).toBe(0);
  });
});
