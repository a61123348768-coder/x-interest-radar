export interface BookmarkAuthor {
  userId: string | null;
  screenName: string | null;
  name: string | null;
  profileImageUrl: string | null;
  verified: boolean | null;
  followersCount: number | null;
}

export interface BookmarkMetrics {
  likes?: number;
  retweets?: number;
  replies?: number;
  bookmarks?: number;
  views?: number;
}

export interface BookmarkMention {
  screenName: string | null;
  userId: string | null;
}

export interface BookmarkMediaVariant {
  url: string;
  contentType: string | null;
  bitrate: number | null;
}

export interface BookmarkMedia {
  type: string | null;
  url: string | null;
  altText: string | null;
  thumbnailUrl: string | null;
  variants: BookmarkMediaVariant[];
  durationMs: number | null;
}

export interface BookmarkCard {
  type: string | null;
  url: string | null;
  title: string | null;
  description: string | null;
}

export interface QuotedTweet {
  id: string | null;
  status: string | null;
  text: string;
  author: BookmarkAuthor | null;
}

export function isContentAvailable(status: string | null): boolean {
  return status === null || status === 'available';
}

export function sameQuotedPost(first: QuotedTweet | null, second: QuotedTweet | null): boolean {
  return Boolean(first?.id && first.id === second?.id);
}

export function unavailableQuoteAppliesTo(current: QuotedTweet | null, observation: QuotedTweet | null): boolean {
  return Boolean(current && observation && !isContentAvailable(observation.status)
    && (observation.id === null || sameQuotedPost(current, observation)));
}

export interface Bookmark {
  id: string;
  text: string;
  language: string | null;
  status: string | null;
  sortIndex: string | null;
  createdAt: string | null;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  contentUpdatedAt: string | null;
  foldersUpdatedAt: string | null;
  author: BookmarkAuthor | null;
  metrics: BookmarkMetrics;
  // Older saved bookmarks only stored the combined entity and card links in urls.
  entityUrls?: string[];
  urls: string[];
  domains: string[];
  hashtags: string[];
  mentions: BookmarkMention[];
  media: BookmarkMedia[];
  quotedTweet: QuotedTweet | null;
  card: BookmarkCard | null;
  folders: string[];
  folderIds: string[];
  readonly raw: Readonly<Record<string, unknown>>;
}

export interface ArchiveMetadata {
  schemaVersion: 2 | 3;
  exportedAt: string | null;
  accountId: string | null;
  screenName: string | null;
  kind: string | null;
}

export function isSupportedArchiveSchemaVersion(value: unknown): value is ArchiveMetadata['schemaVersion'] {
  return value === 2 || value === 3;
}

export interface ImportSummary {
  total: number;
  imported: number;
  skipped: number;
}

export interface ParsedArchive {
  metadata: ArchiveMetadata;
  bookmarks: Bookmark[];
  summary: ImportSummary;
}

export const bookmarkContentFields = [
  'text', 'language', 'createdAt', 'urls', 'hashtags', 'mentions', 'media', 'quotedTweet', 'card',
] as const;

export const bookmarkFolderFields = ['folders', 'folderIds'] as const;

export type BookmarkMergeField = typeof bookmarkContentFields[number] | typeof bookmarkFolderFields[number];

export interface BookmarkFieldObservation {
  observedAt: string | null;
  updatedAt: string | null;
}

export type BookmarkFieldObservations = Partial<Record<BookmarkMergeField, BookmarkFieldObservation>>;
