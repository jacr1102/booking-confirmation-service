import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { isRecord } from '../../src/shared/type-guards.ts';
import { SAMPLE_BOOKING } from '../support/booking-backend.ts';
import { atLeast, requestJson, setConnectivity } from '../support/http-client.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

const SOURCE = path.resolve(import.meta.dirname, '../../src');

/** Runs a real entry point in its own process, unlike the reconstruction tests elsewhere. */
async function startProcess(entryPoint: string, environment: Record<string, string>) {
  const child = spawn(process.execPath, [path.join(SOURCE, entryPoint)], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: '0', LOG_LEVEL: 'info', ...environment },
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
    if (isRecord(entry) && typeof entry['url'] === 'string') {
      // Keep draining the pipe so that later log lines cannot block the child.
      child.stdout.resume();
      return { url: entry['url'], stop };
    }
  }
  throw new Error(`${entryPoint} exited before it was ready`);
}

const startPhone = (directory: string, port = '0') =>
  startProcess('guest-device/main.ts', { DATA_DIR: directory, PORT: port });

const startService = (directory: string, guestDeviceUrl: string) =>
  startProcess('main.ts', {
    DATA_DIR: directory,
    GUEST_DEVICE_URL: guestDeviceUrl,
    WORKER_POLL_INTERVAL_MS: '20',
    // Short enough to recover quickly if the crash happens in the middle of an attempt.
    DELIVERY_TIMEOUT_MS: '500',
    CLAIM_LEASE_MS: '1000',
    RETRY_INITIAL_DELAY_MS: '50',
    RETRY_MAX_DELAY_MS: '100',
  });

const readInbox = async (guestDeviceUrl: string): Promise<unknown> =>
  (await requestJson('GET', `${guestDeviceUrl}/messages`)).body;

const waitForDelivery = (serviceUrl: string, expected: object) =>
  vi.waitFor(
    async () => {
      const { body } = await requestJson('GET', `${serviceUrl}/bookings/R123/delivery`);
      expect(body).toMatchObject(expected);
    },
    { timeout: 10_000, interval: 20 },
  );

describe('real process crash', { timeout: 30_000 }, () => {
  it.each([
    { mode: 'offline', receivedBeforeCrash: 0 },
    { mode: 'losing-acknowledgements', receivedBeforeCrash: 1 },
  ])(
    'shows one confirmation after the service is killed while the phone is $mode',
    async ({ mode, receivedBeforeCrash }) => {
      const directory = await createTemporaryDirectory();
      const phone = await startPhone(await createTemporaryDirectory());
      const crashed = await startService(directory, phone.url);
      await setConnectivity(phone.url, mode);
      await requestJson('POST', `${crashed.url}/bookings`, SAMPLE_BOOKING);
      await waitForDelivery(crashed.url, { attempts: atLeast(2) });
      const inboxBeforeCrash = await readInbox(phone.url);
      await crashed.stop('SIGKILL');
      await setConnectivity(phone.url, 'online');

      const restarted = await startService(directory, phone.url);
      await waitForDelivery(restarted.url, { status: 'Acknowledged' });

      expect(inboxBeforeCrash).toHaveLength(receivedBeforeCrash);
      expect(await readInbox(phone.url)).toHaveLength(1);
    },
  );

  it('shows one confirmation after the phone is killed before its acknowledgement arrives', async () => {
    const directory = await createTemporaryDirectory();
    const crashed = await startPhone(directory);
    const service = await startService(await createTemporaryDirectory(), crashed.url);
    await setConnectivity(crashed.url, 'losing-acknowledgements');
    await requestJson('POST', `${service.url}/bookings`, SAMPLE_BOOKING);
    await waitForDelivery(service.url, { attempts: atLeast(2) });
    const inboxBeforeCrash = await readInbox(crashed.url);
    await crashed.stop('SIGKILL');

    const restarted = await startPhone(directory, new URL(crashed.url).port);
    await waitForDelivery(service.url, { status: 'Acknowledged' });

    expect(inboxBeforeCrash).toHaveLength(1);
    expect(await readInbox(restarted.url)).toEqual(inboxBeforeCrash);
  });

  it('exits cleanly on SIGTERM', async () => {
    const phone = await startPhone(await createTemporaryDirectory());
    const service = await startService(await createTemporaryDirectory(), phone.url);

    expect(await service.stop('SIGTERM')).toBe(0);
    expect(await phone.stop('SIGTERM')).toBe(0);
  });

  it('exits with an error when it cannot start', async () => {
    await expect(startService('/dev/null/data', 'http://127.0.0.1:3001')).rejects.toThrow(
      'exited before it was ready',
    );
  });
});
