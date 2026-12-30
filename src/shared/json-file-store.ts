import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { Mutex } from 'async-mutex';

export class CorruptedStateError extends Error {
  override readonly name = 'CorruptedStateError';
}

/** Result of a protected update. Omitting `nextState` means nothing changed, so nothing is written. */
export interface StateUpdate<State, Result> {
  readonly nextState?: State;
  readonly result: Result;
}

export interface JsonFileStoreOptions<State> {
  readonly filePath: string;
  readonly initialState: State;
  readonly isValidState: (value: unknown) => value is State;
}

/**
 * Keeps one JSON document on disk.
 *
 * - Updates are serialized by a mutex, so each read-modify-write sees the previous one.
 * - A new version is written to a temporary file, flushed, and then renamed over the current
 *   one. Readers and crash recovery therefore see either the old or the new document in full.
 * - The file is the only copy of the state: nothing is cached, so a failed write cannot leave
 *   memory and disk disagreeing.
 *
 * The mutex lives in this process. Two processes must not share the same file.
 */
export class JsonFileStore<State> {
  private readonly mutex = new Mutex();
  private readonly options: JsonFileStoreOptions<State>;
  private readonly temporaryPath: string;

  constructor(options: JsonFileStoreOptions<State>) {
    this.options = options;
    this.temporaryPath = `${options.filePath}.tmp`;
  }

  /** Creates the file on first use, and fails on an unreadable one instead of replacing it. */
  async initialize(): Promise<void> {
    await this.mutex.runExclusive(async () => {
      await mkdir(path.dirname(this.options.filePath), { recursive: true });
      try {
        await this.read();
      } catch (error) {
        if (!isFileNotFound(error)) {
          throw error;
        }
        await this.replaceFile(this.options.initialState);
      }
    });
  }

  /** Needs no lock: the atomic rename guarantees a complete document. */
  async read(): Promise<State> {
    const content = await readFile(this.options.filePath, 'utf8');
    let value: unknown;
    try {
      value = JSON.parse(content);
    } catch (error) {
      throw new CorruptedStateError(`${this.options.filePath} is not valid JSON`, { cause: error });
    }
    if (!this.options.isValidState(value)) {
      throw new CorruptedStateError(
        `${this.options.filePath} does not have the expected structure`,
      );
    }
    return value;
  }

  /** Runs a read-modify-write operation that no other update can interleave with. */
  async update<Result>(operation: (state: State) => StateUpdate<State, Result>): Promise<Result> {
    return this.mutex.runExclusive(async () => {
      const { nextState, result } = operation(await this.read());
      if (nextState !== undefined) {
        await this.replaceFile(nextState);
      }
      return result;
    });
  }

  private async replaceFile(state: State): Promise<void> {
    try {
      const file = await open(this.temporaryPath, 'w', 0o600);
      try {
        await file.writeFile(`${JSON.stringify(state, null, 2)}\n`, 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(this.temporaryPath, this.options.filePath);
    } catch (error) {
      await this.discardTemporaryFile();
      throw error;
    }
    await flushDirectory(path.dirname(this.options.filePath));
  }

  private async discardTemporaryFile(): Promise<void> {
    try {
      await rm(this.temporaryPath, { force: true });
    } catch {
      // The leftover is never read and the next write truncates it. The original write error,
      // which the caller is about to receive, is the one that matters.
    }
  }
}

/** Makes the rename itself survive a power loss. Windows cannot open directories for this. */
async function flushDirectory(directory: string): Promise<void> {
  if (process.platform === 'win32') {
    return;
  }
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function isFileNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
