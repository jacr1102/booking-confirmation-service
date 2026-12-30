export interface ConfirmationMessage {
  /** Identical in every attempt to deliver the same confirmation. */
  readonly messageId: string;
  readonly reservationId: string;
  readonly confirmationCode: string;
}

export interface Acknowledgement {
  readonly acknowledgedMessageId: string;
}

/** Boundary to whatever carries a confirmation to the guest. */
export interface DeliveryChannel {
  /**
   * Resolves only with an acknowledgement from the guest device. Rejects on any other outcome,
   * including when `signal` aborts, in which case the message may or may not have arrived.
   */
  deliver(message: ConfirmationMessage, signal: AbortSignal): Promise<Acknowledgement>;
}
