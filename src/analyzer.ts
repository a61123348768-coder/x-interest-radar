import { parseWebUrl } from './parser';
import {
  scoreOpportunity,
  type Evidence,
  type OpportunityMatch,
  type OpportunityScore,
  type ScoreOverrides,
} from './scoring';
import {
  OPPORTUNITY_KEYWORDS,
  OPPORTUNITY_LABELS,
  THEME_LABELS,
  THEME_RULES,
  type OpportunityKind,
  type ThemeId,
} from './taxonomy';
import type { Bookmark, BookmarkAuthor, BookmarkCard, QuotedTweet } from './types';

export interface UserEdits {
  themes?: Record<string, ThemeId>;
  scores?: Record<string, ScoreOverrides>;
}

export interface ThemeMatch {
  id: ThemeId;
  label: string;
  evidence: Evidence[];
}

export interface BookmarkClassification {
  bookmarkId: string;
  primaryTheme: ThemeMatch;
  tags: ThemeMatch[];
  keywords: Evidence[];
}

export interface AggregateCount {
  value: string;
  count: number;
  bookmarkIds: string[];
}

export interface ThemeSummary extends ThemeMatch {
  count: number;
  bookmarkIds: string[];
}

export interface Opportunity {
  bookmarkId: string;
  signals: OpportunityMatch[];
  score: OpportunityScore;
}

export interface AnalysisResult {
  version: number;
  totalBookmarks: number;
  classifications: BookmarkClassification[];
  themes: ThemeSummary[];
  keywords: AggregateCount[];
  authors: AggregateCount[];
  domains: AggregateCount[];
  timeline: AggregateCount[];
  opportunities: Opportunity[];
}

type AnalysisBookmark = Pick<Bookmark, 'id' | 'text' | 'firstSeenAt' | 'urls' | 'hashtags'> & {
  author: Pick<BookmarkAuthor, 'screenName' | 'name'> | null;
  quotedTweet: Pick<QuotedTweet, 'text'> | null;
  card: Pick<BookmarkCard, 'url' | 'title' | 'description'> | null;
};

export const ANALYSIS_VERSION = 1;
const themeOrder = Object.keys(THEME_LABELS);
const opportunityRules = (Object.keys(OPPORTUNITY_KEYWORDS) as OpportunityKind[]).map((kind) => ({
  kind,
  patterns: compileKeywords(OPPORTUNITY_KEYWORDS[kind]),
}));
const themeRules = THEME_RULES.map((rule) => ({ ...rule, patterns: compileKeywords(rule.keywords) }));

const githubSitePaths = new Set([
  'about', 'account', 'apps', 'codespaces', 'collections', 'contact', 'copilot',
  'customer-stories', 'dashboard', 'enterprise', 'events', 'explore', 'features', 'issues', 'login', 'marketplace', 'new', 'notifications',
  'orgs', 'organizations', 'pricing', 'pulls', 'search', 'security', 'settings', 'site',
  'sponsors', 'topics', 'trending', 'users',
]);

function normalizeText(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, ' ').trim();
}

function compileKeywords(keywords: readonly string[]) {
  return keywords.map((value) => {
    const escaped = normalizeText(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Han terms can occur anywhere in a sentence. Latin terms may touch Han characters.
    const expression = /\p{Script=Han}/u.test(escaped) ? escaped : `(?:^|[^a-z0-9])${escaped}(?=$|[^a-z0-9])`;
    return { value, pattern: new RegExp(expression, 'u') };
  });
}

type TextSource = 'text' | 'quotedTweet' | 'card' | 'hashtag';
type BookmarkText = { source: TextSource; value: string };

const urlMarkers = /(\b(?:https?:\/\/|www\.))|\s+/gi;
const textUrlPunctuation = /[<>"'`、。，．！？：；（）［］｛｝〈〉《》「」『』【】〔〕〖〗〘〙〚〛“”‘’]/u;
const trailingUrlPunctuation = '.,!?;:';
const urlWrappers = new Map([['(', ')'], ['[', ']'], ['{', '}']]);

function urlKey(url: URL): string {
  return url.href.replace(/%[0-9a-f]{2}/gi, (escape) => {
    const character = String.fromCharCode(parseInt(escape.slice(1), 16));
    return /[a-z0-9._~-]/i.test(character) ? character : escape.toUpperCase();
  });
}

function trimSentenceEnd(text: string, start: number, end: number): number {
  while (end > start && trailingUrlPunctuation.includes(text[end - 1])) end--;
  return end;
}

// Percent escapes and literal UTF-8 characters can represent the same URL bytes.
function nextUrlUnit(text: string, at: number) {
  if (text[at] === '%' && /^[0-9a-f]{2}$/i.test(text.slice(at + 1, at + 3))) return { width: 3, bytes: 1 };
  const code = text.codePointAt(at)!;
  return { width: code > 0xffff ? 2 : 1, bytes: code < 128 ? 1 : code < 2048 ? 2 : code <= 0xffff ? 3 : 4 };
}

// WHATWG serializes every non-ASCII byte in an HTTP(S) href as a percent escape.
function serializedByteLength(href: string): number {
  return href.replace(/%[a-f0-9]{2}/gi, '_').length;
}

function endsKnownUrl(text: string, end: number): boolean {
  while (end < text.length && trailingUrlPunctuation.includes(text[end])) end++;
  return end === text.length || /[\s)\]}]/u.test(text[end]) || textUrlPunctuation.test(text[end]);
}

