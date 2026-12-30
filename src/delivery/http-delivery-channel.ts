import { isRecord } from '../shared/type-guards.ts';
import type { Acknowledgement, ConfirmationMessage, DeliveryChannel } from './delivery-channel.ts';

export class HttpDeliveryChannel implements DeliveryChannel {
  private readonly messagesUrl: URL;

  constructor(guestDeviceUrl: string) {
    this.messagesUrl = new URL('/messages', guestDeviceUrl);
  }

  async deliver(message: ConfirmationMessage, signal: AbortSignal): Promise<Acknowledgement> {
    const response = await fetch(this.messagesUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(message),
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`The guest device answered with HTTP ${response.status}`);
    }
    const body = await response.json();
    if (!isRecord(body) || typeof body['acknowledgedMessageId'] !== 'string') {
      throw new Error('The guest device answered without a valid acknowledgement');
    }
    return { acknowledgedMessageId: body['acknowledgedMessageId'] };
  }
}
