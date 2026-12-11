import { knownAccountIds } from './privacy';
import { archivedEntityUrls, bookmarkLinks, readArchivedQuote } from './parser';
import type { AppState } from './storage';
import {
  bookmarkContentFields,
  bookmarkFolderFields,
  isContentAvailable,
  sameQuotedPost,
  unavailableQuoteAppliesTo,
  type ArchiveMetadata,
  type Bookmark,
  type BookmarkCard,
  type BookmarkFieldObservation,
  type BookmarkFieldObservations,
  type BookmarkMergeField,
  type ParsedArchive,
  type QuotedTweet,
} from './types';

interface MergeSummary {
  added: number;
  updated: number;
  unchanged: number;
  skipped: number;
}

export interface MergeResult {
  state: AppState;
  summary: MergeSummary;
}

function timestamp(date: string | null): number {
  return date === null ? Number.NEGATIVE_INFINITY : Date.parse(date);
}

function latest(first: string | null, second: string | null): string | null {
  return timestamp(second) > timestamp(first) ? second : first;
}

function earliest(first: string | null, second: string | null): string | null {
  if (first === null) return second;
  if (second === null) return first;
  return timestamp(second) < timestamp(first) ? second : first;
}

function preferKnownFields<T extends object>(preferred: T | null, fallback: T | null): T | null {
  if (preferred === null) return fallback;
  if (fallback === null) return preferred;
  const combined = { ...preferred };
  for (const key of Object.keys(preferred) as (keyof T)[]) {
    if (preferred[key] === null || preferred[key] === '') combined[key] = fallback[key];
  }
  return combined;
}

function mergeCard(preferred: BookmarkCard | null, fallback: BookmarkCard | null): BookmarkCard | null {
  if (preferred?.url && fallback?.url && preferred.url !== fallback.url) return preferred;
  return preferKnownFields(preferred, fallback);
}

function mergeQuote(
  current: QuotedTweet | null,
  incoming: QuotedTweet | null,
  preferIncoming: boolean,
): QuotedTweet | null {
  const [preferred, fallback] = preferIncoming ? [incoming, current] : [current, incoming];
  if (!preferred) return fallback;
  if (!isContentAvailable(preferred.status)) {
    // An anonymous tombstone can hide a known quote without losing its identity.
    return { ...preferred, id: preferred.id ?? current?.id ?? null, text: '', author: null };
  }
  if (!fallback || !isContentAvailable(fallback.status) || !sameQuotedPost(preferred, fallback)) {
    return preferred;
  }
  return {
    ...preferKnownFields(preferred, fallback)!,
    author: preferKnownFields(preferred.author, fallback.author),
  };
}

function entityLinks(bookmark: Bookmark): string[] {
  if (bookmark.entityUrls) return bookmark.entityUrls;
  // Recover entity links from snapshots that stored card and entity links together.
  const cardUrl = bookmark.card?.url;
  if (!cardUrl || archivedEntityUrls(bookmark.raw).includes(cardUrl)) return bookmark.urls;
  return bookmark.urls.filter((url) => url !== cardUrl);
}

function observedValue(bookmark: Bookmark, field: BookmarkMergeField) {
  return field === 'urls' ? entityLinks(bookmark) : bookmark[field];
}

function fieldIsSupplied(bookmark: Bookmark, field: BookmarkMergeField): boolean {
  const value = observedValue(bookmark, field);
  if (typeof value === 'string') return value.trim().length > 0;
  if (!Array.isArray(value)) return value !== null;
  if (value.length) return true;

  let rawList: unknown;
  if (field === 'urls' || field === 'hashtags' || field === 'mentions') {
    const entities = bookmark.raw.entities;
    rawList = entities && typeof entities === 'object' ? Reflect.get(entities, field) : undefined;
  } else {
    rawList = bookmark.raw[field === 'folderIds' ? 'folder_ids' : field];
  }
  // Only an explicitly empty, correctly typed array can clear a list.
  return Array.isArray(rawList) && rawList.length === 0;
}

function prefersIncoming(current: BookmarkFieldObservation, incoming: BookmarkFieldObservation): boolean {
  const currentSeen = timestamp(current.observedAt);
  const incomingSeen = timestamp(incoming.observedAt);
  if (incomingSeen < currentSeen) return false;
  if (current.updatedAt && incoming.updatedAt) {
    return timestamp(incoming.updatedAt) > timestamp(current.updatedAt);
  }
  if (!current.updatedAt && incoming.updatedAt) return true;
  return incomingSeen > currentSeen;
}

