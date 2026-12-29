import { useCallback, useState } from 'react';
import { toErrorMessage, type ApiClient, type DeliveryStatus } from '../api.ts';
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
  const { data: delivery, error: pollingError } = usePolling(load);
  const [isRetrying, setIsRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string>();

  const retryNow = async (): Promise<void> => {
    setIsRetrying(true);
    setRetryError(undefined);
    try {
      await api.retryDelivery(reservationId);
    } catch (failure) {
      setRetryError(toErrorMessage(failure));
    } finally {
      setIsRetrying(false);
    }
  };

  const error = retryError ?? pollingError;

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
      {delivery?.needsAttention === true && (
        <div className="attention">
          <p>
            <strong>Needs attention.</strong> The phone has not acknowledged this confirmation.
            Retries continue automatically.
          </p>
          <button type="button" disabled={isRetrying} onClick={() => void retryNow()}>
            {isRetrying ? 'Requesting…' : 'Retry now'}
          </button>
        </div>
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
  const isKnown = known.some(
    (retry) => retry.attempt === attempts && retry.nextAttemptAt === nextAttemptAt,
  );
  if (nextAttemptAt === undefined || attempts === 0 || isKnown) {
    return known;
  }
  // A manual retry reschedules the wait that is already listed, so that entry is replaced.
  const others = known.filter((retry) => retry.attempt !== attempts);
  const waitSeconds = Math.max(0, Math.round((Date.parse(nextAttemptAt) - Date.now()) / 1_000));
  return [...others, { attempt: attempts, waitSeconds, nextAttemptAt }];
}

function formatTime(timestamp: string): string {
  return new Date(timestamp).toLocaleTimeString();
}
