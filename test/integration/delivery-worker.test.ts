import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DeliveryJobRepository } from '../../src/application/ports.ts';
import type { Acknowledgement, DeliveryChannel } from '../../src/delivery/delivery-channel.ts';
import { DeliveryWorker } from '../../src/delivery/delivery-worker.ts';
import { RetryPolicy } from '../../src/delivery/retry-policy.ts';
import { silentLogger } from '../support/booking-backend.ts';
import { FakeClock, TEST_EPOCH } from '../support/fake-clock.ts';
import { openRepositories, seedBooking, type Repositories } from '../support/repositories.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

type Deliver = DeliveryChannel['deliver'];

const acknowledge: Deliver = ({ messageId }) =>
  Promise.resolve({ acknowledgedMessageId: messageId });
const fail: Deliver = () => Promise.reject(new Error('guest device unreachable'));

const LEASE_MS = 30_000;
const isoAfter = (milliseconds: number) => new Date(TEST_EPOCH + milliseconds).toISOString();

async function openWithOneBooking(): Promise<Repositories> {
  const repositories = await openRepositories(await createTemporaryDirectory());
  await seedBooking(repositories, 1);
  return repositories;
}

function createWorker(
  { deliveryJobs }: { readonly deliveryJobs: DeliveryJobRepository },
  deliver: Deliver,
  { clock = new FakeClock(), deliveryTimeoutMs = 5_000, workerId = 'worker-1' } = {},
) {
  let nextClaim = 0;
  const channel = { deliver: vi.fn(deliver) };
  const worker = new DeliveryWorker({
    workerId,
    config: { pollIntervalMs: 1_000, deliveryTimeoutMs, claimLeaseMs: LEASE_MS },
    deliveryJobs,
    channel,
    retryPolicy: new RetryPolicy({ initialDelayMs: 2_000, maxDelayMs: 60_000 }, () => 0),
    clock,
    generateId: () => `${workerId}-claim-${++nextClaim}`,
    logger: silentLogger,
  });
  return { worker, channel, clock };
}

describe('DeliveryWorker.processNextJob', () => {
  it('delivers the confirmation and records the acknowledgement', async () => {
    const repositories = await openWithOneBooking();
    const { worker, channel } = createWorker(repositories, acknowledge);

    const processed = await worker.processNextJob();

    expect(processed).toBe(true);
    expect(channel.deliver).toHaveBeenCalledExactlyOnceWith(
      { messageId: 'delivery-1', reservationId: 'R1', confirmationCode: 'AAAA1' },
      expect.any(AbortSignal),
    );
    expect(await repositories.deliveryJobs.findByReservationId('R1')).toMatchObject({
      status: 'Acknowledged',
      acknowledgedAt: isoAfter(0),
    });
  });

  it('reports that nothing is due', async () => {
    const repositories = await openRepositories(await createTemporaryDirectory());

    expect(await createWorker(repositories, acknowledge).worker.processNextJob()).toBe(false);
  });

  it('backs off after each failure and reuses the same message ID until acknowledged', async () => {
    const repositories = await openWithOneBooking();
    const { worker, channel, clock } = createWorker(repositories, fail);
    const observedDelays: number[] = [];

    for (let attempt = 1; attempt <= 8; attempt += 1) {
      await worker.processNextJob();
      const job = await repositories.deliveryJobs.findByReservationId('R1');
      if (job?.status !== 'Pending') {
        throw new Error('Expected a pending job after a failed delivery');
      }
      const delay = Date.parse(job.nextAttemptAt) - clock.now();
      observedDelays.push(delay);
      clock.advance(delay - 1);
      expect(await worker.processNextJob()).toBe(false);
      clock.advance(1);
    }
    channel.deliver.mockImplementation(acknowledge);
    await worker.processNextJob();

    expect(observedDelays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    const messageIds = channel.deliver.mock.calls.map(([message]) => message.messageId);
    expect(messageIds).toHaveLength(9);
    expect(new Set(messageIds)).toEqual(new Set(['delivery-1']));
    clock.advance(24 * 60 * 60 * 1_000);
    expect(await worker.processNextJob()).toBe(false);
  });

  it('treats an acknowledgement for another message as a failure', async () => {
    const repositories = await openWithOneBooking();
    const { worker } = createWorker(repositories, () =>
      Promise.resolve({ acknowledgedMessageId: 'delivery-other' }),
    );

    await worker.processNextJob();

    expect(await repositories.deliveryJobs.findByReservationId('R1')).toMatchObject({
      status: 'Pending',
      nextAttemptAt: isoAfter(1_000),
    });
  });

  it('aborts a delivery that exceeds the timeout and retries it later', async () => {
    const repositories = await openWithOneBooking();
    const hang: Deliver = (_message, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('aborted'));
        });
      });
    const { worker } = createWorker(repositories, hang, { deliveryTimeoutMs: 10 });

    await worker.processNextJob();

    expect(await repositories.deliveryJobs.findByReservationId('R1')).toMatchObject({
      status: 'Pending',
    });
  });

  it('does not hold the storage lock while a delivery is in flight', async () => {
    const repositories = await openWithOneBooking();
    const inFlight = Promise.withResolvers<Acknowledgement>();
    const { worker, channel } = createWorker(repositories, () => inFlight.promise);

    const processing = worker.processNextJob();
    await vi.waitFor(() => {
      expect(channel.deliver).toHaveBeenCalled();
    });
    await seedBooking(repositories, 2);
    inFlight.resolve({ acknowledgedMessageId: 'delivery-1' });
    await processing;

    expect((await repositories.store.read()).bookings).toHaveLength(2);
  });

  it('delivers each job once when several workers share the repository', async () => {
    const repositories = await openRepositories(await createTemporaryDirectory());
    for (const number of [1, 2, 3, 4]) {
      await seedBooking(repositories, number);
    }
    const delivered: string[] = [];
    const record: Deliver = (message, signal) => {
      delivered.push(message.messageId);
      return acknowledge(message, signal);
    };
    const workers = ['A', 'B', 'C', 'D', 'E'].map(
      (workerId) => createWorker(repositories, record, { workerId }).worker,
    );

    await Promise.all(workers.map((worker) => worker.processNextJob()));

    expect(delivered.toSorted()).toEqual(['delivery-1', 'delivery-2', 'delivery-3', 'delivery-4']);
  });

  it('ignores the late failure of a worker whose job was acknowledged by another', async () => {
    const repositories = await openWithOneBooking();
    const clock = new FakeClock();
    const slowDelivery = Promise.withResolvers<Acknowledgement>();
    const slow = createWorker(repositories, () => slowDelivery.promise, {
      clock,
      workerId: 'slow',
    });
    const fast = createWorker(repositories, acknowledge, { clock, workerId: 'fast' });

    const slowProcessing = slow.worker.processNextJob();
    await vi.waitFor(() => {
      expect(slow.channel.deliver).toHaveBeenCalled();
    });
    clock.advance(LEASE_MS);
    await fast.worker.processNextJob();
    slowDelivery.reject(new Error('connection lost'));
    await slowProcessing;

    expect(await repositories.deliveryJobs.findByReservationId('R1')).toMatchObject({
      status: 'Acknowledged',
      attempts: 2,
    });
  });

  it('redelivers after the lease expires when the acknowledgement could not be stored', async () => {
    const repositories = await openWithOneBooking();
    const { worker, channel, clock } = createWorker(repositories, acknowledge);
    vi.spyOn(repositories.deliveryJobs, 'acknowledge').mockRejectedValueOnce(
      new Error('disk failure'),
    );

    await expect(worker.processNextJob()).rejects.toThrow('disk failure');
    const beforeExpiry = await worker.processNextJob();
    clock.advance(LEASE_MS);
    await worker.processNextJob();

    expect(beforeExpiry).toBe(false);
    expect(channel.deliver.mock.calls.map(([message]) => message.messageId)).toEqual([
      'delivery-1',
      'delivery-1',
    ]);
    expect(await repositories.deliveryJobs.findByReservationId('R1')).toMatchObject({
      status: 'Acknowledged',
    });
  });
});

