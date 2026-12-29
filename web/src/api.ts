export interface BookingRequest {
  readonly reservationId: string;
  readonly guest: string;
}

export interface CreatedBooking extends BookingRequest {
  readonly createdAt: string;
}

export interface BookingDetails extends CreatedBooking {
  readonly confirmationCode: string;
}

export interface DeliveryStatus {
  readonly reservationId: string;
  readonly status: 'Pending' | 'Processing' | 'Acknowledged';
  readonly attempts: number;
  readonly needsAttention: boolean;
  readonly nextAttemptAt?: string;
  readonly acknowledgedAt?: string;
}

export interface ReceivedMessage {
  readonly messageId: string;
  readonly reservationId: string;
  readonly confirmationCode: string;
  readonly receivedAt: string;
}

export type ConnectivityMode = 'online' | 'offline' | 'losing-acknowledgements';

/** The booking service (`/api`) and the guest device (`/device`) are separate servers. */
export interface ApiClient {
  readonly createBooking: (request: BookingRequest) => Promise<CreatedBooking>;
  readonly findBooking: (code: string) => Promise<BookingDetails>;
  readonly getDelivery: (reservationId: string) => Promise<DeliveryStatus>;
  readonly getDeliveriesNeedingAttention: () => Promise<readonly DeliveryStatus[]>;
  readonly retryDelivery: (reservationId: string) => Promise<DeliveryStatus>;
  readonly getInbox: () => Promise<readonly ReceivedMessage[]>;
  readonly getConnectivity: () => Promise<ConnectivityMode>;
  readonly setConnectivity: (mode: ConnectivityMode) => Promise<ConnectivityMode>;
}

export const apiClient: ApiClient = {
  createBooking: (request) => send('POST', '/api/bookings', request),
  findBooking: (code) => send('GET', `/api/${encodeURIComponent(code)}`),
  getDelivery: (reservationId) =>
    send('GET', `/api/bookings/${encodeURIComponent(reservationId)}/delivery`),
  getDeliveriesNeedingAttention: () => send('GET', '/api/deliveries/needing-attention'),
  retryDelivery: (reservationId) =>
    send('POST', `/api/bookings/${encodeURIComponent(reservationId)}/delivery/retry`),
  getInbox: () => send('GET', '/device/messages'),
  getConnectivity: async () =>
    (await send<{ mode: ConnectivityMode }>('GET', '/device/connectivity')).mode,
  setConnectivity: async (mode) =>
    (await send<{ mode: ConnectivityMode }>('PUT', '/device/connectivity', { mode })).mode,
};

/** Response shapes are guaranteed by the backend's response schemas. */
async function send<Response>(method: string, url: string, payload?: object): Promise<Response> {
  const response = await fetch(url, {
    method,
    ...(payload && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return (await response.json()) as Response;
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ?? `The server answered with HTTP ${response.status}`;
  } catch {
    return `The server answered with HTTP ${response.status}`;
  }
}

export function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
