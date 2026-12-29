import { useCallback, useState } from 'react';
import type { ApiClient, DeliveryStatus } from '../api.ts';
import { usePolling } from '../use-polling.ts';

interface ScheduledRetry {
  readonly attempt: number;
  readonly waitSeconds: number;
  readonly nextAttemptAt: string;
}

interface DeliveryTrackerProps {
  readonly api: ApiClient;
  readonly reservationId: string;
}

/** Shows what the service reports. The retry history is what this page has observed so far. */
export function DeliveryTracker({ api, reservationId }: DeliveryTrackerProps) {
  const [retries, setRetries] = useState<readonly ScheduledRetry[]>([]);
  const load = useCallback(async () => {
    const delivery = await api.getDelivery(reservationId);
    setRetries((known) => recordRetry(known, delivery));
    return delivery;
  }, [api, reservationId]);
  const { data: delivery, error } = usePolling(load);

  return (
    <li className="delivery">
      <h3>{reservationId}</h3>
      {error !== undefined && <p role="alert">{error}</p>}
      {delivery === undefined ? (
        <p>Loading…</p>
      ) : (
        <p>
          <span className={`badge ${delivery.status.toLowerCase()}`}>{delivery.status}</span>{' '}
          {delivery.attempts} {delivery.attempts === 1 ? 'attempt' : 'attempts'}
          {delivery.acknowledgedAt !== undefined &&
            `, acknowledged at ${formatTime(delivery.acknowledgedAt)}`}
        </p>
      )}
      {retries.length > 0 && (
        <ol aria-label={`Retries for ${reservationId}`}>
          {retries.map(({ attempt, waitSeconds, nextAttemptAt }) => (
            <li key={attempt}>
              Attempt {attempt} failed, next one at {formatTime(nextAttemptAt)} (about {waitSeconds}{' '}
              s later)
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

function recordRetry(
  known: readonly ScheduledRetry[],
  { attempts, nextAttemptAt }: DeliveryStatus,
): readonly ScheduledRetry[] {
  const isNew = attempts > 0 && known.every((retry) => retry.attempt !== attempts);
  if (nextAttemptAt === undefined || !isNew) {
    return known;
  }
  const waitSeconds = Math.max(0, Math.round((Date.parse(nextAttemptAt) - Date.now()) / 1_000));
  return [...known, { attempt: attempts, waitSeconds, nextAttemptAt }];
}

function formatTime(timestamp: string): string {
  return new Date(timestamp).toLocaleTimeString();
}
