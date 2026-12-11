import { ANALYSIS_VERSION, type AnalysisResult, type UserEdits } from './analyzer';
import { SCORE_DIMENSION_LABELS } from './scoring';
import { OPPORTUNITY_LABELS, THEME_LABELS } from './taxonomy';
import {
  bookmarkContentFields,
  bookmarkFolderFields,
  isSupportedArchiveSchemaVersion,
  type ArchiveMetadata,
  type Bookmark,
  type BookmarkFieldObservations,
} from './types';

export interface AppState {
  metadata: ArchiveMetadata | null;
  // Private redaction inputs, including earlier imports from other accounts.
  accountIds?: string[];
  bookmarks: Bookmark[];
  // Per-tweet last-seen time with the originating export time as a fallback.
  bookmarkObservedAt?: Record<string, string | null>;
  bookmarkFieldObservations?: Record<string, BookmarkFieldObservations>;
  edits: UserEdits;
  analysis: AnalysisResult | null;
}

const SNAPSHOT_VERSION = 1;
const DATABASE_NAME = 'x-interest-radar';
const DATABASE_VERSION = 1;
const STORE_NAME = 'state';
const STATE_KEY = 'current';

interface StateVersion {
  revision: number;
  generation: string | null;
}

export interface StateSnapshot extends StateVersion {
  state: AppState;
}

interface Snapshot extends StateSnapshot {
  version: typeof SNAPSHOT_VERSION;
}

export class StateConflictError extends Error {
  constructor(readonly current: StateSnapshot) {
    super('本地数据已在其他页面更新。');
  }
}

export interface StateStorageAdapter {
  read(): Promise<unknown>;
  update(change: (current: unknown) => Snapshot): Promise<Snapshot>;
}