interface KnownUrls {
  byLength: Map<number, Set<string>>;
  longest: number;
}

function indexKnownUrls(urls: Iterable<URL>): KnownUrls {
  const byLength = new Map<number, Set<string>>();
  let longest = 0;
  for (const url of urls) {
    const key = urlKey(url);
    const length = serializedByteLength(key);
    const group = byLength.get(length) ?? new Set<string>();
    group.add(key);
    byLength.set(length, group);
    longest = Math.max(longest, length);
  }
  return { byLength, longest };
}

function knownSpanEnd(text: string, firstBoundary: number, known: KnownUrls): number | undefined {
  if (!known.longest) return;
  const prefix = parseWebUrl(text.slice(0, firstBoundary));
  if (!prefix) return;
  let bytes = serializedByteLength(prefix.href);
  let end = firstBoundary;
  let match: number | undefined;
  // Canonicalization has already resolved the origin, port and dot segments in
  // the prefix. Only a source prefix of a known byte length needs validation.
  while (bytes <= known.longest) {
    const candidates = known.byLength.get(bytes);
    if (candidates && endsKnownUrl(text, end)) {
      const url = end === firstBoundary ? prefix : parseWebUrl(text.slice(0, end));
      if (url && candidates.has(urlKey(url))) match = end;
    }
    if (bytes === known.longest || end === text.length) break;
    const unit = nextUrlUnit(text, end);
    bytes += unit.bytes;
    end += unit.width;
  }
  return match;
}

// A dot segment can remove arbitrarily many source bytes. Resume byte-length
// matching at the normalized path, including when the segment ends the path.
function normalizedPathAnchor(text: string, schemeEnd: number): number | undefined {
  const markers = /[/\\?#]/g;
  markers.lastIndex = schemeEnd;
  const dots = /(?:\.|%2e){1,2}/iy;
  let anchor: number | undefined;
  for (let marker = markers.exec(text); marker; marker = markers.exec(text)) {
    const after = markers.lastIndex;
    anchor ??= after;
    if (marker[0] === '?' || marker[0] === '#') break;
    dots.lastIndex = after;
    if (!dots.test(text)) continue;
    const end = dots.lastIndex;
    const next = text[end];
    if (next === '/' || next === '\\') anchor = end + 1;
    else if (end === text.length || /[?#)\]}]/u.test(next) || textUrlPunctuation.test(next)
      || trailingUrlPunctuation.includes(next)) anchor = end;
  }
  return anchor;
}

function locateTextUrl(text: string, prefixEnd: number, opener: string, known: KnownUrls) {
  const closer = urlWrappers.get(opener);
  let nestedWrappers = 0;
  let firstBoundary: number | undefined;
  let end = prefixEnd;
  let wrapped = false;
  for (; end < text.length; end++) {
    const character = text[end];
    wrapped = character === closer && nestedWrappers === 0;
    if (/[)\]}]/u.test(character)) firstBoundary ??= end;
    if (wrapped || textUrlPunctuation.test(character)) break;
    if (closer && character === opener) nestedWrappers++;
    if (character === closer && nestedWrappers > 0) nestedWrappers--;
  }
  const inferredEnd = wrapped ? end : trimSentenceEnd(text, prefixEnd, end);
  const boundary = Math.min(firstBoundary ?? inferredEnd, inferredEnd);
  const ordinaryEnd = knownSpanEnd(text, boundary, known);
  const normalizedPrefixEnd = known.longest ? normalizedPathAnchor(text, prefixEnd) : undefined;
  const normalizedEnd = normalizedPrefixEnd !== undefined && normalizedPrefixEnd > boundary
    ? knownSpanEnd(text, normalizedPrefixEnd, known) : undefined;
  const knownEnd = normalizedEnd ?? ordinaryEnd;
  // Metadata controls how much prose is masked. A longer inferred URL can
  // independently carry a literal unmatched closing bracket in its evidence.
  const url = knownEnd === undefined || inferredEnd > knownEnd ? parseWebUrl(text.slice(0, inferredEnd)) : null;
  return { end: knownEnd ?? inferredEnd, url };
}