function prefersIncomingQuote(
  current: QuotedTweet | null,
  incoming: QuotedTweet,
  currentVersion: BookmarkFieldObservation,
  incomingVersion: BookmarkFieldObservation,
): boolean {
  if (!sameQuotedPost(current, incoming)
    && !unavailableQuoteAppliesTo(current, incoming) && !unavailableQuoteAppliesTo(incoming, current)) {
    return prefersIncoming(currentVersion, incomingVersion);
  }

  const incomingUnavailable = !isContentAvailable(incoming.status);
  const currentUnavailable = !isContentAvailable(current?.status ?? null);
  const currentSeen = timestamp(currentVersion.observedAt);
  const incomingSeen = timestamp(incomingVersion.observedAt);
  // Availability can change without an edit to the containing post.
  if (incomingUnavailable && (incomingSeen > currentSeen || (!currentUnavailable && incomingSeen === currentSeen))) {
    return true;
  }
  if (currentUnavailable && !incomingUnavailable) {
    return incoming.status === 'available' && incomingSeen > currentSeen;
  }
  return prefersIncoming(currentVersion, incomingVersion);
}

function applyFields<K extends BookmarkMergeField>(
  next: Bookmark,
  incoming: Bookmark,
  fields: readonly K[],
  observations: BookmarkFieldObservations,
  version: BookmarkFieldObservation,
): boolean {
  let accepted = false;
  for (const field of fields) {
    if (!fieldIsSupplied(incoming, field)) continue;
    const currentVersion = observations[field];
    const preferIncoming = !currentVersion || (field === 'quotedTweet' && incoming.quotedTweet
      ? prefersIncomingQuote(next.quotedTweet, incoming.quotedTweet, currentVersion, version)
      : prefersIncoming(currentVersion, version));
    if (currentVersion && !preferIncoming) {
      const confirmsCurrent = version.updatedAt === currentVersion.updatedAt
        && timestamp(version.observedAt) > timestamp(currentVersion.observedAt)
        && equalValue(observedValue(next, field), observedValue(incoming, field));
      if (confirmsCurrent) observations[field] = version;
      continue;
    }
    next[field] = incoming[field];
    if (field === 'urls') next.entityUrls = entityLinks(incoming);
    observations[field] = {
      observedAt: version.observedAt,
      updatedAt: latest(currentVersion?.updatedAt ?? null, version.updatedAt),
    };
    accepted = true;
  }
  return accepted;
}

function applyBookmarkFields(
  next: Bookmark,
  current: Bookmark,
  incoming: Bookmark,
  observations: BookmarkFieldObservations,
  incomingObservedAt: string | null,
) {
  const contentChanged = applyFields(next, incoming, bookmarkContentFields, observations, {
    observedAt: incomingObservedAt, updatedAt: incoming.contentUpdatedAt,
  });
  const foldersChanged = applyFields(next, incoming, bookmarkFolderFields, observations, {
    observedAt: incomingObservedAt, updatedAt: incoming.foldersUpdatedAt,
  });

  if (contentChanged) next.contentUpdatedAt = latest(current.contentUpdatedAt, incoming.contentUpdatedAt);
  if (foldersChanged) next.foldersUpdatedAt = latest(current.foldersUpdatedAt, incoming.foldersUpdatedAt);
  const fallbackCard = next.card === current.card ? incoming.card : current.card;
  next.quotedTweet = mergeQuote(current.quotedTweet, incoming.quotedTweet, next.quotedTweet === incoming.quotedTweet);
  next.card = mergeCard(next.card, fallbackCard);
  Object.assign(next, bookmarkLinks(entityLinks(next), next.card?.url ?? null));
}

function initialFieldObservations(bookmark: Bookmark, observedAt: string | null): BookmarkFieldObservations {
  const content = { observedAt, updatedAt: bookmark.contentUpdatedAt };
  const folders = { observedAt, updatedAt: bookmark.foldersUpdatedAt };
  return Object.fromEntries([
    ...bookmarkContentFields.filter((field) => fieldIsSupplied(bookmark, field)).map((field) => [field, content]),
    ...bookmarkFolderFields.filter((field) => fieldIsSupplied(bookmark, field)).map((field) => [field, folders]),
  ]);
}

function equalValue(left: unknown, right: unknown): boolean {
  const pending: [unknown, unknown][] = [[left, right]];
  const compared = new WeakMap<object, WeakSet<object>>();
  while (pending.length) {
    const [first, second] = pending.pop()!;
    if (first === second) continue;
    if (!first || !second || typeof first !== 'object' || typeof second !== 'object') return false;
    if (Array.isArray(first) !== Array.isArray(second)) return false;
    const seen = compared.get(first) ?? new WeakSet<object>();
    if (seen.has(second)) continue;
    seen.add(second);
    compared.set(first, seen);
    const keys = Object.keys(first);
    if (keys.length !== Object.keys(second).length) return false;
    for (const key of keys) {
      if (!Object.hasOwn(second, key)) return false;
      pending.push([Reflect.get(first, key), Reflect.get(second, key)]);
    }
  }
  return true;
}

