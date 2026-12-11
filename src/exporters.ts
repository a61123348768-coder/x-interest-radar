import { analyzeBookmarks, type AggregateCount, type AnalysisResult, type UserEdits } from './analyzer';
import { accountRedactor, type RedactAccountId } from './privacy';
import { readArchivedQuote } from './parser';
import { EVIDENCE_SOURCE_LABELS, SCORE_DIMENSION_LABELS, type Evidence, type ScoreDimension, type ScoreOverrides } from './scoring';
import type { AppState } from './storage';
import { THEME_LABELS, type ThemeId } from './taxonomy';
import { isContentAvailable, unavailableQuoteAppliesTo, type Bookmark, type BookmarkAuthor, type BookmarkCard } from './types';

export const ANALYSIS_EXPORT_FILENAMES = {
  markdown: 'x-interest-radar-analysis.md',
  json: 'x-interest-radar-analysis.json',
} as const;

type ExportAuthor = Pick<BookmarkAuthor, 'screenName' | 'name'>;
type ExportBookmark = Pick<Bookmark, 'id' | 'text' | 'language' | 'createdAt' | 'firstSeenAt' | 'urls' | 'hashtags'> & {
  contentAvailable: boolean;
  originalUrl: string | null;
  author: ExportAuthor | null;
  quotedTweet: { id: string | null; text: string; author: ExportAuthor | null } | null;
  card: Pick<BookmarkCard, 'url' | 'title' | 'description'> | null;
};

export interface AiAnalysisBundle {
  schemaVersion: 1;
  analysisVersion: number;
  generatedAt: string;
  privacyNote: string;
  totals: Record<'bookmarks' | 'themes' | 'opportunities' | 'authors' | 'keywords' | 'domains', number>;
  themes: AnalysisResult['themes'];
  topKeywords: AggregateCount[];
  topAuthors: AggregateCount[];
  topDomains: AggregateCount[];
  timeline: AnalysisResult['timeline'];
  bookmarks: ExportBookmark[];
  classifications: AnalysisResult['classifications'];
  opportunities: AnalysisResult['opportunities'];
  edits: Required<UserEdits>;
}

const rankingLimit = 10;
const dimensions = Object.keys(SCORE_DIMENSION_LABELS) as ScoreDimension[];

function exportAuthor(author: BookmarkAuthor | null, redact: RedactAccountId): ExportAuthor | null {
  return author && (author.screenName || author.name)
    ? { screenName: author.screenName && redact(author.screenName), name: author.name && redact(author.name) }
    : null;
}

function rawQuoteIsUnavailable(bookmark: Bookmark, state: AppState): boolean {
  if (!unavailableQuoteAppliesTo(bookmark.quotedTweet, readArchivedQuote(bookmark.raw))) return false;
  const rawObservedAt = state.bookmarkObservedAt?.[bookmark.id];
  const quoteObservedAt = state.bookmarkFieldObservations?.[bookmark.id]?.quotedTweet?.observedAt;
  return !rawObservedAt || !quoteObservedAt || Date.parse(rawObservedAt) >= Date.parse(quoteObservedAt);
}

function exportBookmark(
  bookmark: Bookmark, redact: RedactAccountId, postId: (id: string) => string, state: AppState,
): ExportBookmark {
  const id = postId(bookmark.id);
  const contentAvailable = isContentAvailable(bookmark.status);
  const quote = contentAvailable && bookmark.quotedTweet && isContentAvailable(bookmark.quotedTweet.status)
    && !rawQuoteIsUnavailable(bookmark, state)
    ? bookmark.quotedTweet : null;
  const card = contentAvailable ? bookmark.card : null;
  const quotedTweet = quote ? {
    id: quote.id && /^\d+$/.test(quote.id) ? postId(quote.id) : null,
    text: redact(quote.text),
    author: exportAuthor(quote.author, redact),
  } : null;

  return {
    id,
    contentAvailable,
    originalUrl: contentAvailable && /^\d+$/.test(id) ? `https://x.com/i/web/status/${id}` : null,
    text: contentAvailable ? redact(bookmark.text) : '',
    language: contentAvailable && bookmark.language ? redact(bookmark.language) : null,
    createdAt: contentAvailable ? bookmark.createdAt : null,
    firstSeenAt: bookmark.firstSeenAt,
    urls: contentAvailable ? bookmark.urls.map(redact) : [],
    hashtags: contentAvailable ? bookmark.hashtags.map(redact) : [],
    author: contentAvailable ? exportAuthor(bookmark.author, redact) : null,
    quotedTweet,
    card: card ? {
      url: card.url && redact(card.url),
      title: card.title && redact(card.title),
      description: card.description && redact(card.description),
    } : null,
  };
}

function exportEdits(bookmarks: Bookmark[], edits: UserEdits, postId: (id: string) => string): Required<UserEdits> {
  const themes: [string, ThemeId][] = [];
  const scores: [string, ScoreOverrides][] = [];
  for (const { id } of bookmarks) {
    const theme = edits.themes?.[id];
    if (typeof theme === 'string' && Object.hasOwn(THEME_LABELS, theme)) themes.push([postId(id), theme]);

    const score = edits.scores?.[id];
    if (!score) continue;
    const overrides: ScoreOverrides = {};
    for (const dimension of dimensions) {
      const value = score[dimension];
      if (typeof value === 'number' && Number.isFinite(value)) {
        overrides[dimension] = Math.max(0, Math.min(100, value));
      }
    }
    if (Object.keys(overrides).length) scores.push([postId(id), overrides]);
  }
  return { themes: Object.fromEntries(themes), scores: Object.fromEntries(scores) };
}