function separateTextUrls(text: string, knownUrls: KnownUrls, addUrl: (url: URL) => void): string {
  const prose: string[] = [];
  let proseStart = 0;
  let start: number | undefined;
  let schemeLength = 0;
  let checkedThrough = 0;

  // Each chunk stops at whitespace or a new link after prose punctuation.
  // Embedded schemes (such as ?next=https://...) belong to the current link.
  function consume(limit: number) {
    if (start === undefined) return;
    let before = start - 1;
    while (before >= 0 && /[ \t\u00a0]/u.test(text[before])) before--;
    const span = locateTextUrl(text.slice(start, limit), schemeLength, text[before], knownUrls);
    if (span.end > schemeLength) {
      prose.push(text.slice(proseStart, start));
      if (span.url) addUrl(span.url);
      proseStart = start + span.end;
    }
    start = undefined;
  }

  for (const marker of text.matchAll(urlMarkers)) {
    if (marker[1] && start !== undefined) {
      const intervening = text.slice(checkedThrough, marker.index);
      checkedThrough = marker.index + marker[0].length;
      const afterClosingBracket = /[)\]}]/u.test(intervening) && !/[=/\\]/u.test(text[marker.index - 1]);
      if (!afterClosingBracket && !textUrlPunctuation.test(intervening)) continue;
    }
    consume(marker.index);
    if (marker[1]) {
      start = marker.index;
      schemeLength = marker[0].length;
      checkedThrough = start + schemeLength;
    }
  }
  consume(text.length);
  prose.push(text.slice(proseStart));
  return prose.join(' ');
}

function readBookmarkSources(bookmark: AnalysisBookmark) {
  const sources: BookmarkText[] = [];
  const urls = new Map<string, URL>();

  function addUrl(value: string | null | undefined) {
    const url = parseWebUrl(value);
    if (url) urls.set(url.href, url);
  }

  for (const url of bookmark.urls) addUrl(url);
  addUrl(bookmark.card?.url);
  const knownUrls = indexKnownUrls(urls.values());

  function add(source: TextSource, value: string | null | undefined) {
    if (!value) return;
    const prose = separateTextUrls(value, knownUrls, (url) => {
      if (source !== 'hashtag') urls.set(url.href, url);
    });
    const text = normalizeText(prose);
    if (text) sources.push({ source, value: text });
  }

  add('text', bookmark.text);
  add('quotedTweet', bookmark.quotedTweet?.text);
  add('card', bookmark.card?.title);
  add('card', bookmark.card?.description);
  for (const hashtag of bookmark.hashtags) add('hashtag', hashtag);
  return { sources, urls: [...urls.values()] };
}

function matchKeywords(
  keywords: ReturnType<typeof compileKeywords>,
  sources: BookmarkText[],
  bookmarkId: string,
): Evidence[] {
  const evidence: Evidence[] = [];
  for (const { value, pattern } of keywords) {
    const match = sources.find((source) => pattern.test(source.value));
    if (match) evidence.push({ source: match.source, value, bookmarkId });
  }
  return evidence;
}

function hostName(url: URL): string {
  return url.hostname.replace(/^www\.|\.$/g, '');
}

function isGitHubRepository(url: URL): boolean {
  if (hostName(url) !== 'github.com') return false;
  const [, owner = '', repository = ''] = url.pathname.split('/');
  return /^[a-z\d-]+$/i.test(owner) && !githubSitePaths.has(owner.toLowerCase())
    && /^[a-z\d_.-]+$/i.test(repository);
}

