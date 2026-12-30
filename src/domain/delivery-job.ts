interface DeliveryJobBase {
  /** Stable across every attempt; it is also the message ID the guest device deduplicates by. */
  readonly id: string;
  readonly reservationId: string;
  /** Number of delivery attempts started so far. */
  readonly attempts: number;
}

export interface PendingDeliveryJob extends DeliveryJobBase {
  readonly status: 'Pending';
  readonly nextAttemptAt: string;
}

export interface ProcessingDeliveryJob extends DeliveryJobBase {
  readonly status: 'Processing';
  readonly claimedBy: string;
  readonly claimToken: string;
  readonly leaseUntil: string;
}

export interface AcknowledgedDeliveryJob extends DeliveryJobBase {
  readonly status: 'Acknowledged';
  readonly acknowledgedAt: string;
}

/** Each status carries only the fields that are meaningful for it. */
export type DeliveryJob = PendingDeliveryJob | ProcessingDeliveryJob | AcknowledgedDeliveryJob;

export type UnacknowledgedDeliveryJob = PendingDeliveryJob | ProcessingDeliveryJob;

export interface Claim {
  readonly claimedBy: string;
  readonly claimToken: string;
  readonly leaseUntil: string;
}

/**
 * Failed attempts after which a person should look at a delivery. With the default backoff this
 * takes about 2.5 to 5 minutes, enough for a brief loss of connection to resolve itself.
 */
export const ATTENTION_THRESHOLD = 10;

/** Derived rather than stored. It only informs people: automatic retries continue regardless. */
export function needsAttention(job: DeliveryJob): boolean {
  if (job.status === 'Acknowledged') {
    return false;
  }
  const failedAttempts = job.status === 'Processing' ? job.attempts - 1 : job.attempts;
  return failedAttempts >= ATTENTION_THRESHOLD;
}

export function createDeliveryJob(
  id: string,
  reservationId: string,
  now: number,
): PendingDeliveryJob {
  return {
    id,
    reservationId,
    status: 'Pending',
    attempts: 0,
    nextAttemptAt: new Date(now).toISOString(),
  };
}

/** The moment from which a job may be claimed: its schedule, or the end of an abandoned lease. */
export function claimableFrom(job: UnacknowledgedDeliveryJob): number {
  return Date.parse(job.status === 'Pending' ? job.nextAttemptAt : job.leaseUntil);
}

/** Picks the job that has been claimable the longest, so failing jobs cannot starve the others. */
export function selectNextClaimable(
  jobs: readonly DeliveryJob[],
  now: number,
): UnacknowledgedDeliveryJob | undefined {
  return jobs
    .filter((job) => job.status !== 'Acknowledged')
    .filter((job) => claimableFrom(job) <= now)
    .sort((left, right) => claimableFrom(left) - claimableFrom(right))[0];
}

export function claimJob(job: UnacknowledgedDeliveryJob, claim: Claim): ProcessingDeliveryJob {
  return {
    id: job.id,
    reservationId: job.reservationId,
    status: 'Processing',
    attempts: job.attempts + 1,
    ...claim,
  };
}

export function acknowledgeJob(
  job: UnacknowledgedDeliveryJob,
  now: number,
): AcknowledgedDeliveryJob {
  return {
    id: job.id,
    reservationId: job.reservationId,
    status: 'Acknowledged',
    attempts: job.attempts,
    acknowledgedAt: new Date(now).toISOString(),
  };
}

/** Only the current claim may reschedule a job; a stale worker's late failure must not. */
export function isClaimedWith(job: DeliveryJob, claimToken: string): job is ProcessingDeliveryJob {
  return job.status === 'Processing' && job.claimToken === claimToken;
}

export function rescheduleJob(
  job: UnacknowledgedDeliveryJob,
  nextAttemptAt: string,
): PendingDeliveryJob {
  return {
    id: job.id,
    reservationId: job.reservationId,
    status: 'Pending',
    attempts: job.attempts,
    nextAttemptAt,
  };
}