function mergeBookmark(
  current: Bookmark,
  incoming: Bookmark,
  currentObservedAt: string | null,
  incomingObservedAt: string | null,
  observations: BookmarkFieldObservations,
): Bookmark {
  // Older snapshots can have a cached quote despite a newer unavailable raw row.
  const archivedQuote = readArchivedQuote(current.raw);
  const quoteVersion = observations.quotedTweet;
  const rawIsOlder = currentObservedAt !== null && timestamp(currentObservedAt) < timestamp(quoteVersion?.observedAt ?? null);
  if (archivedQuote && !rawIsOlder && unavailableQuoteAppliesTo(current.quotedTweet, archivedQuote)
    && isContentAvailable(current.quotedTweet?.status ?? null)) {
    current = { ...current, quotedTweet: mergeQuote(current.quotedTweet, archivedQuote, true) };
    observations.quotedTweet = {
      observedAt: latest(quoteVersion?.observedAt ?? null, currentObservedAt),
      updatedAt: quoteVersion?.updatedAt ?? current.contentUpdatedAt,
    };
  }
  const [observation, previous] = timestamp(incomingObservedAt) > timestamp(currentObservedAt)
    ? [incoming, current] : [current, incoming];
  const next: Bookmark = {
    ...current,
    status: observation.status ?? previous.status,
    sortIndex: observation.sortIndex ?? previous.sortIndex,
    firstSeenAt: earliest(current.firstSeenAt, incoming.firstSeenAt),
    lastSeenAt: latest(current.lastSeenAt, incoming.lastSeenAt),
    author: preferKnownFields(observation.author, previous.author),
    metrics: { ...previous.metrics, ...observation.metrics },
    raw: observation.raw,
  };
  applyBookmarkFields(next, current, incoming, observations, incomingObservedAt);
  return next;
}

function mergeMetadata(current: ArchiveMetadata | null, incoming: ArchiveMetadata): ArchiveMetadata {
  if (!current) return incoming;
  const preferIncoming = timestamp(incoming.exportedAt) > timestamp(current.exportedAt);
  const [preferred, fallback] = preferIncoming ? [incoming, current] : [current, incoming];
  return preferKnownFields(preferred, fallback)!;
}

export function mergeArchives(current: AppState, incoming: ParsedArchive): MergeResult {
  const savedBookmarks = current.bookmarks.some((bookmark) => bookmark.entityUrls === undefined)
    ? current.bookmarks.map((bookmark) => bookmark.entityUrls ? bookmark : { ...bookmark, entityUrls: entityLinks(bookmark) })
    : current.bookmarks;
  const original = new Map(savedBookmarks.map((bookmark) => [bookmark.id, bookmark]));
  const bookmarks = new Map(original);
  const bookmarkObservedAt = { ...current.bookmarkObservedAt };
  const bookmarkFieldObservations = { ...current.bookmarkFieldObservations };
  for (const bookmark of savedBookmarks) {
    if (!Object.hasOwn(bookmarkObservedAt, bookmark.id)) {
      bookmarkObservedAt[bookmark.id] = bookmark.lastSeenAt ?? current.metadata?.exportedAt ?? null;
    }
    if (!Object.hasOwn(bookmarkFieldObservations, bookmark.id)) {
      bookmarkFieldObservations[bookmark.id] = initialFieldObservations(bookmark, bookmarkObservedAt[bookmark.id]);
    }
  }

  const imported = new Set<string>();
  for (const bookmark of incoming.bookmarks) {
    const previous = bookmarks.get(bookmark.id);
    const incomingObservedAt = bookmark.lastSeenAt ?? incoming.metadata.exportedAt;
    if (previous) {
      const previousObservedAt = bookmarkObservedAt[bookmark.id];
      const observations = { ...bookmarkFieldObservations[bookmark.id] };
      const next = mergeBookmark(previous, bookmark, previousObservedAt, incomingObservedAt, observations);
      bookmarks.set(bookmark.id, next);
      bookmarkFieldObservations[bookmark.id] = observations;
      bookmarkObservedAt[bookmark.id] = latest(previousObservedAt, incomingObservedAt);
    } else {
      const observations = initialFieldObservations(bookmark, incomingObservedAt);
      bookmarks.set(bookmark.id, {
        ...bookmark,
        contentUpdatedAt: bookmarkContentFields.some((field) => field in observations) ? bookmark.contentUpdatedAt : null,
        foldersUpdatedAt: bookmarkFolderFields.some((field) => field in observations) ? bookmark.foldersUpdatedAt : null,
      });
      bookmarkFieldObservations[bookmark.id] = observations;
      bookmarkObservedAt[bookmark.id] = incomingObservedAt;
    }
    imported.add(bookmark.id);
  }

  const summary: MergeSummary = { added: 0, updated: 0, unchanged: 0, skipped: incoming.summary.skipped };
  for (const id of imported) {
    const previous = original.get(id);
    if (!previous) summary.added++;
    else if (equalValue(previous, bookmarks.get(id))) {
      bookmarks.set(id, previous);
      summary.unchanged++;
    } else summary.updated++;
  }

  const changed = summary.added > 0 || summary.updated > 0;
  return {
    state: {
      ...current,
      bookmarks: changed ? [...bookmarks.values()] : savedBookmarks,
      bookmarkObservedAt,
      bookmarkFieldObservations,
      metadata: mergeMetadata(current.metadata, incoming.metadata),
      accountIds: knownAccountIds(current, incoming.metadata.accountId),
      analysis: changed ? null : current.analysis,
    },
    summary,
  };
}
