import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient, DeliveryStatus } from '../src/api.ts';
import { App } from '../src/App.tsx';

const CREATED_AT = '2030-01-01T00:00:00.000Z';
const booking = { reservationId: 'R123', guest: 'jc@example.com', createdAt: CREATED_AT };
const message = {
  messageId: 'delivery-1',
  reservationId: 'R123',
  confirmationCode: 'A2B34',
  receivedAt: CREATED_AT,
};

const flaggedDelivery: DeliveryStatus = {
  reservationId: 'R900',
  status: 'Pending',
  attempts: 10,
  needsAttention: true,
  nextAttemptAt: CREATED_AT,
};

function createApi(overrides: Partial<ApiClient> = {}): ApiClient {
  return {
    createBooking: vi.fn(() => Promise.resolve(booking)),
    findBooking: vi.fn(() => Promise.resolve({ ...booking, confirmationCode: 'A2B34' })),
    getDelivery: vi.fn(() =>
      Promise.resolve<DeliveryStatus>({
        reservationId: 'R123',
        status: 'Pending',
        attempts: 0,
        needsAttention: false,
      }),
    ),
    getDeliveriesNeedingAttention: vi.fn(() => Promise.resolve([])),
    retryDelivery: vi.fn(() => Promise.resolve(flaggedDelivery)),
    getInbox: vi.fn(() => Promise.resolve([])),
    getConnectivity: vi.fn(() => Promise.resolve('online' as const)),
    setConnectivity: vi.fn((mode) => Promise.resolve(mode)),
    ...overrides,
  };
}

const createBooking = () => userEvent.click(screen.getByRole('button', { name: 'Create booking' }));

afterEach(() => {
  cleanup();
});

describe('App', () => {
  it('shows the creation response, which has no confirmation code', async () => {
    const api = createApi();
    render(<App api={api} />);

    await createBooking();

    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('"reservationId": "R123"');
    expect(status.textContent).not.toContain('confirmationCode');
    expect(api.createBooking).toHaveBeenCalledWith({
      reservationId: 'R123',
      guest: 'jc@example.com',
    });
  });

  it('shows a rejected booking as an error and tracks no delivery', async () => {
    const api = createApi({ createBooking: () => Promise.reject(new Error('Already exists')) });
    render(<App api={api} />);

    await createBooking();

    expect((await screen.findByRole('alert')).textContent).toBe('Already exists');
    expect(api.getDelivery).not.toHaveBeenCalled();
  });

  it('shows failed attempts and the next scheduled retry', async () => {
    const api = createApi({
      getDelivery: () =>
        Promise.resolve({
          reservationId: 'R123',
          status: 'Pending',
          attempts: 2,
          needsAttention: false,
          nextAttemptAt: new Date(Date.now() + 4_000).toISOString(),
        }),
    });
    render(<App api={api} />);

    await createBooking();

    const retries = await screen.findByRole('list', { name: 'Retries for R123' });
    expect(within(retries).getByRole('listitem').textContent).toMatch(
      /Attempt 2 failed.*about 4 s later/,
    );
  });

  it('lists a delivery that needs attention and retries it on request', async () => {
    const api = createApi({
      getDeliveriesNeedingAttention: () => Promise.resolve([flaggedDelivery]),
      getDelivery: () => Promise.resolve(flaggedDelivery),
    });
    render(<App api={api} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Retry now' }));

    expect(screen.getByRole('heading', { name: 'R900' })).toBeDefined();
    expect(api.retryDelivery).toHaveBeenCalledExactlyOnceWith('R900');
  });

  it('offers no manual retry while a delivery is still within its normal attempts', async () => {
    render(<App api={createApi()} />);

    await createBooking();

    await screen.findByText('Pending');
    expect(screen.queryByRole('button', { name: 'Retry now' })).toBeNull();
  });

  it('shows confirmations from the guest device only', async () => {
    const api = createApi({ getInbox: () => Promise.resolve([message]) });
    render(<App api={api} />);

    const inbox = screen.getByRole('list', { name: 'Received confirmations' });

    expect(await within(inbox).findByText('A2B34')).toBeDefined();
  });

  it('switches the guest device offline', async () => {
    const api = createApi();
    render(<App api={api} />);

    await userEvent.click(screen.getByRole('radio', { name: 'Offline' }));

    expect(api.setConnectivity).toHaveBeenCalledExactlyOnceWith('offline');
  });

  it('reports that the phone is unreachable', async () => {
    const api = createApi({ getInbox: () => Promise.reject(new Error('Failed to fetch')) });
    render(<App api={api} />);

    expect((await screen.findByRole('alert')).textContent).toBe(
      'The phone is switched off or unreachable.',
    );
    expect(screen.getByText('Not available while the phone is unreachable.')).toBeDefined();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('finds a booking by its confirmation code', async () => {
    const api = createApi();
    render(<App api={api} />);

    await userEvent.type(screen.getByLabelText('Confirmation code'), 'a2b34');
    await userEvent.click(screen.getByRole('button', { name: 'Find booking' }));

    const details = await screen.findByLabelText('Booking details');
    expect(details.textContent).toContain('jc@example.com');
    await waitFor(() => {
      expect(api.findBooking).toHaveBeenCalledWith('a2b34');
    });
  });
});