/** File operations do not advance with fake timers, so polling tests use an in-memory stub. */
const stubRepository = (
  claimNextDue: DeliveryJobRepository['claimNextDue'],
): DeliveryJobRepository => ({
  claimNextDue,
  acknowledge: vi.fn(),
  retryNow: vi.fn(),
  findAll: vi.fn(),
  scheduleRetry: vi.fn(),
  findByReservationId: vi.fn(),
});

describe('DeliveryWorker lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls at the configured interval without overlapping cycles', async () => {
    vi.useFakeTimers();
    const pendingClaim = Promise.withResolvers<undefined>();
    const claimNextDue = vi.fn(() => pendingClaim.promise);
    const { worker } = createWorker({ deliveryJobs: stubRepository(claimNextDue) }, acknowledge);

    worker.start();
    await vi.advanceTimersByTimeAsync(5_000);
    const callsWhileFirstIsRunning = claimNextDue.mock.calls.length;
    pendingClaim.resolve(undefined);
    await vi.advanceTimersByTimeAsync(2_000);
    await worker.stop();
    await vi.advanceTimersByTimeAsync(5_000);

    expect(callsWhileFirstIsRunning).toBe(1);
    expect(claimNextDue).toHaveBeenCalledTimes(3);
  });

  it('keeps polling after a storage failure', async () => {
    vi.useFakeTimers();
    const claimNextDue = vi
      .fn(() => Promise.resolve(undefined))
      .mockRejectedValueOnce(new Error('disk failure'));
    const { worker } = createWorker({ deliveryJobs: stubRepository(claimNextDue) }, acknowledge);

    worker.start();
    await vi.advanceTimersByTimeAsync(1_000);
    await worker.stop();

    expect(claimNextDue).toHaveBeenCalledTimes(2);
  });

  it('finishes the delivery in flight before stopping and claims nothing more', async () => {
    const repositories = await openWithOneBooking();
    await seedBooking(repositories, 2);
    const inFlight = Promise.withResolvers<Acknowledgement>();
    const { worker, channel } = createWorker(repositories, () => inFlight.promise);
    worker.start();
    await vi.waitFor(() => {
      expect(channel.deliver).toHaveBeenCalled();
    });

    const stopping = worker.stop();
    inFlight.resolve({ acknowledgedMessageId: 'delivery-1' });
    await stopping;

    expect(channel.deliver).toHaveBeenCalledTimes(1);
    expect(await repositories.deliveryJobs.findByReservationId('R1')).toMatchObject({
      status: 'Acknowledged',
    });
    expect(await repositories.deliveryJobs.findByReservationId('R2')).toMatchObject({
      status: 'Pending',
    });
  });

  it('cannot be started twice', async () => {
    const { worker } = createWorker(await openWithOneBooking(), acknowledge);
    worker.start();

    expect(() => {
      worker.start();
    }).toThrow('only be started once');
    await worker.stop();
  });
});
