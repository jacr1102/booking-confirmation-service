import type { ClaimedDelivery, DeliveryJobRepository } from '../application/ports.ts';
import {
  acknowledgeJob,
  claimJob,
  claimableFrom,
  isClaimedWith,
  rescheduleJob,
  selectNextClaimable,
  type Claim,
  type DeliveryJob,
} from '../domain/delivery-job.ts';
import type { JsonFileStore } from '../shared/json-file-store.ts';
import type { BookingState } from './booking-state.ts';

export class JsonDeliveryJobRepository implements DeliveryJobRepository {
  private readonly store: JsonFileStore<BookingState>;

  constructor(store: JsonFileStore<BookingState>) {
    this.store = store;
  }

  async claimNextDue(now: number, claim: Claim): Promise<ClaimedDelivery | undefined> {
    return this.store.update<ClaimedDelivery | undefined>((state) => {
      const dueJob = selectNextClaimable(state.deliveryJobs, now);
      const booking = state.bookings.find((item) => item.reservationId === dueJob?.reservationId);
      if (dueJob === undefined || booking === undefined) {
        return { result: undefined };
      }
      const job = claimJob(dueJob, claim);
      return {
        nextState: replaceJob(state, job),
        result: {
          job,
          confirmationCode: booking.confirmationCode,
          recoveredFromExpiredClaim: dueJob.status === 'Processing',
        },
      };
    });
  }

  async acknowledge(jobId: string, now: number): Promise<boolean> {
    return this.store.update((state) => {
      const job = getJob(state, jobId);
      if (job.status === 'Acknowledged') {
        return { result: false };
      }
      return { nextState: replaceJob(state, acknowledgeJob(job, now)), result: true };
    });
  }

  async scheduleRetry(jobId: string, claimToken: string, nextAttemptAt: string): Promise<boolean> {
    return this.store.update((state) => {
      const job = getJob(state, jobId);
      if (!isClaimedWith(job, claimToken)) {
        return { result: false };
      }
      return { nextState: replaceJob(state, rescheduleJob(job, nextAttemptAt)), result: true };
    });
  }

  async retryNow(reservationId: string, now: number): Promise<DeliveryJob | undefined> {
    return this.store.update<DeliveryJob | undefined>((state) => {
      const job = state.deliveryJobs.find((item) => item.reservationId === reservationId);
      if (job?.status !== 'Pending' || claimableFrom(job) <= now) {
        return { result: job };
      }
      const dueJob = rescheduleJob(job, new Date(now).toISOString());
      return { nextState: replaceJob(state, dueJob), result: dueJob };
    });
  }

  async findByReservationId(reservationId: string): Promise<DeliveryJob | undefined> {
    const { deliveryJobs } = await this.store.read();
    return deliveryJobs.find((job) => job.reservationId === reservationId);
  }

  async findAll(): Promise<readonly DeliveryJob[]> {
    return (await this.store.read()).deliveryJobs;
  }
}

function getJob(state: BookingState, jobId: string): DeliveryJob {
  const job = state.deliveryJobs.find((item) => item.id === jobId);
  if (job === undefined) {
    throw new Error(`Delivery job ${jobId} does not exist`);
  }
  return job;
}

function replaceJob(state: BookingState, updatedJob: DeliveryJob): BookingState {
  return {
    ...state,
    deliveryJobs: state.deliveryJobs.map((job) => (job.id === updatedJob.id ? updatedJob : job)),
  };
}
