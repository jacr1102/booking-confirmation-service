import { describe, expect, it } from 'vitest';
import type { Claim } from '../../src/domain/delivery-job.ts';
import { TEST_EPOCH } from '../support/fake-clock.ts';
import { openRepositories, seedBooking } from '../support/repositories.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

const LEASE_MS = 30_000;
const LEASE_END = TEST_EPOCH + LEASE_MS;
const RETRY_AT = new Date(LEASE_END + 1_000).toISOString();

const claimBy = (claimToken: string, now: number = TEST_EPOCH): Claim => ({
  claimedBy: `worker-${claimToken}`,
  claimToken,
  leaseUntil: new Date(now + LEASE_MS).toISOString(),
});

async function openWithOneBooking() {
  const directory = await createTemporaryDirectory();
  const repositories = await openRepositories(directory);
  await seedBooking(repositories, 1);
  const currentJob = () => repositories.deliveryJobs.findByReservationId('R1');
  return { directory, currentJob, ...repositories };
}

describe('claiming delivery jobs', () => {
  it('persists the claim and counts the attempt', async () => {
    const { deliveryJobs, currentJob } = await openWithOneBooking();

    const claimed = await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));

    expect(claimed).toMatchObject({ confirmationCode: 'AAAA1', recoveredFromExpiredClaim: false });
    expect(await currentJob()).toEqual({
      id: 'delivery-1',
      reservationId: 'R1',
      status: 'Processing',
      attempts: 1,
      claimedBy: 'worker-A',
      claimToken: 'A',
      leaseUntil: new Date(LEASE_END).toISOString(),
    });
  });

  it('gives a job to only one of many concurrent claimants', async () => {
    const { deliveryJobs } = await openWithOneBooking();

    const claims = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        deliveryJobs.claimNextDue(TEST_EPOCH, claimBy(String(index))),
      ),
    );

    expect(claims.filter((claim) => claim !== undefined)).toHaveLength(1);
  });

  it('does not claim a job before it is due', async () => {
    const repositories = await openRepositories(await createTemporaryDirectory());
    await seedBooking(repositories, 1, TEST_EPOCH + 1);

    const early = await repositories.deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));
    const onTime = await repositories.deliveryJobs.claimNextDue(TEST_EPOCH + 1, claimBy('A'));

    expect(early).toBeUndefined();
    expect(onTime?.job.id).toBe('delivery-1');
  });

  it('claims the job that has waited longest first', async () => {
    const repositories = await openRepositories(await createTemporaryDirectory());
    await seedBooking(repositories, 1, TEST_EPOCH - 1_000);
    await seedBooking(repositories, 2, TEST_EPOCH - 5_000);

    const claimed = await repositories.deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));

    expect(claimed?.job.id).toBe('delivery-2');
  });

  it('recovers a claimed job only once its lease has expired', async () => {
    const { deliveryJobs } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));

    const duringLease = await deliveryJobs.claimNextDue(LEASE_END - 1, claimBy('B', LEASE_END));
    const afterLease = await deliveryJobs.claimNextDue(LEASE_END, claimBy('B', LEASE_END));

    expect(duringLease).toBeUndefined();
    expect(afterLease).toMatchObject({
      recoveredFromExpiredClaim: true,
      job: { id: 'delivery-1', claimToken: 'B', attempts: 2 },
    });
  });

  it('recovers an expired claim after a restart', async () => {
    const { directory, deliveryJobs } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));

    const restarted = await openRepositories(directory);
    const recovered = await restarted.deliveryJobs.claimNextDue(LEASE_END, claimBy('B'));

    expect(recovered?.recoveredFromExpiredClaim).toBe(true);
  });
});

describe('scheduling a retry', () => {
  it('persists the next attempt so that it survives a restart', async () => {
    const { directory, deliveryJobs } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));

    const scheduled = await deliveryJobs.scheduleRetry('delivery-1', 'A', RETRY_AT);

    expect(scheduled).toBe(true);
    const restarted = await openRepositories(directory);
    expect(await restarted.deliveryJobs.findByReservationId('R1')).toEqual({
      id: 'delivery-1',
      reservationId: 'R1',
      status: 'Pending',
      attempts: 1,
      nextAttemptAt: RETRY_AT,
    });
  });

  it('rejects a stale claim token after another worker took over', async () => {
    const { deliveryJobs, currentJob } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));
    await deliveryJobs.claimNextDue(LEASE_END, claimBy('B', LEASE_END));

    const scheduled = await deliveryJobs.scheduleRetry('delivery-1', 'A', RETRY_AT);

    expect(scheduled).toBe(false);
    expect(await currentJob()).toMatchObject({ status: 'Processing', claimToken: 'B' });
  });

  it('cannot revert an acknowledged job', async () => {
    const { deliveryJobs, currentJob } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));
    await deliveryJobs.acknowledge('delivery-1', TEST_EPOCH);

    const scheduled = await deliveryJobs.scheduleRetry('delivery-1', 'A', RETRY_AT);

    expect(scheduled).toBe(false);
    expect(await currentJob()).toMatchObject({ status: 'Acknowledged' });
  });
});

describe('acknowledging a delivery', () => {
  it('is terminal: the job is never claimed again', async () => {
    const { deliveryJobs } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));

    await deliveryJobs.acknowledge('delivery-1', TEST_EPOCH);

    const farFuture = TEST_EPOCH + 365 * 24 * 60 * 60 * 1_000;
    expect(await deliveryJobs.claimNextDue(farFuture, claimBy('B'))).toBeUndefined();
  });

  it('is idempotent and keeps the first acknowledgement time', async () => {
    const { deliveryJobs, currentJob } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));

    const first = await deliveryJobs.acknowledge('delivery-1', TEST_EPOCH);
    const second = await deliveryJobs.acknowledge('delivery-1', TEST_EPOCH + 5_000);

    expect([first, second]).toEqual([true, false]);
    expect(await currentJob()).toEqual({
      id: 'delivery-1',
      reservationId: 'R1',
      status: 'Acknowledged',
      attempts: 1,
      acknowledgedAt: new Date(TEST_EPOCH).toISOString(),
    });
  });

  it('accepts a late acknowledgement from a worker whose claim was taken over', async () => {
    const { deliveryJobs, currentJob } = await openWithOneBooking();
    await deliveryJobs.claimNextDue(TEST_EPOCH, claimBy('A'));
    await deliveryJobs.claimNextDue(LEASE_END, claimBy('B', LEASE_END));

    await deliveryJobs.acknowledge('delivery-1', LEASE_END + 1);
    const failureFromB = await deliveryJobs.scheduleRetry('delivery-1', 'B', RETRY_AT);

    expect(failureFromB).toBe(false);
    expect(await currentJob()).toMatchObject({ status: 'Acknowledged' });
  });

  it('fails for a job that does not exist', async () => {
    const { deliveryJobs } = await openWithOneBooking();

    await expect(deliveryJobs.acknowledge('unknown', TEST_EPOCH)).rejects.toThrow('does not exist');
  });
});
