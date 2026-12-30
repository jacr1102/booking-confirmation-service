export class ReservationConflictError extends Error {
  override readonly name = 'ReservationConflictError';

  constructor() {
    super('This reservationId already exists with different booking data.');
  }
}

export class BookingNotFoundError extends Error {
  override readonly name = 'BookingNotFoundError';

  constructor() {
    super('No booking matches the request.');
  }
}

export class ConfirmationCodeUnavailableError extends Error {
  override readonly name = 'ConfirmationCodeUnavailableError';

  constructor() {
    super('No unused confirmation code could be allocated.');
  }
}
