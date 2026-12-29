export interface BookingRequest {
  readonly reservationId: string;
  /** Contact identifier of the guest, such as an email address. */
  readonly guest: string;
}

export interface Booking extends BookingRequest {
  readonly confirmationCode: string;
  readonly createdAt: string;
}

export function isSameBooking(booking: Booking, request: BookingRequest): boolean {
  return booking.reservationId === request.reservationId && booking.guest === request.guest;
}
