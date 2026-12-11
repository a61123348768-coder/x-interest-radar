import { describe, expect, it } from 'vitest';
import { analyzeBookmarks } from '../src/analyzer';
import { mergeArchives } from '../src/merge';
import { parseXArchive } from '../src/parser';
import { createEmptyState, createMemoryStorageAdapter, createStateRepository } from '../src/storage';

function populatedState(schemaVersion = 3) {
  const parsed = parseXArchive({
    export_metadata: { schema_version: schemaVersion, exported_at: '2026-11-06' },
    bookmarks: [{ tweet_id: '1', full_text: 'Python 教程' }],
  });
  const edits = { themes: { '1': 'learning' as const }, scores: { '1': { startupCost: 5 } } };
  return {
    ...mergeArchives(createEmptyState(), parsed).state,
    edits,
    analysis: analyzeBookmarks(parsed.bookmarks, edits),
  };
}

describe('state repository', () => {
  it('returns empty state before the first save', async () => {
    const repository = createStateRepository(createMemoryStorageAdapter());

    expect(await repository.loadState()).toEqual({
      metadata: null,
      bookmarks: [],
      bookmarkObservedAt: {},
      edits: {},
      analysis: null,
    });
  });

  it.each([2, 3])('round-trips a schema %s snapshot without sharing mutable state', async (schemaVersion) => {
    const adapter = createMemoryStorageAdapter();
    const repository = createStateRepository(adapter);
    const state = populatedState(schemaVersion);
    const beforeSave = structuredClone(state);
    const save = repository.saveState(state, { revision: 0, generation: null });
    state.bookmarks[0].text = 'Caller mutation';
    state.edits.scores['1'].startupCost = 0;
    await save;

    const reopened = createStateRepository(adapter);
    const loaded = await reopened.loadState();
    expect(loaded).toEqual(beforeSave);

    loaded.bookmarks[0].text = 'Loaded mutation';
    expect(await reopened.loadState()).toEqual(beforeSave);
  });

  it('atomically clears bookmarks, metadata, analysis, and manual edits', async () => {
    const adapter = createMemoryStorageAdapter();
    const repository = createStateRepository(adapter);
    await repository.saveState(populatedState(), { revision: 0, generation: null });
    expect((await repository.loadState()).bookmarks[0]?.id).toBe('1');
    await repository.clearState();

    const reopened = createStateRepository(adapter);
    expect(await reopened.loadState()).toEqual({
      metadata: null,
      bookmarks: [],
      bookmarkObservedAt: {},
      edits: {},
      analysis: null,
    });
    await reopened.clearState();
    expect(await reopened.loadState()).toEqual(createEmptyState());
  });

  it('allows only one concurrent replacement at the same revision across repositories', async () => {
    const adapter = createMemoryStorageAdapter();
    const first = createStateRepository(adapter);
    const second = createStateRepository(adapter);
    const version = await first.loadSnapshot();
    const results = await Promise.allSettled([
      first.saveState(populatedState(), version),
      second.saveState(createEmptyState(), version),
    ]);

    expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
    expect((await second.loadState()).bookmarks.map(({ id }) => id)).toEqual(['1']);
  });

  it('retains a versioned empty snapshot after clear so stale replacement fails', async () => {
    const adapter = createMemoryStorageAdapter();
    const writer = createStateRepository(adapter);
    const clearingTab = createStateRepository(adapter);
    const initial = await writer.loadSnapshot();
    await writer.saveState(populatedState(), initial);
    const stale = await writer.loadSnapshot();
    await clearingTab.clearState(stale);

    const cleared = await writer.loadSnapshot();
    expect(cleared.state).toEqual(createEmptyState());
    expect(cleared.revision).toBeGreaterThan(stale.revision);
    expect(cleared.generation).not.toBe(stale.generation);
    await expect(writer.saveState(stale.state, stale)).rejects.toThrow('其他页面');
    expect(await clearingTab.loadState()).toEqual(createEmptyState());
  });

  it('keeps the complete snapshot when clearing fails', async () => {
    const adapter = createMemoryStorageAdapter();
    let unavailable = false;
    const repository = createStateRepository({
      ...adapter,
      update: async (change) => {
        if (unavailable) throw new Error('Storage unavailable');
        return adapter.update(change);
      },
    });
    const state = populatedState();
    await repository.saveState(state, { revision: 0, generation: null });
    unavailable = true;

    await expect(repository.clearState()).rejects.toThrow('Storage unavailable');
    expect(await repository.loadState()).toEqual(state);
  });

  it('clears a snapshot even when its preceding save is still in progress', async () => {
    const adapter = createMemoryStorageAdapter();
    let allowWrite!: () => void;
    const waitForWrite = new Promise<void>((resolve) => { allowWrite = resolve; });
    const repository = createStateRepository({
      ...adapter,
      update: async (change) => {
        await waitForWrite;
        return adapter.update(change);
      },
    });
    const save = repository.saveState(populatedState(), { revision: 0, generation: null });
    const clear = repository.clearState();
    allowWrite();
    await Promise.all([save, clear]);

    expect(await repository.loadState()).toEqual(createEmptyState());
  });

  it.each([null, { id: '1', text: null }, { id: '1', text: 'Text', raw: [] }])(
    'rejects a stored malformed bookmark %j',
    async (bookmark) => {
      const adapter = createMemoryStorageAdapter();
      const repository = createStateRepository({
        ...adapter,
        read: async () => ({ version: 1, state: { ...populatedState(), bookmarks: [bookmark] } }),
      });
      await expect(repository.loadState()).rejects.toThrow('损坏');
    },
  );

  it('drops incompatible analysis from a valid snapshot and preserves bookmarks and edits', async () => {
    const adapter = createMemoryStorageAdapter();
    const { bookmarkFieldObservations, ...state } = populatedState();
    const repository = createStateRepository({
      ...adapter,
      read: async () => ({ version: 1, state: { ...state, analysis: { ...state.analysis, version: 999 } } }),
    });

    expect(await repository.loadState()).toEqual({ ...state, analysis: null });
  });

  it('drops current-version analysis with malformed nested evidence or opportunities', async () => {
    const adapter = createMemoryStorageAdapter();
    const state = populatedState();
    const { classifications, opportunities } = state.analysis;
    const malformed = [
      { classifications: [{ ...classifications[0], tags: [null] }] },
      { opportunities: [null] },
      { opportunities: [{ ...opportunities[0], signals: [{ ...opportunities[0].signals[0], evidence: [null] }] }] },
    ];

    for (const patch of malformed) {
      const repository = createStateRepository({
        ...adapter,
        read: async () => ({ version: 1, state: { ...state, analysis: { ...state.analysis, ...patch } } }),
      });
      expect(await repository.loadState()).toEqual({ ...state, analysis: null });
    }
  });

  it('rejects stored snapshots with an unsupported version or missing state', async () => {
    const adapter = createMemoryStorageAdapter();
    const repository = createStateRepository({ ...adapter, read: async () => ({ version: 999, state: populatedState() }) });
    await expect(repository.loadState()).rejects.toThrow('999');

    const damaged = createStateRepository({ ...adapter, read: async () => ({ version: 1 }) });
    await expect(damaged.loadState()).rejects.toThrow('损坏');
  });
});
