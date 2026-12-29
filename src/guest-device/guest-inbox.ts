import type { Clock } from '../shared/clock.ts';
import type { JsonFileStore } from '../shared/json-file-store.ts';
import { hasUniqueValues, isIsoTimestamp, isRecord } from '../shared/type-guards.ts';

export interface IncomingMessage {
  readonly messageId: string;
  readonly reservationId: string;
  readonly confirmationCode: string;
}

export interface ReceivedMessage extends IncomingMessage {
  readonly receivedAt: string;
}

/** Everything the simulated device remembers, stored apart from the booking backend's state. */
export interface GuestInboxState {
  readonly version: 1;
  readonly messages: readonly ReceivedMessage[];
}

export const EMPTY_GUEST_INBOX: GuestInboxState = { version: 1, messages: [] };

export class MessageConflictError extends Error {
  override readonly name = 'MessageConflictError';

  constructor() {
    super('This messageId was already received with different content.');
  }
}

/** The confirmations the guest can see. Each message ID appears at most once. */
export class GuestInbox {
  private readonly store: JsonFileStore<GuestInboxState>;
  private readonly clock: Clock;

  constructor(store: JsonFileStore<GuestInboxState>, clock: Clock) {
    this.store = store;
    this.clock = clock;
  }

  /**
   * Stores the message unless it is already known, so by the time this resolves it is safe to
   * acknowledge. Returns false for a duplicate, which the guest does not see again.
   */
  async receive(message: IncomingMessage): Promise<boolean> {
    return this.store.update((state) => {
      const known = state.messages.find((item) => item.messageId === message.messageId);
      if (known !== undefined) {
        if (!hasSameContent(known, message)) {
          throw new MessageConflictError();
        }
        return { result: false };
      }
      const received = { ...message, receivedAt: new Date(this.clock.now()).toISOString() };
      return { nextState: { ...state, messages: [...state.messages, received] }, result: true };
    });
  }

  async list(): Promise<readonly ReceivedMessage[]> {
    return (await this.store.read()).messages;
  }
}

function hasSameContent(known: ReceivedMessage, message: IncomingMessage): boolean {
  return (
    known.reservationId === message.reservationId &&
    known.confirmationCode === message.confirmationCode
  );
}

export function isGuestInboxState(value: unknown): value is GuestInboxState {
  if (!isRecord(value) || value['version'] !== 1) {
    return false;
  }
  const { messages } = value;
  return (
    Array.isArray(messages) &&
    messages.every(isReceivedMessage) &&
    hasUniqueValues(messages.map((message) => message.messageId))
  );
}

function isReceivedMessage(value: unknown): value is ReceivedMessage {
  return (
    isRecord(value) &&
    typeof value['messageId'] === 'string' &&
    typeof value['reservationId'] === 'string' &&
    typeof value['confirmationCode'] === 'string' &&
    isIsoTimestamp(value['receivedAt'])
  );
}
