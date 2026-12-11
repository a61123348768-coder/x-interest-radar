import type {
  Bookmark,
  BookmarkAuthor,
  BookmarkCard,
  BookmarkMedia,
  BookmarkMediaVariant,
  BookmarkMention,
  BookmarkMetrics,
  ParsedArchive,
  QuotedTweet,
} from './types.ts';
import { isContentAvailable, isSupportedArchiveSchemaVersion } from './types.ts';

type JsonObject = Record<string, unknown>;

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const xTimestamp = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) (\d{1,2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2}) (\d{4})$/;
const isoDate = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/i;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function object(value: unknown): JsonObject | null {
  return isObject(value) ? value : null;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function label(value: unknown): string | null {
  return text(value)?.trim() || null;
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function date(value: unknown): string | null {
  let timestamp = label(value);
  if (!timestamp) return null;

  const legacy = timestamp.match(xTimestamp);
  if (legacy) {
    const [, month, day, time, offsetHours, offsetMinutes, year] = legacy;
    const monthNumber = String(months.indexOf(month) + 1).padStart(2, '0');
    timestamp = `${year}-${monthNumber}-${day.padStart(2, '0')}T${time}${offsetHours}:${offsetMinutes}`;
  }
  if (!isoDate.test(timestamp)) return null;

  // Check the source calendar day before applying its time zone offset.
  const day = timestamp.slice(0, 10);
  const calendarDay = new Date(day);
  if (!Number.isFinite(calendarDay.getTime()) || calendarDay.toISOString().slice(0, 10) !== day) {
    return null;
  }
  const milliseconds = Date.parse(timestamp);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : null;
}

export function parseWebUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) {
      return url;
    }
  } catch {
    return null;
  }
  return null;
}

function webUrl(value: unknown): string | null {
  return parseWebUrl(value)?.href ?? null;
}

function labels(value: unknown, prefix = ''): string[] {
  const result = new Set<string>();
  for (const item of array(value)) {
    let name = label(item);
    if (prefix && name?.startsWith(prefix)) name = label(name.slice(prefix.length));
    if (name) result.add(name);
  }
  return [...result];
}

function normalizeAuthor(value: unknown): BookmarkAuthor | null {
  const record = object(value);
  if (!record) return null;
  const author = {
    userId: label(record.user_id),
    screenName: label(record.screen_name),
    name: label(record.name),
    profileImageUrl: webUrl(record.profile_image_url),
    verified: typeof record.verified === 'boolean' ? record.verified : null,
    followersCount: number(record.followers_count),
  };
  return Object.values(author).some((field) => field !== null) ? author : null;
}

function normalizeMetrics(value: unknown): BookmarkMetrics {
  const record = object(value);
  const metrics: BookmarkMetrics = {};
  const keys = ['likes', 'retweets', 'replies', 'bookmarks', 'views'] as const;
  for (const key of keys) {
    const count = number(record?.[key]);
    if (count !== null) metrics[key] = count;
  }
  return metrics;
}

function normalizeMentions(value: unknown): BookmarkMention[] {
  const mentions: BookmarkMention[] = [];
  for (const item of array(value)) {
    const record = object(item);
    const screenName = label(record?.screen_name);
    const userId = label(record?.user_id);
    if (screenName || userId) mentions.push({ screenName, userId });
  }
  return mentions;
}

function normalizeMedia(value: unknown): BookmarkMedia[] {
  const media: BookmarkMedia[] = [];
  for (const item of array(value)) {
    const record = object(item);
    if (!record) continue;
    const variants: BookmarkMediaVariant[] = [];
    for (const entry of array(record.variants)) {
      const variant = object(entry);
      if (!variant) continue;
      const url = webUrl(variant.url);
      if (url) {
        variants.push({ url, contentType: label(variant.content_type), bitrate: number(variant.bitrate) });
      }
    }
    const type = label(record.type);
    const url = webUrl(record.url);
    const altText = text(record.alt_text);
    const thumbnailUrl = webUrl(record.thumbnail_url);
    const durationMs = number(record.duration_ms);
    if (type || url || altText || thumbnailUrl || variants.length || durationMs !== null) {
      media.push({ type, url, altText, thumbnailUrl, variants, durationMs });
    }
  }
  return media;
}

function normalizeCard(value: unknown): BookmarkCard | null {
  const record = object(value);
  if (!record) return null;
  const card = {
    type: label(record.type),
    url: webUrl(record.url),
    title: text(record.title),
    description: text(record.description),
  };
  return Object.values(card).some((field) => field !== null) ? card : null;
}

