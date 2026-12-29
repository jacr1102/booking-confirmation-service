import { useEffect, useState } from 'react';
import { toErrorMessage } from './api.ts';

const POLL_INTERVAL_MS = 1_000;

export interface PollingState<Data> {
  readonly data: Data | undefined;
  readonly error: string | undefined;
}

/** Calls `load` every second while mounted. `load` must be stable between renders. */
export function usePolling<Data>(load: () => Promise<Data>): PollingState<Data> {
  const [state, setState] = useState<PollingState<Data>>({ data: undefined, error: undefined });

  useEffect(() => {
    let isActive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async (): Promise<void> => {
      try {
        const data = await load();
        if (isActive) {
          setState({ data, error: undefined });
        }
      } catch (error) {
        if (isActive) {
          setState((previous) => ({ data: previous.data, error: toErrorMessage(error) }));
        }
      }
      if (isActive) {
        timer = setTimeout(() => void poll(), POLL_INTERVAL_MS);
      }
    };
    void poll();

    return () => {
      isActive = false;
      clearTimeout(timer);
    };
  }, [load]);

  return state;
}
