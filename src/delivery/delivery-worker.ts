import type { Logger } from 'pino';
import type { ClaimedDelivery, DeliveryJobRepository } from '../application/ports.ts';
import type { WorkerConfig } from '../config/config.ts';
import { needsAttention } from '../domain/delivery-job.ts';
import type { Clock } from '../shared/clock.ts';
import type { DeliveryChannel } from './delivery-channel.ts';
import type { RetryPolicy } from './retry-policy.ts';

export interface DeliveryWorkerDependencies {
  readonly workerId: string;
  readonly config: WorkerConfig;
  readonly deliveryJobs: DeliveryJobRepository;
  readonly channel: DeliveryChannel;
  readonly retryPolicy: RetryPolicy;
  readonly clock: Clock;
  readonly generateId: () => string;
  readonly logger: Logger;
}

/**
 * Delivers persisted confirmations until each one is acknowledged.
 *
 * Storage is locked only inside the repository calls, never while a delivery is in flight.
 * If recording an outcome fails, the claim is simply left to expire: the job is then delivered
 * again with the same message ID, and the guest device recognizes the duplicate.
 */
export class DeliveryWorker {
  private readonly dependencies: DeliveryWorkerDependencies;
  private readonly logger: Logger;
  private state: 'idle' | 'running' | 'stopped' = 'idle';
  private pollTimer: NodeJS.Timeout | undefined;
  private currentCycle: Promise<void> = Promise.resolve();

  constructor(dependencies: DeliveryWorkerDependencies) {
    this.dependencies = dependencies;
    this.logger = dependencies.logger.child({ workerId: dependencies.workerId });
  }

  start(): void {
    if (this.state !== 'idle') {
      throw new Error('A delivery worker can only be started once');
    }
    this.state = 'running';
    this.schedulePoll(0);
  }

  /** Stops claiming jobs and waits for the delivery in flight, if any, to be recorded. */
  async stop(): Promise<void> {
    this.state = 'stopped';
    clearTimeout(this.pollTimer);
    await this.currentCycle;
  }

  /** Claims and attempts one due delivery. Returns false when nothing was due. */
  async processNextJob(): Promise<boolean> {
    const { clock, config, deliveryJobs, generateId, workerId } = this.dependencies;
    const now = clock.now();
    const delivery = await deliveryJobs.claimNextDue(now, {
      claimedBy: workerId,
      claimToken: generateId(),
      leaseUntil: new Date(now + config.claimLeaseMs).toISOString(),
    });
    if (delivery === undefined) {
      return false;
    }

    const { id, reservationId, attempts } = delivery.job;
    const logger = this.logger.child({ deliveryJobId: id, reservationId, attempt: attempts });
    if (delivery.recoveredFromExpiredClaim) {
      logger.warn('Recovered a delivery whose claim had expired');
    }
    logger.info('Delivery attempt started');

    try {
      await this.requestAcknowledgement(delivery);
    } catch (error) {
      await this.scheduleRetry(delivery, error, logger);
      return true;
    }
    const isFirst = await deliveryJobs.acknowledge(id, clock.now());
    logger.info(
      { status: 'Acknowledged' },
      isFirst ? 'Delivery acknowledged' : 'Repeated acknowledgement ignored',
    );
    return true;
  }

  private async requestAcknowledgement({ job, confirmationCode }: ClaimedDelivery): Promise<void> {
    const { channel, config } = this.dependencies;
    const { acknowledgedMessageId } = await channel.deliver(
      { messageId: job.id, reservationId: job.reservationId, confirmationCode },
      AbortSignal.timeout(config.deliveryTimeoutMs),
    );
    if (acknowledgedMessageId !== job.id) {
      throw new Error('The acknowledgement belongs to a different message');
    }
  }

  private async scheduleRetry(
    { job }: ClaimedDelivery,
    error: unknown,
    logger: Logger,
  ): Promise<void> {
    const { clock, deliveryJobs, retryPolicy } = this.dependencies;
    const nextAttemptAt = new Date(
      clock.now() + retryPolicy.nextDelayMs(job.attempts),
    ).toISOString();
    const isScheduled = await deliveryJobs.scheduleRetry(job.id, job.claimToken, nextAttemptAt);
    const details = { err: error, status: 'Pending', nextAttemptAt };
    if (!isScheduled) {
      logger.warn({ err: error }, 'Delivery failed after its claim was lost, result ignored');
    } else if (needsAttention({ ...job, status: 'Pending', nextAttemptAt })) {
      logger.error(details, 'Delivery needs attention, still retrying');
    } else {
      logger.warn(details, 'Delivery failed, retrying');
    }
  }

  /** The next poll is scheduled only after the current cycle ends, so cycles never overlap. */
  private schedulePoll(delayMs: number): void {
    this.pollTimer = setTimeout(() => {
      this.currentCycle = this.runCycle();
    }, delayMs);
  }

  private async runCycle(): Promise<void> {
    try {
      while (this.isRunning() && (await this.processNextJob())) {
        // Keep going until nothing is due or the worker is stopped.
      }
    } catch (error) {
      this.logger.error({ err: error }, 'Delivery cycle failed, trying again on the next poll');
    }
    if (this.isRunning()) {
      this.schedulePoll(this.dependencies.config.pollIntervalMs);
    }
  }

  private isRunning(): boolean {
    return this.state === 'running';
  }
}