export function buildJsonExport(state: AppState): AiAnalysisBundle {
  const redact = accountRedactor(state);
  const privatePosts = new Map<string, string>();
  function postId(id: string): string {
    if (redact(id) === id) return id;
    // Keep references and edits distinct when more than one tweet ID needs masking.
    const alias = privatePosts.get(id) ?? `redacted-post-${privatePosts.size + 1}`;
    privatePosts.set(id, alias);
    return alias;
  }
  const bookmarks = state.bookmarks.map((bookmark) => exportBookmark(bookmark, redact, postId, state));
  const edits = exportEdits(state.bookmarks, state.edits, postId);
  // Cached analysis may still refer to content withheld from the export.
  const analysis = analyzeBookmarks(bookmarks, edits);

  return {
    schemaVersion: 1,
    analysisVersion: analysis.version,
    generatedAt: new Date().toISOString(),
    privacyNote: '本文件包含分析所用的收藏正文、作者、链接和人工调整。请在分享前检查这些内容。',
    totals: {
      bookmarks: analysis.totalBookmarks,
      themes: analysis.themes.length,
      opportunities: analysis.opportunities.length,
      authors: analysis.authors.length,
      keywords: analysis.keywords.length,
      domains: analysis.domains.length,
    },
    themes: analysis.themes,
    topAuthors: analysis.authors.slice(0, rankingLimit),
    topKeywords: analysis.keywords.slice(0, rankingLimit),
    topDomains: analysis.domains.slice(0, rankingLimit),
    timeline: analysis.timeline,
    bookmarks,
    classifications: analysis.classifications,
    opportunities: analysis.opportunities,
    edits,
  };
}

function markdownText(value: string): string {
  return value.replace(/\s+/gu, ' ').trim()
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\`*_[\]!]/g, '\\$&');
}

function list(lines: string[], title: string, entries: string[]): void {
  lines.push(`## ${title}`, '', ...(entries.length ? entries.map((entry) => `- ${entry}`) : ['暂无记录。']), '');
}

function ranking(entries: AggregateCount[]): string[] {
  return entries.map(({ value, count }) => `${markdownText(value)} · ${count} 条`);
}

function evidenceText({ source, value }: Evidence): string {
  return `${EVIDENCE_SOURCE_LABELS[source]} · ${markdownText(value)}`;
}

function excerpt(value: string, limit: number): string {
  const characters = [...value.replace(/\s+/gu, ' ').trim()];
  return characters.length > limit ? `${characters.slice(0, limit).join('')}…` : characters.join('');
}

export function buildMarkdownExport(state: AppState): string {
  const { generatedAt, totals, themes, topAuthors, topKeywords, topDomains, timeline, bookmarks, opportunities, edits } =
    buildJsonExport(state);
  const lines = [
    '# X 兴趣雷达分析报告', '',
    `生成时间（UTC）：${generatedAt}`, '',
    '本报告包含收藏摘要、作者和链接。请在分享前检查这些内容。', '',
    '## 总览', '',
    `- 收藏总量：${totals.bookmarks}`,
    `- 兴趣主题：${totals.themes}`,
    `- 可执行机会：${totals.opportunities}`,
    `- 来源站点：${totals.domains}`, '',
  ];

  list(lines, '兴趣主题', themes.map(({ label, count }) => `${label} · ${count} 条`));
  list(lines, '常见作者', ranking(topAuthors));
  list(lines, '常见关键词', ranking(topKeywords));
  list(lines, '来源站点', ranking(topDomains));
  list(lines, '首次收录趋势', ranking(timeline));

  lines.push('## 可执行机会', '', '综合分为五项估算或人工评分的平均值。', '');
  if (!opportunities.length) lines.push('暂无可执行机会。', '');
  const byId = new Map(bookmarks.map((bookmark) => [bookmark.id, bookmark]));
  for (const { bookmarkId, signals, score } of opportunities) {
    const bookmark = byId.get(bookmarkId)!;
    const sourceText = bookmark.text || bookmark.quotedTweet?.text || bookmark.card?.description || '';
    const title = excerpt(bookmark.card?.title || sourceText, 80) || `收藏 ${bookmarkId}`;
    lines.push(`### ${markdownText(title)} · ${Number(score.total.toFixed(1))} 分`, '');
    if (bookmark.originalUrl) lines.push(`- 原帖：<${bookmark.originalUrl}>`);
    const summary = excerpt(sourceText, 240);
    if (summary && summary !== title) lines.push(`- 摘要：${markdownText(summary)}`);
    for (const { label, evidence } of signals) {
      lines.push(`- ${label}信号：${evidence.map(evidenceText).join('；')}`);
    }
    for (const dimension of dimensions) {
      const { value, reason } = score.dimensions[dimension];
      lines.push(`- ${SCORE_DIMENSION_LABELS[dimension]}：${value} 分。 ${markdownText(reason)}`);
    }
    lines.push('');
  }

  const editedThemes = Object.entries(edits.themes).map(([id, theme]) => `收藏 ${id} · 主分类 ${THEME_LABELS[theme]}`);
  const editedScores = Object.entries(edits.scores).map(([id, overrides]) => {
    const scores = dimensions.flatMap((dimension) => {
      const value = overrides[dimension];
      return value === undefined ? [] : [`${SCORE_DIMENSION_LABELS[dimension]} ${value} 分`];
    });
    return `收藏 ${id} · ${scores.join('、')}`;
  });
  list(lines, '人工调整', [...editedThemes, ...editedScores]);
  return lines.join('\n');
}