export function readArchivedQuote(raw: Readonly<Record<string, unknown>>): QuotedTweet | null {
  const record = object(raw.quoted_tweet);
  if (!record) return null;
  const id = label(record.tweet_id);
  const status = label(record.status);
  if (!isContentAvailable(status)) return { id, status, text: '', author: null };
  const quoteText = text(record.full_text) ?? '';
  const author = normalizeAuthor(record.author);
  if (!id && !status && !quoteText && !author) return null;
  return { id, status, text: quoteText, author };
}

export function archivedEntityUrls(raw: Readonly<JsonObject>): string[] {
  const value = object(raw.entities)?.urls;
  const urls = new Set<string>();
  for (const item of array(value)) {
    const record = object(item);
    const url = webUrl(record?.expanded_url) ?? webUrl(record?.url);
    if (url) urls.add(url);
  }
  return [...urls];
}

export function bookmarkLinks(entityUrls: string[], cardUrl: string | null) {
  const urls = cardUrl ? [...new Set([...entityUrls, cardUrl])] : entityUrls;
  const domains = [...new Set(urls.map((url) => new URL(url).hostname.replace(/^www\./, '')))];
  return { urls, domains };
}

function normalizeBookmark(value: unknown): Bookmark | null {
  const record = object(value);
  if (!record) return null;
  const id = text(record.tweet_id);
  if (!id || /\D/.test(id)) return null;

  const entities = object(record.entities);
  const observation = object(record._archive);
  const card = normalizeCard(record.card);
  const entityUrls = archivedEntityUrls(record);

  return {
    id,
    text: text(record.full_text) ?? '',
    language: label(record.lang),
    status: label(record.status),
    sortIndex: label(record.sort_index),
    createdAt: date(record.created_at),
    firstSeenAt: date(observation?.first_seen_at),
    lastSeenAt: date(observation?.last_seen_at),
    contentUpdatedAt: date(observation?.content_updated_at),
    foldersUpdatedAt: date(observation?.folders_updated_at),
    author: normalizeAuthor(record.author),
    metrics: normalizeMetrics(record.metrics),
    entityUrls,
    ...bookmarkLinks(entityUrls, card?.url ?? null),
    hashtags: labels(entities?.hashtags, '#'),
    mentions: normalizeMentions(entities?.mentions),
    media: normalizeMedia(record.media),
    quotedTweet: readArchivedQuote(record),
    card,
    folders: labels(record.folders),
    folderIds: labels(record.folder_ids),
    raw: record,
  };
}

export function parseXArchive(input: unknown): ParsedArchive {
  if (!isObject(input)) throw new Error('请选择包含 xarchive 导出数据的 JSON 对象。');
  const metadata = input.export_metadata;
  if (!isObject(metadata)) throw new Error('xarchive 文件缺少有效的 export_metadata 对象。');
  if (Object.hasOwn(metadata, 'tool') && metadata.tool !== 'xarchive') {
    throw new Error('文件声明的导出工具必须是 xarchive。');
  }
  const version = metadata.schema_version;
  if (typeof version !== 'number' || !Number.isInteger(version)) {
    throw new Error('xarchive 文件缺少有效的 schema_version 版本号。');
  }
  if (!isSupportedArchiveSchemaVersion(version)) {
    throw new Error(`不支持 xarchive 版本 ${version}，请选择版本 2 或 3 的导出文件。`);
  }

  if (!Array.isArray(input.bookmarks)) throw new Error('xarchive 文件缺少有效的 bookmarks 数组。');
  if (input.folders !== undefined && !Array.isArray(input.folders)) {
    throw new Error('xarchive 文件的 folders 字段必须是数组。');
  }
  if (input.archive_metadata !== undefined && !isObject(input.archive_metadata)) {
    throw new Error('xarchive 文件的 archive_metadata 字段必须是对象。');
  }
  const total = input.bookmarks.length;
  if (!total) throw new Error('这个 xarchive 文件没有收藏。');

  const bookmarks: Bookmark[] = [];
  for (const value of input.bookmarks) {
    const bookmark = normalizeBookmark(value);
    if (bookmark) bookmarks.push(bookmark);
  }
  const imported = bookmarks.length;
  if (!imported) throw new Error('没有可导入的收藏，每条收藏都需要有效的 tweet_id。');

  return {
    metadata: {
      schemaVersion: version,
      exportedAt: date(metadata.exported_at),
      accountId: label(metadata.user_id),
      screenName: label(metadata.screen_name),
      kind: label(metadata.kind),
    },
    bookmarks,
    summary: { total, imported, skipped: total - imported },
  };
}
