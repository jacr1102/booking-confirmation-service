import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { HttpDeliveryChannel } from '../../src/delivery/http-delivery-channel.ts';
import { createGuestDeviceApp } from '../../src/guest-device/guest-device-app.ts';
import {
  EMPTY_GUEST_INBOX,
  GuestInbox,
  isGuestInboxState,
  type GuestInboxState,
} from '../../src/guest-device/guest-inbox.ts';
import { JsonFileStore } from '../../src/shared/json-file-store.ts';
import { silentLogger } from '../support/booking-backend.ts';
import { FakeClock } from '../support/fake-clock.ts';
import { setConnectivity } from '../support/http-client.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

const MESSAGE = { messageId: 'delivery-1', reservationId: 'R123', confirmationCode: 'A2B34' };
const RECEIVED = { ...MESSAGE, receivedAt: '2030-01-01T00:00:00.000Z' };

async function openGuestDevice(directory: string): Promise<FastifyInstance> {
  const store = new JsonFileStore<GuestInboxState>({
    filePath: path.join(directory, 'inbox.json'),
    initialState: EMPTY_GUEST_INBOX,
    isValidState: isGuestInboxState,
  });
  await store.initialize();
  return createGuestDeviceApp(new GuestInbox(store, new FakeClock()), silentLogger);
}

const send = (app: FastifyInstance, payload: object) =>
  app.inject({ method: 'POST', url: '/messages', payload });

const readInbox = async (app: FastifyInstance): Promise<unknown> =>
  (await app.inject({ method: 'GET', url: '/messages' })).json();

describe('guest device', () => {
  it('stores a message and acknowledges it by ID', async () => {
    const app = await openGuestDevice(await createTemporaryDirectory());

    const response = await send(app, MESSAGE);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ acknowledgedMessageId: 'delivery-1' });
    expect(await readInbox(app)).toEqual([RECEIVED]);
  });

  it('acknowledges a duplicate again without showing it twice', async () => {
    const app = await openGuestDevice(await createTemporaryDirectory());

    const responses = await Promise.all([send(app, MESSAGE), send(app, MESSAGE)]);

    expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200]);
    expect(await readInbox(app)).toEqual([RECEIVED]);
  });

  it('still recognizes a duplicate after the device restarts', async () => {
    const directory = await createTemporaryDirectory();
    await send(await openGuestDevice(directory), MESSAGE);

    const restarted = await openGuestDevice(directory);
    const response = await send(restarted, MESSAGE);

    expect(response.statusCode).toBe(200);
    expect(await readInbox(restarted)).toEqual([RECEIVED]);
  });

  it('refuses a known message ID with different content', async () => {
    const app = await openGuestDevice(await createTemporaryDirectory());
    await send(app, MESSAGE);

    const response = await send(app, { ...MESSAGE, confirmationCode: 'ZZZZZ' });

    expect(response.statusCode).toBe(409);
    expect(await readInbox(app)).toEqual([RECEIVED]);
  });

  it('does not acknowledge a message it could not store', async () => {
    const directory = await createTemporaryDirectory();
    const app = await openGuestDevice(directory);
    await mkdir(path.join(directory, 'inbox.json.tmp'));

    const response = await send(app, MESSAGE);

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });
  });

  it.each([
    ['/messages', 'POST', { messageId: 'delivery-1' }],
    ['/connectivity', 'PUT', { mode: 'asleep' }],
  ] as const)('validates the body of %s', async (url, method, payload) => {
    const app = await openGuestDevice(await createTemporaryDirectory());

    expect((await app.inject({ method, url, payload })).statusCode).toBe(400);
  });

  it.each([
    ['another version', { version: 2, messages: [] }],
    ['a malformed message', { version: 1, messages: [{ messageId: 'delivery-1' }] }],
    ['a duplicated message ID', { version: 1, messages: [RECEIVED, RECEIVED] }],
  ])('considers an inbox file with %s corrupted', (_description, state) => {
    expect(isGuestInboxState(state)).toBe(false);
  });
});

describe('delivery over the simulated HTTP channel', () => {
  async function connect() {
    const app = await openGuestDevice(await createTemporaryDirectory());
    const url = await app.listen({ host: '127.0.0.1', port: 0 });
    onTestFinished(() => app.close());
    const channel = new HttpDeliveryChannel(url);
    const deliver = (message = MESSAGE) => channel.deliver(message, AbortSignal.timeout(2_000));
    return { app, url, deliver };
  }

  it('returns the acknowledgement of an online device', async () => {
    const { deliver } = await connect();

    expect(await deliver()).toEqual({ acknowledgedMessageId: 'delivery-1' });
  });

  it('fails while the device is offline, which receives nothing', async () => {
    const { app, url, deliver } = await connect();
    await setConnectivity(url, 'offline');

    await expect(deliver()).rejects.toThrow('fetch failed');

    expect(await readInbox(app)).toEqual([]);
  });

  it('fails when the acknowledgement is lost, although the device has the message', async () => {
    const { app, url, deliver } = await connect();
    await setConnectivity(url, 'losing-acknowledgements');

    await expect(deliver()).rejects.toThrow('fetch failed');

    expect(await readInbox(app)).toEqual([RECEIVED]);
  });

  it('fails when the device refuses the message', async () => {
    const { deliver } = await connect();
    await deliver();

    await expect(deliver({ ...MESSAGE, confirmationCode: 'ZZZZZ' })).rejects.toThrow('HTTP 409');
  });

  it('fails when a success response carries no acknowledgement', async () => {
    const channel = new HttpDeliveryChannel('http://guest-device.invalid');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ status: 'ok' }));

    await expect(channel.deliver(MESSAGE, AbortSignal.timeout(2_000))).rejects.toThrow(
      'without a valid acknowledgement',
    );
  });
});
