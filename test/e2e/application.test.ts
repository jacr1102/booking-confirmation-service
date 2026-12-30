import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startBookingService } from '../../src/composition-root.ts';
import { loadConfig } from '../../src/config/config.ts';
import { startGuestDevice } from '../../src/guest-device/composition-root.ts';
import { readServerConfig } from '../../src/shared/environment.ts';
import type { RunningProgram } from '../../src/shared/run-program.ts';
import { isRecord } from '../../src/shared/type-guards.ts';
import { SAMPLE_BOOKING, silentLogger } from '../support/booking-backend.ts';
import { atLeast, requestJson, setConnectivity } from '../support/http-client.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

async function startPhone(directory: string, port = '0'): Promise<RunningProgram> {
  const config = readServerConfig({ PORT: port, DATA_DIR: directory }, 0);
  const phone = await startGuestDevice(config, silentLogger);
  onTestFinished(() => phone.stop());
  return phone;
}

async function startService(directory: string, guestDeviceUrl: string): Promise<RunningProgram> {
  const config = loadConfig({
    PORT: '0',
    DATA_DIR: directory,
    GUEST_DEVICE_URL: guestDeviceUrl,
    WORKER_POLL_INTERVAL_MS: '10',
    DELIVERY_TIMEOUT_MS: '1000',
    CLAIM_LEASE_MS: '2000',
    RETRY_INITIAL_DELAY_MS: '20',
    RETRY_MAX_DELAY_MS: '40',
  });
  const service = await startBookingService(config, silentLogger);
  onTestFinished(() => service.stop());
  return service;
}

/** Starts both programs with separate storage, as Docker Compose does. */
async function startBoth() {
  const phoneDirectory = await createTemporaryDirectory();
  const serviceDirectory = await createTemporaryDirectory();
  const phone = await startPhone(phoneDirectory);
  const service = await startService(serviceDirectory, phone.url);
  return { phone, phoneDirectory, service, serviceDirectory };
}

const createBooking = (service: RunningProgram) =>
  requestJson('POST', `${service.url}/bookings`, SAMPLE_BOOKING);

const readInbox = async (phone: RunningProgram): Promise<unknown> =>
  (await requestJson('GET', `${phone.url}/messages`)).body;

const waitForDelivery = (service: RunningProgram, expected: object) =>
  vi.waitFor(
    async () => {
      const { body } = await requestJson('GET', `${service.url}/bookings/R123/delivery`);
      expect(body).toMatchObject(expected);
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

describe('booking service and guest device over HTTP', () => {
  it('delivers the code out of band, and the code resolves to the booking', async () => {
    const { phone, service } = await startBoth();

    const created = await createBooking(service);
    await waitForDelivery(service, { status: 'Acknowledged', attempts: 1 });

    expect(created.status).toBe(201);
    expect(created.body).not.toHaveProperty('confirmationCode');
    const code = firstCode(await readInbox(phone));
    expect((await requestJson('GET', `${service.url}/${code}`)).body).toMatchObject(SAMPLE_BOOKING);
  });

  it('keeps retrying while the guest is offline and delivers once they return', async () => {
    const { phone, service } = await startBoth();
    await setConnectivity(phone.url, 'offline');

    const created = await createBooking(service);
    await waitForDelivery(service, { attempts: atLeast(3) });
    const inboxWhileOffline = await readInbox(phone);
    await setConnectivity(phone.url, 'online');
    await waitForDelivery(service, { status: 'Acknowledged' });

    expect(created.status).toBe(201);
    expect(inboxWhileOffline).toEqual([]);
    expect(await readInbox(phone)).toHaveLength(1);
  });

  it('shows the confirmation once although acknowledgements were lost', async () => {
    const { phone, service } = await startBoth();
    await setConnectivity(phone.url, 'losing-acknowledgements');

    await createBooking(service);
    await waitForDelivery(service, { attempts: atLeast(3) });
    await setConnectivity(phone.url, 'online');
    await waitForDelivery(service, { status: 'Acknowledged' });

    expect(await readInbox(phone)).toHaveLength(1);
  });

  it('delivers once the phone is switched on again after being completely off', async () => {
    const { phone, phoneDirectory, service } = await startBoth();
    await phone.stop();

    const created = await createBooking(service);
    await waitForDelivery(service, { attempts: atLeast(2) });
    const restartedPhone = await startPhone(phoneDirectory, new URL(phone.url).port);
    await waitForDelivery(service, { status: 'Acknowledged' });

    expect(created.status).toBe(201);
    expect(await readInbox(restartedPhone)).toHaveLength(1);
  });

  it('flags a delivery after ten failures but keeps retrying until it succeeds', async () => {
    const { phone, service } = await startBoth();
    await setConnectivity(phone.url, 'offline');

    await createBooking(service);
    await waitForDelivery(service, { needsAttention: true, attempts: atLeast(12) });
    await setConnectivity(phone.url, 'online');
    await waitForDelivery(service, { status: 'Acknowledged', needsAttention: false });

    expect(await readInbox(phone)).toHaveLength(1);
  });

  it('resumes a pending delivery after the service restarts', async () => {
    const { phone, service, serviceDirectory } = await startBoth();
    await setConnectivity(phone.url, 'offline');
    await createBooking(service);
    await service.stop();
    await setConnectivity(phone.url, 'online');

    const restartedService = await startService(serviceDirectory, phone.url);
    await waitForDelivery(restartedService, { status: 'Acknowledged' });

    expect(await readInbox(phone)).toHaveLength(1);
  });

  it('refuses to start from a corrupted state file', async () => {
    const directory = await createTemporaryDirectory();
    await writeFile(path.join(directory, 'booking-state.json'), 'not json');

    await expect(startService(directory, 'http://127.0.0.1:3001')).rejects.toThrow(
      'not valid JSON',
    );
  });
});
