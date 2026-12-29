import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startApplication } from '../../src/composition-root.ts';
import { loadConfig } from '../../src/config/config.ts';
import { isRecord } from '../../src/shared/type-guards.ts';
import { SAMPLE_BOOKING, silentLogger } from '../support/booking-backend.ts';
import { atLeast, requestJson, setConnectivity } from '../support/http-client.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

async function start(directory: string) {
  const config = loadConfig({
    PORT: '0',
    GUEST_DEVICE_PORT: '0',
    DATA_DIR: directory,
    WORKER_POLL_INTERVAL_MS: '10',
    DELIVERY_TIMEOUT_MS: '1000',
    CLAIM_LEASE_MS: '2000',
    RETRY_INITIAL_DELAY_MS: '20',
    RETRY_MAX_DELAY_MS: '40',
  });
  const application = await startApplication(config, silentLogger);
  onTestFinished(() => application.stop());
  const { bookingServiceUrl, guestDeviceUrl } = application;
  return {
    stop: () => application.stop(),
    setMode: (mode: string) => setConnectivity(guestDeviceUrl, mode),
    createBooking: () => requestJson('POST', `${bookingServiceUrl}/bookings`, SAMPLE_BOOKING),
    lookUp: async (code: string) => (await requestJson('GET', `${bookingServiceUrl}/${code}`)).body,
    delivery: async () =>
      (await requestJson('GET', `${bookingServiceUrl}/bookings/R123/delivery`)).body,
    inbox: async () => (await requestJson('GET', `${guestDeviceUrl}/messages`)).body,
  };
}

type Application = Awaited<ReturnType<typeof start>>;

const waitForDelivery = (application: Application, expected: object) =>
  vi.waitFor(
    async () => {
      expect(await application.delivery()).toMatchObject(expected);
    },
    { timeout: 5_000, interval: 10 },
  );

function firstCode(inbox: unknown): string {
  const message: unknown = Array.isArray(inbox) ? inbox[0] : undefined;
  if (!isRecord(message) || typeof message['confirmationCode'] !== 'string') {
    throw new Error('Expected a received confirmation');
  }
  return message['confirmationCode'];
}

describe('the whole application over HTTP', () => {
  it('delivers the code out of band, and the code resolves to the booking', async () => {
    const application = await start(await createTemporaryDirectory());

    const created = await application.createBooking();
    await waitForDelivery(application, { status: 'Acknowledged', attempts: 1 });

    expect(created.status).toBe(201);
    expect(created.body).not.toHaveProperty('confirmationCode');
    expect(await application.lookUp(firstCode(await application.inbox()))).toMatchObject(
      SAMPLE_BOOKING,
    );
  });

  it('keeps retrying while the guest is offline and delivers once they return', async () => {
    const application = await start(await createTemporaryDirectory());
    await application.setMode('offline');

    const created = await application.createBooking();
    await waitForDelivery(application, { attempts: atLeast(3) });
    const inboxWhileOffline = await application.inbox();
    await application.setMode('online');
    await waitForDelivery(application, { status: 'Acknowledged' });

    expect(created.status).toBe(201);
    expect(inboxWhileOffline).toEqual([]);
    expect(await application.inbox()).toHaveLength(1);
  });

  it('shows the confirmation once although acknowledgements were lost', async () => {
    const application = await start(await createTemporaryDirectory());
    await application.setMode('losing-acknowledgements');

    await application.createBooking();
    await waitForDelivery(application, { attempts: atLeast(3) });
    await application.setMode('online');
    await waitForDelivery(application, { status: 'Acknowledged' });

    expect(await application.inbox()).toHaveLength(1);
  });

  it('resumes a pending delivery after a restart', async () => {
    const directory = await createTemporaryDirectory();
    const original = await start(directory);
    await original.setMode('offline');
    await original.createBooking();
    await original.stop();

    const restarted = await start(directory);
    await waitForDelivery(restarted, { status: 'Acknowledged' });

    expect(await restarted.inbox()).toHaveLength(1);
  });

  it('refuses to start from a corrupted state file', async () => {
    const directory = await createTemporaryDirectory();
    await writeFile(path.join(directory, 'booking-state.json'), 'not json');

    await expect(start(directory)).rejects.toThrow('not valid JSON');
  });
});
