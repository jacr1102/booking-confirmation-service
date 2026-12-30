import type { Booking } from '../domain/booking.ts';
import type {
  Claim,
  DeliveryJob,
  PendingDeliveryJob,
  ProcessingDeliveryJob,
} from '../domain/delivery-job.ts';

export interface NewBookingRecord {
  readonly booking: Booking;
  readonly deliveryJob: PendingDeliveryJob;
}

export interface CreateBookingOutcome {
  readonly created: boolean;
  readonly booking: Booking;
}

export interface BookingRepository {
  /**
   * Atomically returns the existing booking for the reservation or stores the new booking
   * together with its delivery job. `createRecord` runs inside the protected operation, so
   * the uniqueness answer it gets from `isCodeTaken` still holds when the record is written.
   */
  createIfAbsent(
    reservationId: string,
    createRecord: (isCodeTaken: (code: string) => boolean) => NewBookingRecord,
  ): Promise<CreateBookingOutcome>;
  findByConfirmationCode(confirmationCode: string): Promise<Booking | undefined>;
}

export interface ClaimedDelivery {
  readonly job: ProcessingDeliveryJob;
  readonly confirmationCode: string;
  /** True when the job was taken over from a claim whose lease had expired. */
  readonly recoveredFromExpiredClaim: boolean;
}

export interface DeliveryJobRepository {
  /** Atomically claims one due job, so concurrent callers never receive the same one. */
  claimNextDue(now: number, claim: Claim): Promise<ClaimedDelivery | undefined>;
  /** Terminal and idempotent. Returns false when the job was already acknowledged. */
  acknowledge(jobId: string, now: number): Promise<boolean>;
  /** Returns false, changing nothing, when `claimToken` no longer owns the job. */
  scheduleRetry(jobId: string, claimToken: string, nextAttemptAt: string): Promise<boolean>;
  /**
   * Makes a pending job due at `now` unless it already is. A job that is being delivered or is
   * acknowledged stays as it is. Returns the resulting job, or undefined if there is none.
   */
  retryNow(reservationId: string, now: number): Promise<DeliveryJob | undefined>;
  findByReservationId(reservationId: string): Promise<DeliveryJob | undefined>;
  findAll(): Promise<readonly DeliveryJob[]>;
}