export function createEmptyState(): AppState {
  return { metadata: null, bookmarks: [], bookmarkObservedAt: {}, edits: {}, analysis: null };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function isNullableDate(value: unknown): boolean {
  return value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
}

function isNullableCount(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

function isArrayOf(value: unknown, check: (item: unknown) => boolean): boolean {
  if (!Array.isArray(value)) return false;
  for (const item of value) {
    if (!check(item)) return false;
  }
  return true;
}

function isAuthor(value: unknown): boolean {
  return value === null || (isRecord(value)
    && ['userId', 'screenName', 'name', 'profileImageUrl'].every((key) => isNullableString(value[key]))
    && (value.verified === null || typeof value.verified === 'boolean')
    && isNullableCount(value.followersCount));
}

function isBookmark(value: unknown): value is Bookmark {
  if (!isRecord(value) || typeof value.id !== 'string' || !/^\d+$/.test(value.id) || typeof value.text !== 'string') {
    return false;
  }
  return isRecord(value.raw)
    && value.raw.tweet_id === value.id
    && ['language', 'status', 'sortIndex'].every((key) => isNullableString(value[key]))
    && ['createdAt', 'firstSeenAt', 'lastSeenAt', 'contentUpdatedAt', 'foldersUpdatedAt']
      .every((key) => isNullableDate(value[key]))
    && (value.entityUrls === undefined || isArrayOf(value.entityUrls, (url) => typeof url === 'string'))
    && isAuthor(value.author)
    && isRecord(value.metrics)
    && Object.values(value.metrics).every((count) => count !== null && isNullableCount(count))
    && ['urls', 'domains', 'hashtags', 'folders', 'folderIds']
      .every((key) => isArrayOf(value[key], (item) => typeof item === 'string'))
    && isArrayOf(value.mentions, (item) => isRecord(item) && isNullableString(item.screenName) && isNullableString(item.userId))
    && isArrayOf(value.media, (item) => isRecord(item)
      && ['type', 'url', 'altText', 'thumbnailUrl'].every((key) => isNullableString(item[key]))
      && isNullableCount(item.durationMs)
      && isArrayOf(item.variants, (variant) => isRecord(variant) && typeof variant.url === 'string'
        && isNullableString(variant.contentType) && isNullableCount(variant.bitrate)))
    && (value.quotedTweet === null || (isRecord(value.quotedTweet)
      && isNullableString(value.quotedTweet.id) && isNullableString(value.quotedTweet.status)
      && typeof value.quotedTweet.text === 'string' && isAuthor(value.quotedTweet.author)))
    && (value.card === null || (isRecord(value.card) && isCard(value.card)));
}

function isCard(value: Record<string, unknown>): boolean {
  return ['type', 'url', 'title', 'description'].every((key) => isNullableString(value[key]));
}

function isMetadata(value: unknown): boolean {
  return value === null || (isRecord(value) && isSupportedArchiveSchemaVersion(value.schemaVersion)
    && isNullableDate(value.exportedAt)
    && ['accountId', 'screenName', 'kind'].every((key) => isNullableString(value[key])));
}

const bookmarkMergeFieldSet = new Set<string>([...bookmarkContentFields, ...bookmarkFolderFields]);

function isFieldObservations(value: unknown): boolean {
  return isRecord(value) && Object.values(value).every((fields) => isRecord(fields)
    && Object.entries(fields).every(([field, observation]) => bookmarkMergeFieldSet.has(field)
      && isRecord(observation) && isNullableDate(observation.observedAt) && isNullableDate(observation.updatedAt)));
}

function hasStateData(value: unknown): value is Omit<AppState, 'analysis'> & { analysis?: unknown } {
  return isRecord(value)
    && isMetadata(value.metadata)
    && (value.accountIds === undefined || isArrayOf(value.accountIds, (id) => typeof id === 'string' && /^\d+$/.test(id)))
    && isArrayOf(value.bookmarks, isBookmark)
    && isRecord(value.edits)
    && (value.bookmarkObservedAt === undefined || (
      isRecord(value.bookmarkObservedAt) && Object.values(value.bookmarkObservedAt).every(isNullableDate)
    ))
    && (value.bookmarkFieldObservations === undefined || isFieldObservations(value.bookmarkFieldObservations));
}

const scoreDimensions = Object.keys(SCORE_DIMENSION_LABELS);
const evidenceSources = new Set(['text', 'hashtag', 'quotedTweet', 'card', 'domain', 'url', 'author', 'manual', 'none']);

function isEvidence(value: unknown): boolean {
  return isRecord(value)
    && typeof value.source === 'string' && evidenceSources.has(value.source)
    && typeof value.value === 'string'
    && (value.bookmarkId === undefined || typeof value.bookmarkId === 'string');
}

function isThemeMatch(value: unknown): value is Record<string, unknown> {
  return isRecord(value)
    && typeof value.id === 'string' && Object.hasOwn(THEME_LABELS, value.id)
    && typeof value.label === 'string' && isArrayOf(value.evidence, isEvidence);
}

function isClassification(value: unknown): boolean {
  return isRecord(value) && typeof value.bookmarkId === 'string' && isThemeMatch(value.primaryTheme)
    && isArrayOf(value.tags, isThemeMatch) && isArrayOf(value.keywords, isEvidence);
}

function isCount(value: unknown): boolean {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function hasCountedBookmarks(value: Record<string, unknown>): boolean {
  return isCount(value.count) && isArrayOf(value.bookmarkIds, (id) => typeof id === 'string');
}

function isAggregate(value: unknown): boolean {
  return isRecord(value) && typeof value.value === 'string' && hasCountedBookmarks(value);
}

function isScore(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function isDimensionScore(value: unknown): boolean {
  return isRecord(value) && isScore(value.value) && isScore(value.estimatedValue)
    && typeof value.reason === 'string' && typeof value.edited === 'boolean' && isArrayOf(value.evidence, isEvidence);
}

function isOpportunitySignal(value: unknown): boolean {
  return isRecord(value) && typeof value.kind === 'string' && Object.hasOwn(OPPORTUNITY_LABELS, value.kind)
    && typeof value.label === 'string' && isArrayOf(value.evidence, isEvidence);
}

function isOpportunity(value: unknown): boolean {
  if (!isRecord(value) || typeof value.bookmarkId !== 'string' || !isRecord(value.score)) return false;
  const { dimensions, total } = value.score;
  return isScore(total) && isRecord(dimensions) && scoreDimensions.every((key) => isDimensionScore(dimensions[key]))
    && isArrayOf(value.signals, isOpportunitySignal);
}

function isCurrentAnalysis(value: unknown): value is AnalysisResult {
  return isRecord(value)
    && value.version === ANALYSIS_VERSION && isCount(value.totalBookmarks)
    && isArrayOf(value.classifications, isClassification)
    && isArrayOf(value.themes, (theme) => isThemeMatch(theme) && hasCountedBookmarks(theme))
    && ['keywords', 'authors', 'domains', 'timeline'].every((key) => isArrayOf(value[key], isAggregate))
    && isArrayOf(value.opportunities, isOpportunity);
}

function readRevision(value: unknown): StateVersion {
  if (value === undefined) return { revision: 0, generation: null };
  if (!isRecord(value) || !Number.isInteger(value.version)) throw new Error('本地收藏数据已损坏，无法读取。');
  if (value.version !== SNAPSHOT_VERSION) throw new Error(`不支持本地收藏数据版本 ${value.version}。`);
  if (value.revision === undefined && value.generation === undefined) return { revision: 0, generation: null };
  const { revision, generation } = value;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0
    || (generation !== null && (typeof generation !== 'string' || !/^[0-9a-f]{32}$/.test(generation)))) {
    throw new Error('本地收藏数据版本记录已损坏。');
  }
  return { revision, generation };
}

function readSnapshot(value: unknown): StateSnapshot {
  const version = readRevision(value);
  if (value === undefined) return { ...version, state: createEmptyState() };
  if (!isRecord(value) || !hasStateData(value.state)) throw new Error('本地收藏数据已损坏，无法读取。');

  // Existing v1 snapshots can omit field observations. Merge initializes them from the saved bookmarks.
  // Analysis is a cache and can be rebuilt from the preserved bookmarks and manual edits.
  const state = value.state;
  return {
    ...version,
    state: structuredClone({ ...state, analysis: isCurrentAnalysis(state.analysis) ? state.analysis : null }),
  };
}

function checkVersion(raw: unknown, current: StateVersion, expected: StateVersion) {
  if (current.revision !== expected.revision || current.generation !== expected.generation) {
    throw new StateConflictError(readSnapshot(raw));
  }
}

export function createStateRepository(adapter: StateStorageAdapter) {
  let pending = Promise.resolve();

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  }

  const loadSnapshot = () => enqueue(async () => readSnapshot(await adapter.read()));

  return {
    loadSnapshot,
    loadState: async () => (await loadSnapshot()).state,
    async saveState(state: AppState, expected: StateVersion): Promise<StateSnapshot> {
      const copy = structuredClone(state);
      const { revision: expectedRevision, generation: expectedGeneration } = expected;
      return enqueue(() => adapter.update((raw) => {
        const { revision, generation } = readRevision(raw);
        checkVersion(raw, { revision, generation }, { revision: expectedRevision, generation: expectedGeneration });
        return { version: SNAPSHOT_VERSION, revision: revision + 1, generation, state: copy };
      }));
    },
    clearState: (expected?: StateVersion | 'unreadable'): Promise<StateSnapshot> => enqueue(() => adapter.update((raw) => {
      if (expected === 'unreadable') {
        let recovered: StateSnapshot | undefined;
        try {
          recovered = readSnapshot(raw);
        } catch {
          // A confirmed recovery clear may replace an unreadable snapshot.
        }
        if (recovered) throw new StateConflictError(recovered);
      }
      const current = expected === 'unreadable' ? { revision: 0, generation: null } : readRevision(raw);
      if (expected && expected !== 'unreadable') checkVersion(raw, current, expected);
      const generation = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      return { version: SNAPSHOT_VERSION, revision: current.revision + 1, generation, state: createEmptyState() };
    })),
  };
}

export function createMemoryStorageAdapter(): StateStorageAdapter {
  let value: Snapshot | undefined;
  return {
    read: async () => value,
    update: async (change) => {
      const next = change(value);
      value = structuredClone(next);
      return next;
    },
  };
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('此浏览器无法使用 IndexedDB，本地收藏数据暂不可用。'));
      return;
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let blocked = false;
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onerror = () => reject(request.error ?? new Error('无法打开本地收藏数据库。'));
    request.onblocked = () => {
      blocked = true;
      reject(new Error('本地收藏数据库正由其他页面使用，请关闭相关页面后重试。'));
    };
    request.onsuccess = () => {
      const database = request.result;
      if (blocked) {
        database.close();
        return;
      }
      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

async function transact<T>(
  mode: IDBTransactionMode,
  action: (current: unknown, store: IDBObjectStore) => T,
): Promise<T> {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(STATE_KEY);
      let result: T;
      let error: unknown;
      request.onsuccess = () => {
        try {
          result = action(request.result, store);
        } catch (cause) {
          error = cause;
          transaction.abort();
        }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(error ?? transaction.error ?? new Error('本地收藏数据操作已中止。'));
    });
  } finally {
    database.close();
  }
}

const browserRepository = createStateRepository({
  read: () => transact('readonly', (current) => current),
  update: (change) => transact('readwrite', (current, store) => {
    const next = change(current);
    store.put(next, STATE_KEY);
    return next;
  }),
});

export const { loadSnapshot, loadState, saveState, clearState } = browserRepository;
