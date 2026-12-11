import { describe, expect, it, vi } from 'vitest';
import { ANALYSIS_EXPORT_FILENAMES, buildJsonExport, buildMarkdownExport } from '../src/exporters';
import { analyzeBookmarks } from '../src/analyzer';
import { mergeArchives } from '../src/merge';
import { parseXArchive } from '../src/parser';
import { createEmptyState, createMemoryStorageAdapter, createStateRepository, type AppState } from '../src/storage';

const accountId = '9081726354918273645';
const postId = '9007199254740993123';
const repositoryUrl = 'https://github.com/example/local-radar';

function exportState(): AppState {
  const { metadata, bookmarks } = parseXArchive({
    export_metadata: {
      schema_version: 3, user_id: accountId, screen_name: 'archive_owner', exported_at: '2026-10-03',
    },
    bookmarks: [
      {
        tweet_id: postId,
        status: 'available',
        sort_index: 'archive-bookmark-order',
        full_text: 'ChatGPT 工具教程：试试这个开源项目。\n<img src="https://untrusted.example/image"> ![图](https://untrusted.example/image)',
        lang: 'zh',
        created_at: '2026-09-01',
        author: {
          user_id: accountId, name: '示例作者', screen_name: 'sample',
          profile_image_url: 'https://private.example/avatar.jpg',
        },
        entities: {
          urls: [{ expanded_url: repositoryUrl }],
          hashtags: ['本地优先'],
          mentions: [{ user_id: '9876512345', screen_name: 'mentioned_author' }],
        },
        card: { title: '本地分析工具', description: '卡片说明', url: repositoryUrl },
        quoted_tweet: { tweet_id: '111', status: 'unavailable', full_text: '不可见的引用关键词：变现' },
        media: [{
          url: 'https://private.example/poster.jpg', alt_text: '媒体专用描述',
          variants: [{ url: 'https://private.example/video.mp4' }],
        }],
        raw_only_field: 'raw-archive-record-only',
        folders: ['我的私人分组'],
        folder_ids: ['private-folder-id'],
        _archive: { first_seen_at: '2026-09-02', last_seen_at: '2026-10-02' },
      },
      {
        tweet_id: '12',
        status: 'unavailable',
        full_text: '仅有缓存的自动化工作流',
        author: { screen_name: 'unavailable_author' },
        entities: { urls: [{ url: 'https://unavailable.example/cache' }] },
      },
      {
        tweet_id: '13',
        full_text: '周末的摄影记录',
        author: { screen_name: 'sample' },
        quoted_tweet: {
          tweet_id: '222', full_text: '可用的引用正文',
          author: { user_id: '1234598765', name: '引用作者' },
        },
        _archive: { first_seen_at: '2026-09-03' },
      },
    ],
  });
  const edits = {
    themes: { [postId]: 'learning', '12': 'unsorted' },
    scores: { [postId]: { interestMatch: 23, estimatedTime: 0 }, '12': { startupCost: 34 } },
  } satisfies AppState['edits'];
  return {
    metadata, bookmarks, edits, analysis: analyzeBookmarks(bookmarks, edits),
    bookmarkObservedAt: { [postId]: '2026-10-06T00:00:00.000Z' },
    bookmarkFieldObservations: { [postId]: { text: { observedAt: '2026-10-07T00:00:00.000Z', updatedAt: null } } },
  };
}

