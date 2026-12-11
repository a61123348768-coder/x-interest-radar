import { describe, expect, it } from 'vitest';
import { parseXArchive } from '../src/parser';
import fixture from './fixtures/minimal-xarchive.json';

const archive = (bookmarks: unknown[]) => ({
  export_metadata: { schema_version: 3 },
  bookmarks,
});

describe('parseXArchive', () => {
  it.each([2, 3])('normalizes schema %s metadata, bookmark dates and analysis fields', (schemaVersion) => {
    const parsed = parseXArchive({
      ...fixture,
      export_metadata: { ...fixture.export_metadata, schema_version: schemaVersion },
    });

    expect(parsed.metadata).toEqual({
      schemaVersion,
      kind: 'cumulative',
      exportedAt: '2026-05-01T07:30:00.000Z',
      accountId: '123',
      screenName: 'demo_reader',
    });
    expect(parsed.summary).toEqual({ total: 1, imported: 1, skipped: 0 });
    expect(parsed.bookmarks[0]).toMatchObject({
      id: '9007199254740993123',
      text: ' 本地工具教程 &amp; example\n第二行 ',
      language: 'zh',
      createdAt: '2026-02-03T10:20:30.000Z',
      firstSeenAt: '2026-03-01T00:00:00.000Z',
      lastSeenAt: '2026-05-01T00:00:00.000Z',
      contentUpdatedAt: '2026-04-01T00:00:00.000Z',
      foldersUpdatedAt: '2026-03-01T00:00:00.000Z',
      status: 'available',
      sortIndex: '9007199254740993000',
      author: {
        userId: '456',
        screenName: 'demo_author',
        name: '示例作者',
        profileImageUrl: 'https://images.example/avatar.jpg',
        verified: false,
        followersCount: 0,
      },
      metrics: { likes: 12, retweets: 3, replies: 0, bookmarks: 8, views: 100 },
      folders: ['示例'],
      folderIds: ['sample'],
    });
  });

  it('retains structured optional data and prefers expanded URLs for domains', () => {
    const { bookmarks: [bookmark] } = parseXArchive(fixture);

    expect(bookmark.urls).toEqual([
      'https://www.example.com/tool',
      'https://example.com/guide',
      'https://docs.example/',
    ]);
    expect(bookmark.domains).toEqual(['example.com', 'docs.example']);
    expect(bookmark.hashtags).toEqual(['本地优先']);
    expect(bookmark.mentions).toEqual([{ screenName: 'demo_dev', userId: '789' }]);
    expect(bookmark.media).toEqual([{
      type: 'video',
      url: 'https://images.example/poster.jpg',
      thumbnailUrl: 'https://images.example/thumbnail.jpg',
      altText: '工具演示',
      variants: [{ bitrate: 128000, contentType: 'video/mp4', url: 'https://images.example/demo.mp4' }],
      durationMs: 1500,
    }]);
    expect(bookmark.quotedTweet).toMatchObject({
      id: '222',
      text: '另一个示例',
      author: { screenName: 'demo_quote', name: '引用作者' },
    });
    expect(bookmark.card).toEqual({
      type: 'summary', url: 'https://docs.example/', title: '示例手册', description: '使用指南',
    });
    expect(bookmark.raw).toEqual(fixture.bookmarks[0]);
  });

  it('keeps a bookmark whose optional fields are all absent', () => {
    const parsed = parseXArchive(archive([{ tweet_id: '123', status: 'unavailable' }]));

    expect(parsed.metadata.exportedAt).toBeNull();
    expect(parsed.bookmarks[0]).toMatchObject({
      id: '123',
      status: 'unavailable',
      text: '',
      author: null,
      language: null,
      createdAt: null,
      firstSeenAt: null,
      urls: [],
      domains: [],
      metrics: {},
      hashtags: [],
      mentions: [],
      folders: [],
      folderIds: [],
      media: [],
      quotedTweet: null,
      card: null,
    });
  });

  it('drops malformed nested values while retaining usable fields on the same bookmark', () => {
    const { bookmarks: [bookmark] } = parseXArchive(archive([{
      tweet_id: '11',
      full_text: { html: 'unexpected' },
      created_at: 'not a date',
      lang: ['en'],
      author: { screen_name: 5, name: '示例', verified: 'yes', followers_count: -2 },
      metrics: { likes: '10', views: 0, bookmarks: -1 },
      entities: {
        urls: [null, ['https://wrong.example'], { expanded_url: 'javascript:alert(1)', url: 'https://t.co/fallback' }],
        hashtags: [null, '#示例', '   ', '示例'],
        mentions: ['wrong', { screen_name: 'useful' }],
      },
      media: [null, { url: 'data:text/html,x' }, { url: 'https://example.com/image', variants: [false] }],
      quoted_tweet: [],
      card: { title: 'Useful title', url: 'https://example.com@deceptive.example/' },
      folders: ['示例', false, '示例'],
      _archive: { first_seen_at: 6 },
    }]));

    expect(bookmark).toMatchObject({
      id: '11',
      text: '',
      createdAt: null,
      language: null,
      firstSeenAt: null,
      author: { screenName: null, name: '示例', verified: null, followersCount: null },
      metrics: { views: 0 },
      urls: ['https://t.co/fallback'],
      domains: ['t.co'],
      hashtags: ['示例'],
      mentions: [{ screenName: 'useful', userId: null }],
      media: [{ url: 'https://example.com/image', variants: [] }],
      quotedTweet: null,
      card: { title: 'Useful title', url: null },
      folders: ['示例'],
    });
    expect(bookmark.metrics).toEqual({ views: 0 });
  });

  it('counts unusable bookmark rows without rejecting decimal-string IDs', () => {
    const parsed = parseXArchive(archive([
      null, [], {}, { tweet_id: 12 }, { tweet_id: ' ' }, { tweet_id: 'bogus' },
      { tweet_id: '13\n' }, { tweet_id: '13' }, { tweet_id: '9007199254740993123' },
    ]));

    expect(parsed.bookmarks.map(({ id }) => id)).toEqual(['13', '9007199254740993123']);
    expect(parsed.summary).toEqual({ total: 9, imported: 2, skipped: 7 });
  });

  it('treats ambiguous dates as unknown instead of using runtime date heuristics', () => {
    const parsed = parseXArchive({
      ...archive([{
        tweet_id: '1', created_at: '2', _archive: { last_seen_at: '2026-03-01T00:00:00' },
      }]),
      export_metadata: { schema_version: 3, exported_at: 'May' },
    });

    expect(parsed.metadata.exportedAt).toBeNull();
    expect(parsed.bookmarks[0].createdAt).toBeNull();
    expect(parsed.bookmarks[0].lastSeenAt).toBeNull();
  });

  it.each([
    '2026-02-31T23:00:00-05:00',
    'Sat Feb 29 00:00:00 +0000 2025',
    '2026-04-31',
  ])('treats impossible calendar date %s as unknown', (createdAt) => {
    const { bookmarks: [bookmark] } = parseXArchive(archive([{ tweet_id: '1', created_at: createdAt }]));

    expect(bookmark.createdAt).toBeNull();
  });

  it('accepts a valid leap date before applying its time zone offset', () => {
    const { bookmarks: [bookmark] } = parseXArchive(archive([{
      tweet_id: '1', created_at: '2024-02-29T23:30:00-05:00',
    }]));

    expect(bookmark.createdAt).toBe('2024-03-01T04:30:00.000Z');
  });

  it.each([
    ['a null root', null, /JSON 对象/],
    ['an array root', [], /JSON 对象/],
    ['unparsed JSON text', '{"bookmarks":[]}', /JSON 对象/],
    ['missing export metadata', { bookmarks: [] }, /export_metadata/],
    ['non-object export metadata', { export_metadata: [], bookmarks: [] }, /export_metadata/],
    ['a missing version', { export_metadata: {}, bookmarks: [] }, /schema_version/],
    ['a string version', { export_metadata: { schema_version: '3' }, bookmarks: [] }, /schema_version/],
    ['a malformed bookmarks list', { ...archive([]), bookmarks: {} }, /bookmarks.*数组/],
    ['a malformed folders list', { ...archive([]), folders: {} }, /folders.*数组/],
    ['malformed archive metadata', { ...archive([]), archive_metadata: [] }, /archive_metadata/],
  ])('rejects %s with a Chinese validation error', (_label, input, message) => {
    expect(() => parseXArchive(input)).toThrow(message);
  });

  it('rejects an empty archive', () => {
    expect(() => parseXArchive(archive([]))).toThrow(/没有收藏/);
  });

  it('rejects a nonempty archive with no valid bookmark IDs', () => {
    expect(() => parseXArchive(archive([{ full_text: '缺少 ID' }]))).toThrow(/没有.*tweet_id/);
  });

  it.each([1, 4])('rejects unsupported schema version %s', (schemaVersion) => {
    const input = { ...fixture, export_metadata: { schema_version: schemaVersion } };

    expect(() => parseXArchive(input)).toThrow(/不支持.*版本/);
  });

  it.each(['other', null])('rejects a conflicting declared producer %s', (tool) => {
    const input = { ...fixture, export_metadata: { schema_version: 3, tool } };

    expect(() => parseXArchive(input)).toThrow(/导出工具.*xarchive/);
  });

  it('preserves HTML-like text exactly as plain data', () => {
    const text = '<img src=x onerror="alert(1)"> &amp; <script>sample</script>';
    const { bookmarks: [bookmark] } = parseXArchive(archive([{
      tweet_id: '1', full_text: text, quoted_tweet: { full_text: text },
    }]));

    expect(bookmark.text).toBe(text);
    expect(bookmark.quotedTweet?.text).toBe(text);
  });
});
