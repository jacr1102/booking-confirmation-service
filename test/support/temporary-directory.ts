import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';

/** Creates an isolated directory that is removed when the current test ends. */
export async function createTemporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), 'booking-confirmation-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return directory;
}