function inspectBookmark(bookmark: AnalysisBookmark, edit: ThemeId | undefined) {
  const bookmarkId = bookmark.id;
  const { sources, urls } = readBookmarkSources(bookmark);
  const domains = [...new Set(urls.map(hostName))];
  const handle = bookmark.author?.screenName?.replace(/^@/, '').toLowerCase();
  const author = handle ? `@${handle}` : bookmark.author?.name;
  const keywords = new Map<string, Evidence>();
  const themes: ThemeMatch[] = [];

  function recordKeywords(evidence: Evidence[]) {
    for (const match of evidence) {
      if (!keywords.has(match.value)) keywords.set(match.value, match);
    }
  }

  for (const rule of themeRules) {
    const evidence = matchKeywords(rule.patterns, sources, bookmarkId);
    recordKeywords(evidence);
    for (const domain of domains) {
      if (rule.domains?.some((known) => domain === known || domain.endsWith(`.${known}`))) {
        evidence.push({ source: 'domain', value: domain, bookmarkId });
      }
    }
    if (handle && rule.authors?.includes(handle)) {
      evidence.push({ source: 'author', value: `@${handle}`, bookmarkId });
    }
    if (evidence.length) themes.push({ id: rule.id, label: THEME_LABELS[rule.id], evidence });
  }
  themes.sort((first, second) => second.evidence.length - first.evidence.length);

  const signals: OpportunityMatch[] = [];
  for (const { kind, patterns } of opportunityRules) {
    const evidence = matchKeywords(patterns, sources, bookmarkId);
    recordKeywords(evidence);
    if (kind === 'openSource') {
      for (const url of urls.filter(isGitHubRepository)) {
        evidence.push({ source: 'url', value: url.href, bookmarkId });
      }
    }
    if (evidence.length) signals.push({ kind, label: OPPORTUNITY_LABELS[kind], evidence });
  }
  for (const { source, value } of sources) {
    if (source === 'hashtag') recordKeywords([{ source, value, bookmarkId }]);
  }

  let primaryTheme = themes[0] ?? {
    id: 'unsorted',
    label: THEME_LABELS.unsorted,
    evidence: [{ source: 'none', value: '没有匹配任何主题规则', bookmarkId }],
  };
  if (edit && Object.hasOwn(THEME_LABELS, edit)) {
    const inferred = themes.find(({ id }) => id === edit);
    primaryTheme = {
      id: edit,
      label: THEME_LABELS[edit],
      evidence: [{ source: 'manual', value: THEME_LABELS[edit], bookmarkId }, ...(inferred?.evidence ?? [])],
    };
  }

  return {
    classification: {
      bookmarkId,
      primaryTheme,
      tags: themes.filter(({ id }) => id !== primaryTheme.id),
      keywords: [...keywords.values()],
    } satisfies BookmarkClassification,
    signals,
    domains,
    author,
    month: bookmark.firstSeenAt?.slice(0, 7),
  };
}

function compareText(first: string, second: string): number {
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
}

function addCount(counts: Map<string, AggregateCount>, value: string, bookmarkId: string) {
  const current = counts.get(value) ?? { value, count: 0, bookmarkIds: [] };
  current.count++;
  current.bookmarkIds.push(bookmarkId);
  counts.set(value, current);
}

function rankCounts(counts: Map<string, AggregateCount>): AggregateCount[] {
  return [...counts.values()].sort((first, second) => second.count - first.count || compareText(first.value, second.value));
}

export function analyzeBookmarks(bookmarks: readonly AnalysisBookmark[], edits: UserEdits = {}): AnalysisResult {
  const inspected = bookmarks.map((bookmark) => inspectBookmark(bookmark, edits.themes?.[bookmark.id]));
  const themes = new Map<ThemeId, ThemeSummary>();
  const keywords = new Map<string, AggregateCount>();
  const authors = new Map<string, AggregateCount>();
  const domains = new Map<string, AggregateCount>();
  const timeline = new Map<string, AggregateCount>();

  for (const entry of inspected) {
    const { bookmarkId, primaryTheme } = entry.classification;
    const summary = themes.get(primaryTheme.id) ?? {
      id: primaryTheme.id,
      label: primaryTheme.label,
      count: 0,
      bookmarkIds: [],
      evidence: [],
    };
    summary.count++;
    summary.bookmarkIds.push(bookmarkId);
    summary.evidence.push(...primaryTheme.evidence);
    themes.set(primaryTheme.id, summary);

    for (const { value } of entry.classification.keywords) addCount(keywords, value, bookmarkId);
    for (const domain of entry.domains) addCount(domains, domain, bookmarkId);
    if (entry.author) addCount(authors, entry.author, bookmarkId);
    if (entry.month) addCount(timeline, entry.month, bookmarkId);
  }

  const opportunities: Opportunity[] = [];
  for (const { classification, signals } of inspected) {
    if (!signals.length) continue;
    const { bookmarkId, primaryTheme } = classification;
    const theme = themes.get(primaryTheme.id);
    const interest = theme && theme.id !== 'unsorted'
      ? { label: theme.label, bookmarkCount: theme.count, totalBookmarks: bookmarks.length, evidence: primaryTheme.evidence }
      : undefined;
    const score = scoreOpportunity({ bookmarkId, matches: signals, interest, overrides: edits.scores?.[bookmarkId] });
    opportunities.push({ bookmarkId, signals, score });
  }

  return {
    version: ANALYSIS_VERSION,
    totalBookmarks: bookmarks.length,
    classifications: inspected.map(({ classification }) => classification),
    themes: [...themes.values()].sort((first, second) => second.count - first.count
      || themeOrder.indexOf(first.id) - themeOrder.indexOf(second.id)),
    keywords: rankCounts(keywords),
    authors: rankCounts(authors),
    domains: rankCounts(domains),
    timeline: [...timeline.values()].sort((first, second) => compareText(first.value, second.value)),
    opportunities: opportunities.sort((first, second) => second.score.total - first.score.total
      || compareText(first.bookmarkId, second.bookmarkId)),
  };
}
