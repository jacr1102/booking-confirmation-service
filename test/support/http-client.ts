import { expect } from 'vitest';

export interface JsonResponse {
  readonly status: number;
  readonly body: unknown;
}

export async function requestJson(
  method: 'GET' | 'POST' | 'PUT',
  url: string,
  payload?: object,
): Promise<JsonResponse> {
  const response = await fetch(url, {
    method,
    ...(payload && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  });
  return { status: response.status, body: await response.json() };
}

export const setConnectivity = (guestDeviceUrl: string, mode: string): Promise<JsonResponse> =>
  requestJson('PUT', `${guestDeviceUrl}/connectivity`, { mode });

/** Matches a counter that may keep growing between two polls. */
export const atLeast = (minimum: number): unknown =>
  expect.toSatisfy((value: number) => value >= minimum);
