import { isSameBooking, type Booking, type BookingRequest } from '../domain/booking.ts';
import { allocateUniqueCode, type ConfirmationCodeGenerator } from '../domain/confirmation-code.ts';
import { createDeliveryJob, needsAttention, type DeliveryJob } from '../domain/delivery-job.ts';
import { BookingNotFoundError, ReservationConflictError } from '../domain/errors.ts';
import type { Clock } from '../shared/clock.ts';
import type { BookingRepository, CreateBookingOutcome, DeliveryJobRepository } from './ports.ts';

export type DeliveryStatus = DeliveryJob & { readonly needsAttention: boolean };

export interface BookingServiceDependencies {
  readonly bookings: BookingRepository;
  readonly deliveryJobs: DeliveryJobRepository;
  readonly clock: Clock;
  readonly generateCode: ConfirmationCodeGenerator;
  readonly generateId: () => string;
}

export class BookingService {
  private readonly dependencies: BookingServiceDependencies;

  constructor(dependencies: BookingServiceDependencies) {
    this.dependencies = dependencies;
  }

  /** Repeating a request is safe: it returns the original booking and schedules nothing new. */
  async createBooking(request: BookingRequest): Promise<CreateBookingOutcome> {
    const { bookings, clock, generateCode, generateId } = this.dependencies;
    const { reservationId, guest } = request;

    const outcome = await bookings.createIfAbsent(reservationId, (isCodeTaken) => {
      const now = clock.now();
      return {
        booking: {
          reservationId,
          guest,
          confirmationCode: allocateUniqueCode(generateCode, isCodeTaken),
          createdAt: new Date(now).toISOString(),
        },
        deliveryJob: createDeliveryJob(generateId(), reservationId, now),
      };
    });

    if (!outcome.created && !isSameBooking(outcome.booking, request)) {
      throw new ReservationConflictError();
    }
    return outcome;
  }

  async getBookingByCode(confirmationCode: string): Promise<Booking> {
    const booking = await this.dependencies.bookings.findByConfirmationCode(confirmationCode);
    if (booking === undefined) {
      throw new BookingNotFoundError();
    }
    return booking;
  }

  async getDeliveryStatus(reservationId: string): Promise<DeliveryStatus> {
    return toDeliveryStatus(
      await this.dependencies.deliveryJobs.findByReservationId(reservationId),
    );
  }

  /** Lets a person skip the current wait. The attempt itself is still made by the worker. */
  async retryDeliveryNow(reservationId: string): Promise<DeliveryStatus> {
    const { clock, deliveryJobs } = this.dependencies;
    return toDeliveryStatus(await deliveryJobs.retryNow(reservationId, clock.now()));
  }

  async getDeliveriesNeedingAttention(): Promise<readonly DeliveryStatus[]> {
    const jobs = await this.dependencies.deliveryJobs.findAll();
    return jobs.filter(needsAttention).map(toDeliveryStatus);
  }
}

function toDeliveryStatus(job: DeliveryJob | undefined): DeliveryStatus {
  if (job === undefined) {
    throw new BookingNotFoundError();
  }
  return { ...job, needsAttention: needsAttention(job) };
}
