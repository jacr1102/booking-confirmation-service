import * as fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CorruptedStateError, JsonFileStore } from '../../src/shared/json-file-store.ts';
import { createTemporaryDirectory } from '../support/temporary-directory.ts';

// Keeps the real file system but lets a test make the final rename fail.
vi.mock('node:fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof fs>();
  return { ...original, rename: vi.fn(original.rename) };
});

interface Counter {
  readonly count: number;
}

const isCounter = (value: unknown): value is Counter =>
  typeof value === 'object' &&
  value !== null &&
  'count' in value &&
  typeof value.count === 'number';

async function createStore() {
  const filePath = path.join(await createTemporaryDirectory(), 'nested', 'counter.json');
  const createInstance = () =>
    new JsonFileStore<Counter>({ filePath, initialState: { count: 0 }, isValidState: isCounter });
  const store = createInstance();
  await store.initialize();
  return { store, filePath, createInstance };
}

const increment = (state: Counter) => ({
  nextState: { count: state.count + 1 },
  result: state.count + 1,
});

describe('JsonFileStore', () => {
  it('creates a missing file with the initial state', async () => {
    const { store } = await createStore();

    expect(await store.read()).toEqual({ count: 0 });
  });

  it('serializes concurrent read-modify-write operations', async () => {
    const { store } = await createStore();

    const results = await Promise.all(Array.from({ length: 25 }, () => store.update(increment)));

    expect(new Set(results).size).toBe(25);
    expect(await store.read()).toEqual({ count: 25 });
  });

  it('keeps committed data when a new instance opens the same file', async () => {
    const { store, createInstance } = await createStore();
    await store.update(increment);

    const reopened = createInstance();
    await reopened.initialize();

    expect(await reopened.read()).toEqual({ count: 1 });
  });

  it('does not write when an update changes nothing', async () => {
    const { store } = await createStore();
    vi.mocked(fs.rename).mockClear();

    const result = await store.update((state) => ({ result: state.count }));

    expect(result).toBe(0);
    expect(fs.rename).not.toHaveBeenCalled();
  });

  it('keeps the previous state and stays usable when the replacement fails', async () => {
    const { store, filePath } = await createStore();
    await store.update(increment);
    vi.mocked(fs.rename).mockRejectedValueOnce(new Error('disk failure'));

    await expect(store.update(increment)).rejects.toThrow('disk failure');

    expect(await store.read()).toEqual({ count: 1 });
    expect(await fs.readdir(path.dirname(filePath))).toEqual(['counter.json']);
    expect(await store.update(increment)).toBe(2);
  });

  it('keeps the previous state when the temporary file cannot be written', async () => {
    const { store, filePath } = await createStore();
    await fs.mkdir(`${filePath}.tmp`);

    await expect(store.update(increment)).rejects.toThrow('EISDIR');

    expect(await store.read()).toEqual({ count: 0 });
  });

  it('ignores a partial temporary file left behind by a crash', async () => {
    const { filePath, createInstance } = await createStore();
    await fs.writeFile(`${filePath}.tmp`, '{"count": 9');

    const reopened = createInstance();
    await reopened.initialize();

    expect(await reopened.update(increment)).toBe(1);
  });

  it.each([
    ['invalid JSON', '{"count": '],
    ['an unexpected structure', '{"total": 1}'],
  ])('refuses to start from %s and leaves the file untouched', async (_description, content) => {
    const { filePath, createInstance } = await createStore();
    await fs.writeFile(filePath, content);

    await expect(createInstance().initialize()).rejects.toThrow(CorruptedStateError);

    expect(await fs.readFile(filePath, 'utf8')).toBe(content);
  });
});
