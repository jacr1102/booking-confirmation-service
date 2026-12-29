import { useCallback, useState } from 'react';
import { toErrorMessage, type ApiClient, type ConnectivityMode } from '../api.ts';
import { usePolling } from '../use-polling.ts';

const MODES: readonly { readonly mode: ConnectivityMode; readonly label: string }[] = [
  { mode: 'online', label: 'Online' },
  { mode: 'offline', label: 'Offline' },
  { mode: 'losing-acknowledgements', label: 'Receives, but acknowledgements get lost' },
];

export function GuestDevice({ api }: { readonly api: ApiClient }) {
  // Shown only until the next poll, so the control reacts at once but the device has the last word.
  const [requestedMode, setRequestedMode] = useState<ConnectivityMode>();
  const [error, setError] = useState<string>();
  const loadMode = useCallback(async () => {
    const mode = await api.getConnectivity();
    setRequestedMode(undefined);
    return mode;
  }, [api]);
  const connectivity = usePolling(loadMode);
  const inbox = usePolling(api.getInbox);

  const changeMode = async (mode: ConnectivityMode): Promise<void> => {
    setRequestedMode(mode);
    setError(undefined);
    try {
      await api.setConnectivity(mode);
    } catch (failure) {
      setRequestedMode(undefined);
      setError(toErrorMessage(failure));
    }
  };

  const pollingError = connectivity.error ?? inbox.error;
  const shownError =
    error ?? (pollingError && `The phone is switched off or unreachable. ${pollingError}`);

  return (
    <section aria-labelledby="device-heading" className="device">
      <h2 id="device-heading">Guest’s phone (simulated)</h2>
      <fieldset>
        <legend>Connection</legend>
        {MODES.map(({ mode, label }) => (
          <label key={mode} className="option">
            <input
              type="radio"
              name="connectivity"
              checked={(requestedMode ?? connectivity.data) === mode}
              onChange={() => void changeMode(mode)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {shownError !== undefined && <p role="alert">{shownError}</p>}
      <h3>Inbox</h3>
      {inbox.data === undefined && <p>Loading…</p>}
      {inbox.data?.length === 0 && <p>No confirmations received yet.</p>}
      <ul aria-label="Received confirmations">
        {inbox.data?.map((message) => (
          <li key={message.messageId} className="message">
            Reservation {message.reservationId}: your confirmation code is{' '}
            <strong>{message.confirmationCode}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
