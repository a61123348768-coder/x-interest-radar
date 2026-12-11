import { describe, expect, it } from 'vitest';
import { analyzeBookmarks, type UserEdits } from '../src/analyzer';
import { mergeArchives } from '../src/merge';
import { parseXArchive } from '../src/parser';
import { createEmptyState } from '../src/storage';

function archive(exportedAt: string, ...bookmarks: Record<string, unknown>[]) {
  return parseXArchive({
    export_metadata: { schema_version: 3, exported_at: exportedAt },
    bookmarks,
  });
}

describe('mergeArchives', () => {
  it('deduplicates tweet IDs within and across imports without invalidating existing analysis', () => {
    const incoming = archive(
      '2026-11-05',
      { tweet_id: '1', full_text: 'Python 教程' },
      { tweet_id: '1', full_text: 'Python 教程' },
      { tweet_id: '2', full_text: '手帐' },
      { full_text: 'Missing ID' },
    );
    const first = mergeArchives(createEmptyState(), incoming);
    expect(first.summary).toEqual({ added: 2, updated: 0, unchanged: 0, skipped: 1 });
    expect(first.state.bookmarks.map(({ id }) => id)).toEqual(['1', '2']);

    const analysis = analyzeBookmarks(first.state.bookmarks);
    const current = { ...first.state, analysis };
    const second = mergeArchives(current, incoming);
    expect(second.summary).toEqual({ added: 0, updated: 0, unchanged: 2, skipped: 1 });
    expect(second.state).toEqual(current);
    expect(second.state.analysis).toBe(analysis);
  });

  it('refreshes fields from newer records and retains known fields omitted by the new file', () => {
    const first = mergeArchives(createEmptyState(), archive('2026-11-05', {
      tweet_id: '1',
      full_text: '第一版',
      author: { screen_name: 'example', name: 'Example' },
      metrics: { likes: 10, views: 250 },
      _archive: { first_seen_at: '2026-11-01', last_seen_at: '2026-11-05' },
    })).state;
    const current = { ...first, analysis: analyzeBookmarks(first.bookmarks) };
    const incoming = archive('2026-11-10', {
      tweet_id: '1',
      full_text: '第二版',
      author: { name: 'Example Lab' },
      metrics: { likes: 0 },
      _archive: { last_seen_at: '2026-11-09' },
    });
    const result = mergeArchives(current, incoming);

    expect(result.summary).toEqual({ added: 0, updated: 1, unchanged: 0, skipped: 0 });
    expect(result.state.bookmarks[0]).toMatchObject({
      text: '第二版',
      author: { screenName: 'example', name: 'Example Lab' },
      metrics: { likes: 0, views: 250 },
      firstSeenAt: '2026-11-01T00:00:00.000Z',
      lastSeenAt: '2026-11-09T00:00:00.000Z',
      raw: { tweet_id: '1', full_text: '第二版' },
    });
    expect(result.state.analysis).toBeNull();
    expect(current.bookmarks[0].text).toBe('第一版');
  });

  it('keeps known content and the newest raw record when importing an older sparse file', () => {
    const newer = archive('2026-11-10', {
      tweet_id: '1',
      full_text: '更新后的内容',
      author: { screen_name: 'updated' },
      metrics: { likes: 20 },
      folders: ['项目'],
      entities: { urls: [{ url: 'https://example.com/project' }] },
      _archive: { last_seen_at: '2026-11-08' },
    });
    const current = mergeArchives(createEmptyState(), newer).state;
    const result = mergeArchives(current, archive('2026-11-05', {
      tweet_id: '1', full_text: '旧内容', metrics: { likes: 1 },
    }));

    expect(result.summary).toEqual({ added: 0, updated: 0, unchanged: 1, skipped: 0 });
    expect(result.state.bookmarks).toEqual(current.bookmarks);
    expect(result.state.metadata?.exportedAt).toBe('2026-11-10T00:00:00.000Z');
  });

  it('uses content and folder timestamps when observations differ across exports', () => {
    const current = mergeArchives(createEmptyState(), archive('2026-11-09', {
      tweet_id: '1',
      full_text: '最新正文',
      folders: ['旧收藏夹'],
      folder_ids: ['10'],
      _archive: { content_updated_at: '2026-11-08', folders_updated_at: '2026-11-02' },
    })).state;
    const result = mergeArchives(current, archive('2026-11-10', {
      tweet_id: '1',
      full_text: '旧正文',
      folders: [],
      folder_ids: [],
      _archive: { content_updated_at: '2026-11-06', folders_updated_at: '2026-11-09' },
    }));

    expect(result.state.bookmarks[0]).toMatchObject({
      text: '最新正文',
      folders: [],
      folderIds: [],
      contentUpdatedAt: '2026-11-08T00:00:00.000Z',
      foldersUpdatedAt: '2026-11-09T00:00:00.000Z',
    });
  });

  it.each([true, false])('compares fallback export dates per tweet with stored provenance %s', (hasProvenance) => {
    let current = mergeArchives(createEmptyState(), archive('2026-11-01', {
      tweet_id: '1', full_text: '原版',
    })).state;
    if (!hasProvenance) delete current.bookmarkObservedAt;
    current = mergeArchives(current, archive('2026-11-15', {
      tweet_id: '2', full_text: '另一个收藏',
    })).state;
    const result = mergeArchives(current, archive('2026-11-10', {
      tweet_id: '1', full_text: '新版',
    }));

    expect(result.state.bookmarks.map(({ text }) => text)).toEqual(['新版', '另一个收藏']);
    expect(result.state.metadata?.exportedAt).toBe('2026-11-15T00:00:00.000Z');
  });

  it('preserves the latest observation when a newer file omits last_seen_at', () => {
    let current = mergeArchives(createEmptyState(), archive('2026-11-05', {
      tweet_id: '1',
      full_text: '原版',
      _archive: { last_seen_at: '2026-11-04', content_updated_at: '2026-11-01' },
    })).state;
    current = mergeArchives(current, archive('2026-11-15', {
      tweet_id: '1', full_text: '新版',
    })).state;
    const result = mergeArchives(current, archive('2026-11-10', {
      tweet_id: '1',
      full_text: '过时的版本',
      _archive: { content_updated_at: '2026-11-09' },
    }));

    expect(result.state.bookmarks[0]).toMatchObject({
      text: '新版',
      lastSeenAt: '2026-11-04T00:00:00.000Z',
    });
    expect(result.summary.unchanged).toBe(1);
  });

  it('clears explicitly empty content lists at their revision and cannot restore them from an older archive', () => {
    const original = archive('2026-11-01', {
      tweet_id: '51', full_text: 'A saved note',
      entities: {
        urls: [{ url: 'https://github.com/example/radar' }],
        hashtags: ['example'], mentions: [{ screen_name: 'example' }],
      },
      media: [{ type: 'photo' }],
      _archive: { content_updated_at: '2026-10-30' },
    });
    const first = mergeArchives(createEmptyState(), original).state;
    expect(analyzeBookmarks(first.bookmarks).opportunities[0].signals[0].kind).toBe('openSource');
    const cleared = mergeArchives(first, archive('2026-11-04', {
      tweet_id: '51', entities: { urls: [], hashtags: [], mentions: [] }, media: [],
      _archive: { content_updated_at: '2026-11-03' },
    })).state;
    for (const state of [cleared, mergeArchives(cleared, original).state]) {
      expect(state.bookmarks[0]).toMatchObject({ text: 'A saved note', urls: [], domains: [], hashtags: [], mentions: [], media: [] });
      expect(analyzeBookmarks(state.bookmarks)).toMatchObject({ domains: [], opportunities: [] });
    }
  });

  it('keeps a reimport unchanged when the saved bookmark predates separate entity links', () => {
    const original = archive('2026-11-01', {
      tweet_id: '51', entities: { urls: [{ url: 'https://example.org/entity' }] }, card: { url: 'https://example.org/card' },
    });
    const legacy = mergeArchives(createEmptyState(), original).state;
    delete legacy.bookmarks[0].entityUrls;
    const repeated = mergeArchives(legacy, original);
    expect(repeated.summary).toMatchObject({ unchanged: 1, updated: 0 });
    expect(repeated.state.bookmarks[0].urls).toEqual(['https://example.org/entity', 'https://example.org/card']);
  });

  it('merges card links independently from omitted, malformed, or explicitly empty entity lists', () => {
    const original = archive('2026-11-01', {
      tweet_id: '51', entities: { urls: [{ url: 'https://example.org/entity' }], hashtags: ['example'] },
      card: { url: 'https://example.org/card' },
    });
    let state = mergeArchives(createEmptyState(), original).state;
    state = mergeArchives(state, archive('2026-11-02', {
      tweet_id: '51', entities: { hashtags: [null] }, card: { url: 'https://example.org/new-card' },
    })).state;
    expect(state.bookmarks[0].urls).toEqual(['https://example.org/entity', 'https://example.org/new-card']);
    state = mergeArchives(state, archive('2026-11-03', {
      tweet_id: '51', entities: { urls: [null] },
    })).state;
    expect(state.bookmarks[0].urls).toEqual(['https://example.org/entity', 'https://example.org/new-card']);
    state = mergeArchives(state, archive('2026-11-04', { tweet_id: '51', entities: { urls: [] } })).state;
    expect(state.bookmarks[0]).toMatchObject({
      hashtags: ['example'], urls: ['https://example.org/new-card'], domains: ['example.org'],
    });
    expect(mergeArchives(state, original).state.bookmarks).toEqual(state.bookmarks);
  });

  it('keeps an explicit folder clear authoritative across duplicate rows and a reimport', () => {
    const incoming = archive('2026-11-15',
      { tweet_id: '1', full_text: '收藏' },
      { tweet_id: '1', folders: ['Original'], folder_ids: ['10'] },
      {
        tweet_id: '1',
        folders: [],
        folder_ids: [],
        _archive: { folders_updated_at: '2026-11-14' },
      },
    );
    const first = mergeArchives(createEmptyState(), incoming).state;
    expect(first.bookmarks[0]).toMatchObject({ folders: [], folderIds: [] });
    const analysis = analyzeBookmarks(first.bookmarks);

    const repeated = mergeArchives({ ...first, analysis }, incoming);
    expect(repeated.state.bookmarks[0]).toMatchObject({ folders: [], folderIds: [] });
    expect(repeated.summary).toEqual({ added: 0, updated: 0, unchanged: 1, skipped: 0 });
    expect(repeated.state.analysis).toBe(analysis);
  });

  it('lets supplied fields update after an equally dated sparse observation', () => {
    const original = archive('2026-11-05', {
      tweet_id: '1',
      full_text: '原版',
      folders: ['Original'],
      folder_ids: ['10'],
      _archive: { content_updated_at: '2026-11-04', folders_updated_at: '2026-11-04' },
    });
    const originalState = mergeArchives(createEmptyState(), original).state;
    const sparse = archive('2026-11-15', {
      tweet_id: '1',
      _archive: { content_updated_at: '2026-11-14', folders_updated_at: '2026-11-14' },
    });
    const current = mergeArchives(originalState, sparse).state;
    expect(current.bookmarks[0]).toMatchObject({
      text: '原版',
      folders: ['Original'],
      folderIds: ['10'],
      contentUpdatedAt: '2026-11-04T00:00:00.000Z',
      foldersUpdatedAt: '2026-11-04T00:00:00.000Z',
    });

    const full = archive('2026-11-15', {
      tweet_id: '1',
      full_text: '新版',
      folders: [],
      folder_ids: ['20'],
      _archive: { content_updated_at: '2026-11-14', folders_updated_at: '2026-11-14' },
    });
    const result = mergeArchives(current, full);
    expect(result.state.bookmarks[0]).toMatchObject({
      text: '新版',
      folders: [],
      folderIds: ['20'],
      contentUpdatedAt: '2026-11-14T00:00:00.000Z',
      foldersUpdatedAt: '2026-11-14T00:00:00.000Z',
    });
  });

  it('retains the known update dates when an undated clear is supplied', () => {
    const incoming = archive('2026-11-15',
      {
        tweet_id: '1', full_text: 'Current', folders: [], folder_ids: [],
        _archive: { last_seen_at: '2026-11-10', content_updated_at: '2026-11-09', folders_updated_at: '2026-11-09' },
      },
      {
        tweet_id: '1', full_text: 'Old', folders: ['Old'], folder_ids: ['10'],
        _archive: { last_seen_at: '2026-11-15', content_updated_at: '2026-11-08', folders_updated_at: '2026-11-08' },
      },
      {
        tweet_id: '1', full_text: 'Current', folders: [], folder_ids: [],
        _archive: { last_seen_at: '2026-11-12' },
      },
    );
    const first = mergeArchives(createEmptyState(), incoming).state;
    expect(first.bookmarks[0]).toMatchObject({ text: 'Current', folders: [], folderIds: [] });

    const repeated = mergeArchives(first, incoming);
    expect(repeated.state.bookmarks[0]).toMatchObject({ text: 'Current', folders: [], folderIds: [] });
    expect(repeated.summary).toEqual({ added: 0, updated: 0, unchanged: 1, skipped: 0 });
  });

  it('uses later same-version confirmations to reject older undated content and folders', () => {
    const incoming = archive('2026-11-15',
      {
        tweet_id: '1', full_text: 'Confirmed', folders: ['Confirmed'], folder_ids: ['15'],
        _archive: { last_seen_at: '2026-11-10', content_updated_at: '2026-11-09', folders_updated_at: '2026-11-09' },
      },
      {
        tweet_id: '1', full_text: 'Confirmed', folders: ['Confirmed'], folder_ids: ['15'],
        _archive: { last_seen_at: '2026-11-15', content_updated_at: '2026-11-09', folders_updated_at: '2026-11-09' },
      },
      {
        tweet_id: '1', full_text: 'Old', folders: ['Old'], folder_ids: ['12'],
        _archive: { last_seen_at: '2026-11-12' },
      },
    );
    const result = mergeArchives(createEmptyState(), incoming);

    expect(result.state.bookmarks[0]).toMatchObject({
      text: 'Confirmed', folders: ['Confirmed'], folderIds: ['15'],
    });
  });

  it('counts a tweet once by its final value after duplicate rows change and restore it', () => {
    const source = { tweet_id: '1', full_text: '原版' };
    const original = mergeArchives(createEmptyState(), archive('2026-11-05', source)).state;
    // Normalized last-seen dates can be carried over independently of the raw row.
    const bookmarks = [{ ...original.bookmarks[0], lastSeenAt: '2026-11-10T00:00:00.000Z' }];
    const analysis = analyzeBookmarks(bookmarks);
    const current = { ...original, bookmarks, analysis };
    const incoming = archive('2026-11-15',
      { tweet_id: '1', full_text: '中间版本', _archive: { last_seen_at: '2026-11-10' } },
      source,
    );

    const result = mergeArchives(current, incoming);
    expect(result.state.bookmarks).toEqual(bookmarks);
    expect(result.summary).toEqual({ added: 0, updated: 0, unchanged: 1, skipped: 0 });
    expect(result.state.bookmarks).toBe(bookmarks);
    expect(result.state.analysis).toBe(analysis);
  });

  it('keeps manual theme and score edits attached to their tweet after merging', () => {
    const current = mergeArchives(createEmptyState(), archive('2026-11-05', {
      tweet_id: '1', full_text: 'Python',
    })).state;
    const edits: UserEdits = { themes: { '1': 'learning' }, scores: { '1': { startupCost: 5 } } };
    const result = mergeArchives({ ...current, edits }, archive('2026-11-08', {
      tweet_id: '1', full_text: 'Python 实战教程',
    }, {
      tweet_id: '2', full_text: 'Python 教程',
    }));

    const analysis = analyzeBookmarks(result.state.bookmarks, result.state.edits);
    expect(analysis.classifications).toMatchObject([
      { bookmarkId: '1', primaryTheme: { id: 'learning' } },
      { bookmarkId: '2', primaryTheme: { id: 'programming' } },
    ]);
    expect(analysis.opportunities.find(({ bookmarkId }) => bookmarkId === '1')?.score.dimensions.startupCost)
      .toMatchObject({ value: 5, edited: true });
    expect(result.state.edits).toEqual(edits);
  });

  it('uses newer explicit quote availability even when the content timestamp does not change', () => {
    const unchangedContent = { content_updated_at: '2026-11-01' };
    const record = { tweet_id: '1', full_text: '收藏', _archive: unchangedContent };
    const available = archive('2026-11-05', {
      ...record,
      quoted_tweet: { tweet_id: '20', status: 'available', full_text: '旧引用' },
    });
    const unavailable = archive('2026-11-10', {
      ...record,
      quoted_tweet: { tweet_id: '20', status: 'unavailable' },
    });
    const first = mergeArchives(createEmptyState(), available).state;
    const hidden = mergeArchives(first, unavailable).state;
    expect(hidden.bookmarks[0].quotedTweet).toEqual({ id: '20', status: 'unavailable', text: '', author: null });
    expect(mergeArchives(hidden, available).state.bookmarks[0]).toEqual(hidden.bookmarks[0]);

    const sparse = archive('2026-11-12', {
      ...record, quoted_tweet: { tweet_id: '20', full_text: '未明确恢复的引用' },
      _archive: { content_updated_at: '2026-11-11' },
    });
    const stillHidden = mergeArchives(hidden, sparse).state;
    expect(stillHidden.bookmarks[0].quotedTweet).toEqual(hidden.bookmarks[0].quotedTweet);
    const availableAgain = archive('2026-11-15', {
      ...record,
      quoted_tweet: { tweet_id: '20', status: 'available', full_text: '恢复后的引用' },
    });
    expect(mergeArchives(stillHidden, availableAgain).state.bookmarks[0].quotedTweet)
      .toEqual({ id: '20', status: 'available', text: '恢复后的引用', author: null });
  });

  it('compares parent revisions before replacing a different quote ID', () => {
    const row = (contentUpdatedAt: string, quote: Record<string, unknown>) => ({
      tweet_id: '1', full_text: '收藏', quoted_tweet: quote, _archive: { content_updated_at: contentUpdatedAt },
    });
    const available = { tweet_id: '20', status: 'available', full_text: '现有引用' };
    const unavailable = { tweet_id: '21', status: 'unavailable' };
    const first = mergeArchives(createEmptyState(), archive('2026-11-15', row('2026-11-12', available))).state;
    const laterObserved = mergeArchives(first, archive('2026-11-18', row('2026-11-10', unavailable))).state;
    expect(laterObserved.bookmarks[0].raw.quoted_tweet).toEqual(unavailable);
    expect(laterObserved.bookmarks[0].quotedTweet).toEqual(first.bookmarks[0].quotedTweet);

    const laterSparse = mergeArchives(laterObserved, archive('2026-11-19', { tweet_id: '1' })).state;
    expect(laterSparse.bookmarks[0].quotedTweet).toEqual(first.bookmarks[0].quotedTweet);
    const replacement = mergeArchives(laterSparse, archive('2026-11-20', row('2026-11-20', unavailable))).state;
    expect(replacement.bookmarks[0].quotedTweet).toEqual({ id: '21', status: 'unavailable', text: '', author: null });
  });

  it.each(['2026-11-15', '2026-11-16'])(
    'retains the cached quote ID after an anonymous tombstone observed on %s',
    (observedAt) => {
      const row = (revision: string, quote: Record<string, unknown>) => ({
        tweet_id: '1', quoted_tweet: quote, _archive: { content_updated_at: revision },
      });
      const cached = { tweet_id: '20', status: 'available', full_text: '旧引用' };
      const replacement = { tweet_id: '21', status: 'available', full_text: '新引用' };
      const anonymous = { status: 'unavailable' };
      const tombstone = archive(observedAt, row('2026-11-10', anonymous));
      const initial = mergeArchives(createEmptyState(), archive('2026-11-15', row('2026-11-12', cached))).state;
      const hidden = mergeArchives(initial, tombstone).state;
      const legacy = {
        ...hidden,
        bookmarks: [{ ...hidden.bookmarks[0], quotedTweet: initial.bookmarks[0].quotedTweet, raw: tombstone.bookmarks[0].raw }],
      };
      expect(tombstone.bookmarks[0].raw.quoted_tweet).toEqual(anonymous);
      if (observedAt > '2026-11-15') expect(hidden.bookmarks[0].raw.quoted_tweet).toEqual(anonymous);

      const repaired = mergeArchives(legacy, archive('2026-11-17', { tweet_id: '1' })).state;
      const expected = { id: '20', status: 'unavailable', text: '', author: null };
      for (const state of [hidden, repaired]) {
        expect(state.bookmarks[0].quotedTweet).toEqual(expected);
        const stale = mergeArchives(state, archive('2026-11-18', row('2026-11-11', replacement))).state;
        expect(stale.bookmarks[0].quotedTweet).toEqual(expected);
        const newer = mergeArchives(stale, archive('2026-11-19', row('2026-11-13', replacement))).state;
        expect(newer.bookmarks[0].quotedTweet).toEqual({ id: '21', status: 'available', text: '新引用', author: null });
      }
    },
  );

  it('keeps an ID-less quote tombstone until a newer explicit availability observation', () => {
    const row = { tweet_id: '1', full_text: '收藏', _archive: { content_updated_at: '2026-11-10' } };
    const available = { tweet_id: '20', status: 'available', full_text: '可见引用' };
    const first = mergeArchives(createEmptyState(), archive('2026-11-15', { ...row, quoted_tweet: available })).state;
    const tombstone = { ...row, quoted_tweet: { status: 'unavailable' } };
    const older = mergeArchives(first, archive('2026-11-14', tombstone)).state;
    expect(older.bookmarks[0].quotedTweet).toEqual(first.bookmarks[0].quotedTweet);

    const hidden = mergeArchives(first, archive('2026-11-17', tombstone)).state;
    expect(hidden.bookmarks[0].quotedTweet).toMatchObject({ status: 'unavailable', text: '' });
    const sparse = mergeArchives(hidden, archive('2026-11-18', {
      ...row, quoted_tweet: { tweet_id: '20', full_text: '状态缺失的引用' },
      _archive: { content_updated_at: '2026-11-18' },
    })).state;
    expect(sparse.bookmarks[0].quotedTweet).toEqual(hidden.bookmarks[0].quotedTweet);
    const restored = mergeArchives(sparse, archive('2026-11-20', { ...row, quoted_tweet: available })).state;
    expect(restored.bookmarks[0].quotedTweet).toEqual(first.bookmarks[0].quotedTweet);
  });
});
