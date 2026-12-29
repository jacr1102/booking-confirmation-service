import type { Booking } from '../domain/booking.ts';
import { isConfirmationCode } from '../domain/confirmation-code.ts';
import type { DeliveryJob } from '../domain/delivery-job.ts';
import { hasUniqueValues, isIsoTimestamp, isRecord } from '../shared/type-guards.ts';

/** Bookings and their delivery jobs share one document so that both change in one atomic write. */
export interface BookingState {
  readonly version: 1;
  readonly bookings: readonly Booking[];
  readonly deliveryJobs: readonly DeliveryJob[];
}

export const EMPTY_BOOKING_STATE: BookingState = { version: 1, bookings: [], deliveryJobs: [] };

export function isBookingState(value: unknown): value is BookingState {
  if (!isRecord(value) || value['version'] !== 1) {
    return false;
  }
  const { bookings, deliveryJobs } = value;
  if (!Array.isArray(bookings) || !bookings.every(isBooking)) {
    return false;
  }
  if (!Array.isArray(deliveryJobs) || !deliveryJobs.every(isDeliveryJob)) {
    return false;
  }
  return isConsistent(bookings, deliveryJobs);
}

/** Every booking has exactly one delivery job, and no identifier is used twice. */
function isConsistent(bookings: readonly Booking[], jobs: readonly DeliveryJob[]): boolean {
  const reservationIds = new Set(bookings.map((booking) => booking.reservationId));
  return (
    bookings.length === jobs.length &&
    reservationIds.size === bookings.length &&
    hasUniqueValues(bookings.map((booking) => booking.confirmationCode)) &&
    hasUniqueValues(jobs.map((job) => job.id)) &&
    hasUniqueValues(jobs.map((job) => job.reservationId)) &&
    jobs.every((job) => reservationIds.has(job.reservationId))
  );
}

function isBooking(value: unknown): value is Booking {
  return (
    isRecord(value) &&
    typeof value['reservationId'] === 'string' &&
    typeof value['guest'] === 'string' &&
    isConfirmationCode(value['confirmationCode']) &&
    isIsoTimestamp(value['createdAt'])
  );
}

function isAttemptCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isDeliveryJob(value: unknown): value is DeliveryJob {
  if (
    !isRecord(value) ||
    typeof value['id'] !== 'string' ||
    typeof value['reservationId'] !== 'string' ||
    !isAttemptCount(value['attempts'])
  ) {
    return false;
  }
  switch (value['status']) {
    case 'Pending':
      return isIsoTimestamp(value['nextAttemptAt']);
    case 'Processing':
      return (
        typeof value['claimedBy'] === 'string' &&
        typeof value['claimToken'] === 'string' &&
        isIsoTimestamp(value['leaseUntil'])
      );
    case 'Acknowledged':
      return isIsoTimestamp(value['acknowledgedAt']);
    default:
      return false;
  }
}