describe('analysis exports', () => {
  it('includes totals, deterministic rankings, dates, and safe bookmark references', () => {
    const state = exportState();
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-10T14:00:00Z'));
      const bundle = buildJsonExport(state);
      expect(bundle.generatedAt).toBe('2026-12-10T14:00:00.000Z');
      expect(bundle.privacyNote).toContain('收藏正文');
      expect(bundle.totals).toMatchObject({ bookmarks: 3, themes: 3, opportunities: 1, domains: 2 });
      expect(bundle.themes).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 'learning', label: '学习效率', count: 1, bookmarkIds: [postId] }),
        expect.objectContaining({ id: 'lifestyle', label: '审美生活', count: 1, bookmarkIds: ['13'] }),
        expect.objectContaining({ id: 'unsorted', count: 1 }),
      ]));
      expect(bundle.topAuthors).toEqual([{ value: '@sample', count: 2, bookmarkIds: [postId, '13'] }]);
      expect(bundle.topKeywords).toContainEqual({ value: 'chatgpt', count: 1, bookmarkIds: [postId] });
      expect(bundle.topDomains).toEqual([
        { value: 'github.com', count: 1, bookmarkIds: [postId] },
        { value: 'untrusted.example', count: 1, bookmarkIds: [postId] },
      ]);
      expect(bundle.timeline).toEqual([{ value: '2026-09', count: 2, bookmarkIds: [postId, '13'] }]);
      expect(bundle.bookmarks[0]).toMatchObject({
        id: postId,
        originalUrl: `https://x.com/i/web/status/${postId}`,
        author: { name: '示例作者', screenName: 'sample' },
        createdAt: '2026-09-01T00:00:00.000Z',
        firstSeenAt: '2026-09-02T00:00:00.000Z',
        urls: [repositoryUrl],
      });
      expect(buildJsonExport({ ...state, analysis: null })).toEqual(bundle);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exports opportunity signals, score explanations, and user edits', () => {
    const state = exportState();
    const bundle = buildJsonExport(state);
    expect(bundle.edits).toEqual(state.edits);
    expect(bundle.classifications[0].primaryTheme.evidence).toContainEqual({
      bookmarkId: postId, source: 'manual', value: '学习效率',
    });
    expect(bundle.opportunities).toHaveLength(1);
    const [opportunity] = bundle.opportunities;
    expect(opportunity.signals).toContainEqual(expect.objectContaining({
      kind: 'openSource',
      evidence: expect.arrayContaining([{ bookmarkId: postId, source: 'url', value: repositoryUrl }]),
    }));
    expect(opportunity.score.dimensions.interestMatch).toMatchObject({
      value: 23, edited: true, reason: expect.stringContaining('手动调整'),
    });
    expect(opportunity.score.dimensions.estimatedTime).toMatchObject({ value: 0, edited: true });
    expect(opportunity.score.total).toBeGreaterThan(0);
  });

  it('keeps raw archive fields, numeric account IDs, inaccessible content, and media out of both exports', () => {
    const state = exportState();
    const bundle = buildJsonExport(state);
    expect(bundle.bookmarks[0].quotedTweet).toBeNull();
    expect(bundle.bookmarks[1]).toMatchObject({
      id: '12', contentAvailable: false, text: '', author: null, urls: [], originalUrl: null,
    });
    expect(bundle.bookmarks[2].quotedTweet).toEqual({
      id: '222', text: '可用的引用正文', author: { screenName: null, name: '引用作者' },
    });
    for (const output of [JSON.stringify(bundle), buildMarkdownExport(state)]) {
      for (const secret of [
        accountId, '9876512345', '1234598765', 'archive_owner', 'archive-bookmark-order',
        'raw-archive-record-only', '我的私人分组', 'private-folder-id', 'bookmarkFieldObservations',
        'bookmarkObservedAt', 'accountId', 'export_metadata', '_archive', 'lastSeenAt',
        '2026-10-02', '2026-10-03', '2026-10-06', '2026-10-07', 'private.example', '媒体专用描述',
        '不可见的引用关键词', '仅有缓存的自动化工作流', 'unavailable_author', 'unavailable.example',
      ]) expect(output).not.toContain(secret);
    }
  });

  it('writes a readable Chinese Markdown report and keeps bookmark markup inert', () => {
    const markdown = buildMarkdownExport(exportState());
    expect(markdown).toContain('# X 兴趣雷达分析报告');
    expect(markdown).toContain('收藏总量：3');
    expect(markdown).toContain('学习效率');
    expect(markdown).toContain('@sample');
    expect(markdown).toContain('chatgpt');
    expect(markdown).toContain('github.com');
    expect(markdown).toContain('### 本地分析工具');
    expect(markdown).toContain(repositoryUrl);
    expect(markdown).toContain('兴趣匹配：23');
    expect(markdown).toContain('## 人工调整');
    expect(markdown).toContain('预计耗时 0 分');
    expect(markdown).toContain('&lt;img');
    expect(markdown).not.toContain('<img');
    expect(markdown).not.toContain('![图]');
  });

  it('excludes newly unavailable quotes and their signals after incremental imports and in existing snapshots', () => {
    const archive = (exportedAt: string, quote?: Record<string, unknown>) => parseXArchive({
      export_metadata: { schema_version: 3, exported_at: exportedAt },
      bookmarks: [{
        tweet_id: postId, full_text: '这是一条收藏', quoted_tweet: quote && { tweet_id: '111', ...quote },
        _archive: { content_updated_at: '2026-10-04' },
      }],
    });
    const first = mergeArchives(createEmptyState(), archive('2026-10-05', {
      status: 'available', full_text: '隐藏前的自动化教程',
    })).state;
    expect(buildJsonExport(first).opportunities).toHaveLength(1);

    const merged = mergeArchives(first, archive('2026-10-06', { status: 'unavailable' })).state;
    const legacy = {
      ...merged, bookmarks: [{ ...merged.bookmarks[0], quotedTweet: first.bookmarks[0].quotedTweet }],
    };
    const afterSparseImport = mergeArchives(legacy, archive('2026-10-07')).state;
    for (const state of [merged, legacy, afterSparseImport]) {
      const json = buildJsonExport(state);
      expect(json.bookmarks[0].quotedTweet).toBeNull();
      expect(json.opportunities).toEqual([]);
      expect(json.topKeywords).toEqual([]);
      for (const output of [JSON.stringify(json), buildMarkdownExport(state)]) {
        expect(output).not.toContain('隐藏前的自动化教程');
        expect(output).not.toContain('自动化');
      }
    }
  });

  it('redacts exact account IDs from exported content, URLs, and derived evidence', () => {
    const encodedAccountId = [...accountId].map((digit) => '%3' + digit).join('');
    const intentUrl = `https://twitter.com/intent/user?user_id=${accountId}`;
    const evidenceUrl = `${repositoryUrl}?user_id=${encodedAccountId}&page=42`;
    const { metadata, bookmarks } = parseXArchive({
      export_metadata: { schema_version: 3, user_id: accountId },
      bookmarks: [{
        tweet_id: postId, full_text: `自动化教程见 ${intentUrl}，保留其他数字 ${accountId}8 和 42。`,
        author: { name: `作者 ${accountId}`, screen_name: `author_${accountId}` },
        entities: {
          urls: [{ expanded_url: intentUrl }, { expanded_url: evidenceUrl }],
          hashtags: [`示例${accountId}`],
        },
        quoted_tweet: { full_text: `引用 ${accountId}`, author: { name: `引用作者 ${accountId}` } },
        card: { title: `案例 ${accountId}`, description: `说明 ${accountId}`, url: evidenceUrl },
      }],
    });
    const state = { ...createEmptyState(), metadata, bookmarks };
    const bundle = buildJsonExport(state);
    expect(bundle.bookmarks[0].id).toBe(postId);
    expect(bundle.bookmarks[0].text).toContain(`${accountId}8 和 42`);
    expect(bundle.bookmarks[0].urls[0]).toMatch(/^https:\/\/twitter\.com\/intent\/user\?user_id=/);
    expect(bundle.opportunities[0].signals).toContainEqual(expect.objectContaining({
      kind: 'openSource',
      evidence: expect.arrayContaining([expect.objectContaining({ source: 'url', value: expect.stringContaining('page=42') })]),
    }));
    const exactId = new RegExp(`(?<!\\d)${accountId}(?!\\d)`);
    for (const output of [JSON.stringify(bundle), buildMarkdownExport(state)]) {
      expect(output).not.toMatch(exactId);
      expect(output).not.toContain(encodedAccountId);
    }
  });

  it('redacts every imported account across reimports, reloads, and older single-owner snapshots', async () => {
    const secondOwner = '8081726354918273645';
    const encodedFirst = [...accountId].map((digit) => '%3' + digit).join('');
    const firstArchive = parseXArchive({
      export_metadata: { schema_version: 3, user_id: accountId, exported_at: '2026-11-01' },
      bookmarks: [{
        tweet_id: '41', full_text: `教程 ${accountId} 与 ${secondOwner}，订单 ${accountId}9`,
        entities: { urls: [{ url: `${repositoryUrl}?left=${encodedFirst}&right=${secondOwner}` }] },
      }],
    });
    const secondArchive = parseXArchive({
      export_metadata: { schema_version: 3, user_id: secondOwner, exported_at: '2026-11-03' },
      bookmarks: [{ tweet_id: '42', full_text: `笔记 ${accountId} 和 ${secondOwner}` }],
    });
    // A snapshot saved by the old app only has the earlier owner in metadata.
    const legacy: AppState = { metadata: firstArchive.metadata, bookmarks: firstArchive.bookmarks, edits: {}, analysis: null };
    const state = mergeArchives(legacy, secondArchive).state;
    const repository = createStateRepository(createMemoryStorageAdapter());
    await repository.saveState(state, await repository.loadSnapshot());
    for (const restored of [await repository.loadState(), mergeArchives(state, firstArchive).state]) {
      const bundle = buildJsonExport(restored);
      expect(bundle.bookmarks[0].text).toBe(`教程 redacted 与 redacted，订单 ${accountId}9`);
      expect(bundle.bookmarks[0].urls).toEqual([`${repositoryUrl}?left=redacted&right=redacted`]);
      expect(bundle.opportunities[0].signals).toContainEqual(expect.objectContaining({
        kind: 'openSource', evidence: expect.arrayContaining([expect.objectContaining({ value: bundle.bookmarks[0].urls[0] })]),
      }));
      for (const output of [JSON.stringify(bundle), buildMarkdownExport(restored)]) {
        expect(output).not.toMatch(new RegExp(`(?<!\\d)(${accountId}|${secondOwner})(?!\\d)`));
        expect(output).not.toContain(encodedFirst);
        expect(output).not.toContain('accountIds');
      }
    }
  });

  it('keeps separate bookmark references if multiple tweet IDs coincide with private account IDs', () => {
    const owners = ['99900011', '99900022'];
    let state = createEmptyState();
    for (const owner of owners) {
      state = mergeArchives(state, parseXArchive({
        export_metadata: { schema_version: 3, user_id: owner },
        bookmarks: [{ tweet_id: owner, full_text: '教程', quoted_tweet: { tweet_id: owners[0], full_text: '引用' } }],
      })).state;
    }
    state.edits.themes = { [owners[0]]: 'learning', [owners[1]]: 'lifestyle' };
    const bundle = buildJsonExport(state);
    const [first, second] = bundle.bookmarks;
    expect(first.id).not.toBe(second.id);
    expect(second.quotedTweet?.id).toBe(first.id);
    expect(bundle.edits.themes).toEqual({ [first.id]: 'learning', [second.id]: 'lifestyle' });
    expect(bundle.bookmarks.every((bookmark) => bookmark.originalUrl === null)).toBe(true);
    for (const owner of owners) expect(JSON.stringify(bundle)).not.toContain(owner);
  });

  it('redacts literal percent prefixes and nested encoding while preserving surrounding escapes', () => {
    const encoded = [...accountId].map((digit) => '%3' + digit).join('');
    const redirected = encodeURIComponent(`https://twitter.com/intent/user?user_id=${encoded}&count=42`);
    const redirect = `${repositoryUrl}?next=${redirected}&keep=%2F%38`;
    const replacement = `${repositoryUrl}?next=${redirected.replace(encodeURIComponent(encoded), 'redacted')}&keep=%2F%38`;
    const literalUrl = `https://twitter.com/intent/user?user_id=%${accountId}`;
    const { metadata, bookmarks } = parseXArchive({
      export_metadata: { schema_version: 3, user_id: accountId },
      bookmarks: [{
        tweet_id: postId,
        full_text: `教程：原文 %${accountId}，另一个数字 ${accountId}%38。`,
        entities: { urls: [{ expanded_url: redirect }, { expanded_url: literalUrl }] },
        card: { title: `案例 %${accountId}`, description: '编码网址示例', url: redirect },
      }],
    });
    const state = { ...createEmptyState(), metadata, bookmarks };
    const bundle = buildJsonExport(state);
    expect(bundle.bookmarks[0].text).toBe(`教程：原文 %redacted，另一个数字 ${accountId}%38。`);
    expect(bundle.bookmarks[0].urls).toEqual([replacement, 'https://twitter.com/intent/user?user_id=%redacted']);
    expect(bundle.opportunities[0].signals).toContainEqual(expect.objectContaining({
      kind: 'openSource',
      evidence: expect.arrayContaining([{ bookmarkId: postId, source: 'url', value: replacement }]),
    }));
    for (const output of [JSON.stringify(bundle), buildMarkdownExport(state)]) {
      expect(output).not.toContain(`%${accountId}`);
      expect(output).not.toContain(encodeURIComponent(encoded));
      expect(output).toContain('%2F%38');
    }
  });

  it('redacts only complete decimal tokens after all percent encoding is removed', () => {
    const nestedId = [...accountId].map((digit) => `%${'25'.repeat(24)}3${digit}`).join('');
    const encodedSuffix = encodeURIComponent('８');
    const encodedUrl = `${repositoryUrl}?owner=${nestedId}&run=${accountId}${encodedSuffix}&keep=%2F`;
    const { metadata, bookmarks } = parseXArchive({
      export_metadata: { schema_version: 3, user_id: accountId },
      bookmarks: [{
        tweet_id: postId,
        full_text: `自动化教程 %${accountId}；其他号码 ${accountId}８ 和 ${accountId}${encodedSuffix}`,
        entities: { urls: [{ expanded_url: encodedUrl }] },
      }],
    });
    const state = { ...createEmptyState(), metadata, bookmarks };
    const bundle = buildJsonExport(state);
    const expectedUrl = `${repositoryUrl}?owner=redacted&run=${accountId}${encodedSuffix}&keep=%2F`;
    expect(bundle.bookmarks[0].urls).toEqual([expectedUrl]);
    expect(bundle.bookmarks[0].text)
      .toBe(`自动化教程 %redacted；其他号码 ${accountId}８ 和 ${accountId}${encodedSuffix}`);
    expect(bundle.opportunities[0].signals).toContainEqual(expect.objectContaining({
      evidence: expect.arrayContaining([{ bookmarkId: postId, source: 'url', value: expectedUrl }]),
    }));
    for (const output of [JSON.stringify(bundle), buildMarkdownExport(state)]) {
      expect(output).not.toContain(nestedId);
      expect(output).not.toContain(`%${accountId}`);
    }
  });

  it.each(['Ⅷ', '½'])('preserves complete numeric tokens containing %s on either side of the ID', (number) => {
    const encoded = encodeURIComponent(number);
    const otherNumbers = [number + accountId, accountId + number, encoded + accountId, accountId + encoded];
    const text = `自动化教程 ${otherNumbers.join(' ')}`;
    const url = `${repositoryUrl}?run=${accountId}${encoded}&owner=${accountId}`;
    const { metadata, bookmarks } = parseXArchive({
      export_metadata: { schema_version: 3, user_id: accountId },
      bookmarks: [{ tweet_id: postId, full_text: text, entities: { urls: [{ expanded_url: url }] } }],
    });
    const state = { ...createEmptyState(), metadata, bookmarks };
    expect(buildJsonExport(state).bookmarks[0]).toMatchObject({
      text, urls: [url.replace(`owner=${accountId}`, 'owner=redacted')],
    });
    expect(buildMarkdownExport(state)).toContain(text);
  });

  it('preserves a percent escape whose encoded spelling only resembles the account ID', () => {
    const { metadata, bookmarks } = parseXArchive({
      export_metadata: { schema_version: 3, user_id: '2512345678' },
      bookmarks: [{
        tweet_id: postId, full_text: '自动化教程 %2512345678 或 2512345678',
        entities: { urls: [{ expanded_url: `${repositoryUrl}?keep=%2512345678` }] },
      }],
    });
    const state = { ...createEmptyState(), metadata, bookmarks };
    expect(buildJsonExport(state).bookmarks[0]).toMatchObject({
      text: '自动化教程 %2512345678 或 redacted',
      urls: [`${repositoryUrl}?keep=%2512345678`],
    });
    expect(buildMarkdownExport(state)).toContain('自动化教程 %2512345678 或 redacted');
  });

  it('leaves a longer numeric token intact when its Markdown excerpt is shortened', () => {
    const prefix = '教程'.padEnd(240 - accountId.length, '字');
    const { metadata, bookmarks } = parseXArchive({
      export_metadata: { schema_version: 3, user_id: accountId },
      bookmarks: [{ tweet_id: postId, full_text: `${prefix}${accountId}8` }],
    });
    const markdown = buildMarkdownExport({ ...createEmptyState(), metadata, bookmarks });
    expect(markdown).toContain(`${prefix}${accountId}…`);
    expect(markdown).not.toContain('redacted');
  });

  it('keeps a current available quote when the newest raw row identifies a different unavailable quote', () => {
    const { metadata, bookmarks } = parseXArchive({
      export_metadata: { schema_version: 3 },
      bookmarks: [{
        tweet_id: postId, full_text: '收藏',
        quoted_tweet: { tweet_id: '111', status: 'available', full_text: '有效的自动化教程' },
      }],
    });
    const [bookmark] = bookmarks;
    const state = {
      ...createEmptyState(), metadata,
      bookmarks: [{ ...bookmark, raw: { ...bookmark.raw, quoted_tweet: { tweet_id: '112', status: 'unavailable' } } }],
    };
    const bundle = buildJsonExport(state);
    expect(bundle.bookmarks[0].quotedTweet).toMatchObject({ id: '111', text: '有效的自动化教程' });
    expect(bundle.opportunities).toHaveLength(1);
    expect(buildMarkdownExport(state)).toContain('引用 · 自动化');
  });

  it.each(['2026-10-05', '2026-10-06'])(
    'suppresses the cached quote when an ID-less tombstone is observed on %s',
    (exportedAt) => {
      const archive = (date: string, quote?: Record<string, unknown>) => parseXArchive({
        export_metadata: { schema_version: 3, exported_at: date },
        bookmarks: [{
          tweet_id: postId, full_text: '收藏', quoted_tweet: quote,
          _archive: { content_updated_at: '2026-10-01' },
        }],
      });
      const first = mergeArchives(createEmptyState(), archive('2026-10-05', {
        tweet_id: '111', status: 'available', full_text: '隐藏前的自动化教程',
      })).state;
      const tombstone = archive(exportedAt, { status: 'unavailable' });
      expect(tombstone.bookmarks[0].quotedTweet).toEqual({ id: null, status: 'unavailable', text: '', author: null });
      const merged = mergeArchives(first, tombstone).state;
      expect(merged.bookmarks[0].quotedTweet?.status).toBe('unavailable');
      const legacy = {
        ...merged,
        bookmarks: [{
          ...merged.bookmarks[0], quotedTweet: first.bookmarks[0].quotedTweet, raw: tombstone.bookmarks[0].raw,
        }],
      };
      const afterSparseImport = mergeArchives(legacy, archive('2026-10-07')).state;
      for (const state of [merged, legacy, afterSparseImport]) {
        const bundle = buildJsonExport(state);
        expect(bundle.bookmarks[0].quotedTweet).toBeNull();
        expect(bundle.opportunities).toEqual([]);
        expect(buildMarkdownExport(state)).not.toContain('自动化');
      }
    },
  );

  it('handles empty state and uses fixed, safe filenames', () => {
    const bundle = buildJsonExport(createEmptyState());
    expect(bundle.totals).toMatchObject({ bookmarks: 0, opportunities: 0 });
    expect(bundle.bookmarks).toEqual([]);
    expect(buildMarkdownExport(createEmptyState())).toContain('收藏总量：0');
    expect(ANALYSIS_EXPORT_FILENAMES).toEqual({
      markdown: 'x-interest-radar-analysis.md',
      json: 'x-interest-radar-analysis.json',
    });
  });
});
