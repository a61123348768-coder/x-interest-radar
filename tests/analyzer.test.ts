import { describe, expect, it } from 'vitest';
import { analyzeBookmarks } from '../src/analyzer';
import { parseXArchive } from '../src/parser';

function parseBookmarks(...bookmarks: Record<string, unknown>[]) {
  return parseXArchive({
    export_metadata: { schema_version: 3 },
    bookmarks: bookmarks.map((bookmark, index) => ({
      tweet_id: String(index + 1),
      ...bookmark,
    })),
  }).bookmarks;
}

describe('analyzeBookmarks', () => {
  it.each([
    ['这个大模型可以在本地运行', 'ai-tools', '大模型'],
    ['A new LLM is available', 'ai-tools', 'llm'],
    ['这个开源项目挺有意思', 'programming', '开源'],
    ['Notes on the TypeScript type system', 'programming', 'typescript'],
    ['我的视频剪辑心得', 'content-creation', '视频剪辑'],
    ['A note about video editing', 'content-creation', 'video editing'],
    ['一些小红书涨粉经验', 'creator-growth', '涨粉'],
    ['A newsletter about audience growth', 'creator-growth', 'audience growth'],
    ['我重新拾起了间隔重复', 'learning', '间隔重复'],
    ['The science of spaced repetition', 'learning', 'spaced repetition'],
    ['我的自由职业经历', 'career', '自由职业'],
    ['My experience with freelance work', 'career', 'freelance'],
    ['今天的正念练习', 'personal-growth', '正念'],
    ['Morning mindfulness', 'personal-growth', 'mindfulness'],
    ['周末去看看建筑摄影展', 'lifestyle', '摄影'],
    ['I love interior design', 'lifestyle', 'interior design'],
    ['今天的行业动态', 'news-opinion', '行业动态'],
    ['My take on industry news', 'news-opinion', 'industry news'],
  ])('classifies %s with recorded keyword evidence', (full_text, theme, keyword) => {
    const result = analyzeBookmarks(parseBookmarks({ full_text }));
    expect(result.classifications[0].primaryTheme).toMatchObject({
      id: theme,
      evidence: [expect.objectContaining({ source: 'text', value: keyword, bookmarkId: '1' })],
    });
  });

  it('labels multiple themes and preserves the evidence for each label', () => {
    const result = analyzeBookmarks(parseBookmarks({ full_text: '大模型和机器学习适合用 Python 试试。' }));
    expect(result.classifications[0].primaryTheme.id).toBe('ai-tools');
    expect(result.classifications[0].tags).toEqual([
      expect.objectContaining({
        id: 'programming',
        evidence: [expect.objectContaining({ value: 'python' })],
      }),
    ]);
  });

  it('uses stable tie breaking and ignores unrelated text and partial English words', () => {
    const result = analyzeBookmarks(parseBookmarks(
      { full_text: 'Python 和大模型' },
      { full_text: 'Went for a walk with my mailman 今天出太阳了' },
    ));
    expect(result.classifications[0].primaryTheme.id).toBe('ai-tools');
    expect(result.classifications[1]).toMatchObject({
      primaryTheme: { id: 'unsorted', evidence: [{ source: 'none', bookmarkId: '2' }] },
      tags: [],
    });
    expect(result.opportunities).toEqual([]);
  });

  it('handles missing text, author, dates, URLs and other optional fields', () => {
    const result = analyzeBookmarks(parseBookmarks({}));
    expect(result).toMatchObject({
      totalBookmarks: 1,
      keywords: [],
      authors: [],
      domains: [],
      timeline: [],
      opportunities: [],
      themes: [expect.objectContaining({ id: 'unsorted', count: 1 })],
    });
    expect(analyzeBookmarks([])).toMatchObject({ totalBookmarks: 0, themes: [], classifications: [] });
  });

  it('uses normalized domain and exact author handle rules', () => {
    const result = analyzeBookmarks(parseBookmarks(
      {
        full_text: 'Useful notes',
        author: { screen_name: 'OpenAI' },
        entities: { urls: [{ expanded_url: 'https://docs.github.com/en' }] },
      },
      { author: { screen_name: 'OpenAI-fan' } },
    ));
    const { primaryTheme, tags } = result.classifications[0];
    expect([primaryTheme, ...tags]).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'ai-tools',
        evidence: [expect.objectContaining({ source: 'author', value: '@openai' })],
      }),
      expect.objectContaining({
        id: 'programming',
        evidence: [expect.objectContaining({ source: 'domain', value: 'docs.github.com' })],
      }),
    ]));
    expect(result.classifications[1].primaryTheme.id).toBe('unsorted');
  });

  it('uses card and quote text locally while ignoring media metadata', () => {
    const result = analyzeBookmarks(parseBookmarks({
      quoted_tweet: { full_text: 'Python' },
      card: { title: '大模型', description: '入门教程' },
      media: [{ url: 'https://www.github.com/owner/repo', alt_text: '小红书涨粉' }],
    }));
    const { primaryTheme, tags } = result.classifications[0];
    expect([primaryTheme, ...tags]).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'programming',
        evidence: [expect.objectContaining({ source: 'quotedTweet', value: 'python' })],
      }),
      expect.objectContaining({
        id: 'ai-tools',
        evidence: [expect.objectContaining({ source: 'card', value: '大模型' })],
      }),
    ]));
    expect([primaryTheme, ...tags].map(({ id }) => id)).not.toContain('creator-growth');
    expect(result.opportunities[0].signals).toEqual([
      { kind: 'tutorial', label: '教程', evidence: [{ source: 'card', value: '教程', bookmarkId: '1' }] },
    ]);
  });

  it.each([
    ['A new tool for transcribing field notes', 'tool'],
    ['Python 入门教程', 'tutorial'],
    ['This is an open-source project', 'openSource'],
    ['发布新产品，支持批量编辑', 'product'],
    ['A repeatable research workflow', 'workflow'],
    ['自动化工作流，每周整理笔记', 'automation'],
    ['一份简历模板', 'template'],
    ['How to monetize a newsletter', 'monetization'],
    ['分享我的拍摄脚本', 'creation'],
  ])('explains actionable signals for %s', (full_text, signal) => {
    const result = analyzeBookmarks(parseBookmarks({ full_text }));
    expect(result.opportunities[0]).toMatchObject({
      bookmarkId: '1',
      signals: expect.arrayContaining([
        expect.objectContaining({
          kind: signal,
          evidence: [expect.objectContaining({ source: 'text', bookmarkId: '1' })],
        }),
      ]),
    });
  });

  it('recognizes a safe GitHub repository without fetching its contents', () => {
    const result = analyzeBookmarks(parseBookmarks({
      entities: { urls: [{ expanded_url: 'https://www.github.com/owner/repo' }] },
    }));
    expect(result.opportunities[0].signals).toEqual([
      {
        kind: 'openSource',
        label: '开源',
        evidence: [{ source: 'url', value: 'https://www.github.com/owner/repo', bookmarkId: '1' }],
      },
    ]);
  });

  it('retains Chinese prose following a URL with no space before the punctuation', () => {
    const result = analyzeBookmarks(parseBookmarks({
      full_text: '参考 https://example.com/guide，手把手教程和大模型',
    }));
    expect(result.classifications[0].primaryTheme).toMatchObject({
      id: 'ai-tools',
      evidence: [expect.objectContaining({ source: 'text', value: '大模型' })],
    });
    expect(result.opportunities[0].signals).toEqual([
      expect.objectContaining({ kind: 'tutorial' }),
    ]);
    expect(result.domains).toMatchObject([{ value: 'example.com', count: 1 }]);
  });

  it.each(['entity', 'card'])('keeps punctuation and keywords inside a known %s URL out of prose', (source) => {
    const url = 'https://example.com/guide、手把手教程和大模型';
    const metadata = source === 'entity' ? { entities: { urls: [{ expanded_url: url }] } } : { card: { url } };
    const result = analyzeBookmarks(parseBookmarks({ full_text: url, ...metadata }));
    expect(result.classifications[0]).toMatchObject({ primaryTheme: { id: 'unsorted' }, keywords: [] });
    expect(result.opportunities).toEqual([]);
    expect(result.domains).toMatchObject([{ value: 'example.com', count: 1 }]);
  });

  it.each(['entity', 'card'])('recognizes a parenthesized %s URL immediately followed by Chinese prose', (source) => {
    const url = 'https://example.com/guide、手把手教程和大模型';
    const metadata = source === 'entity' ? { entities: { urls: [{ expanded_url: url }] } } : { card: { url } };
    const result = analyzeBookmarks(parseBookmarks({ full_text: `(${url})很棒，今天继续正念练习`, ...metadata }));
    expect(result.classifications[0]).toMatchObject({
      primaryTheme: { id: 'personal-growth' },
      keywords: [expect.objectContaining({ source: 'text', value: '正念' })],
    });
    expect(result.opportunities).toEqual([]);
  });

  it.each([
    ['HTTPS://EXAMPLE.COM:443/notes/../guide、手把手教程和大模型', 'https://example.com/guide、手把手教程和大模型'],
    ['https://example.com/guide、%e6%89%8b把手教程和大模型', 'https://example.com/guide、手把手教程和大模型'],
    ['https://example.com/guide、手把手教程和大模型', 'https://example.com/%67uide、手把手教程和大模型'],
    ['https://example.com/%67uide、手把手教程和大模型', 'https://example.com/guide、手把手教程和大模型'],
    ['https://example.com/notes、old/../guide、手把手教程和大模型', 'https://example.com/guide、手把手教程和大模型'],
    ['https://例子。com/guide、手把手教程和大模型', 'https://xn--fsqu00a.com/guide、手把手教程和大模型'],
    ['https://例子.com/guide、手把手教程和大模型', 'https://xn--fsqu00a.com/guide、手把手教程和大模型'],
    ['https://example.com/today\'s-guide、手把手教程和大模型', 'https://example.com/today\'s-guide、手把手教程和大模型'],
  ])('matches the canonical URL for %s', (full_text, url) => {
    const result = analyzeBookmarks(parseBookmarks({ full_text, entities: { urls: [{ expanded_url: url }] } }));
    expect(result.classifications[0]).toMatchObject({ primaryTheme: { id: 'unsorted' }, keywords: [] });
    expect(result.opportunities).toEqual([]);
    expect(result.domains).toMatchObject([{ value: new URL(url).hostname, count: 1 }]);
  });

  it.each(['entity', 'card'])('masks a known %s URL before an unmatched closing parenthesis', (source) => {
    const url = 'https://example.com/%67uide、手把手教程和大模型';
    const metadata = source === 'entity' ? { entities: { urls: [{ expanded_url: url }] } } : { card: { url } };
    const result = analyzeBookmarks(parseBookmarks({
      full_text: url + ')继续正念练习',
      ...metadata,
    }));
    expect(result.classifications[0]).toMatchObject({
      primaryTheme: { id: 'personal-growth' },
      keywords: [{ source: 'text', value: '正念' }],
    });
    expect(result.opportunities).toEqual([]);
  });

  it.each([
    ['..', ''],
    ['..?v=1', '?v=1'],
    ['%2e%2E#part', '#part'],
  ])('masks the complete metadata URL when a path ends in %s', (end, suffix) => {
    const result = analyzeBookmarks(parseBookmarks({
      full_text: `https://example.com/notes、手把手教程/${end}，正念`,
      card: { url: `https://example.com/${suffix}` },
    }));
    expect(result.classifications[0].keywords).toEqual([{ source: 'text', value: '正念', bookmarkId: '1' }]);
    expect(result.opportunities).toEqual([]);
  });

  it('keeps the final keyword after thousands of adjacent links and closing brackets', () => {
    const url = 'https://example.com/a';
    const result = analyzeBookmarks(parseBookmarks({
      full_text: (url + ')文').repeat(2500) + '正念',
      card: { url },
    }));
    expect(result.classifications[0].keywords).toEqual([{ source: 'text', value: '正念', bookmarkId: '1' }]);
    expect(result.domains).toMatchObject([{ value: 'example.com', count: 1 }]);
    expect(result.opportunities).toEqual([]);
  });

  it('retains the last keyword after a known URL and long unspaced multilingual prose', () => {
    const url = 'https://example.com/guide、手把手教程和大模型';
    const result = analyzeBookmarks(parseBookmarks({
      full_text: url + '，あ、文。é！'.repeat(1800) + '正念',
      card: { url },
    }));
    expect(result.classifications[0].keywords).toEqual([{ source: 'text', value: '正念', bookmarkId: '1' }]);
    expect(result.opportunities).toEqual([]);
  });

  it.each([
    ['https://github.com/example/demo', 'https://github.com/example/demo'],
    ['「https://github.com/example/python-tutorial」', 'https://github.com/example/python-tutorial'],
    ['(https://github.com/example/python-tutorial)', 'https://github.com/example/python-tutorial'],
    ['( https://github.com/example/python-tutorial)', 'https://github.com/example/python-tutorial'],
    ['[https://github.com/example/python-tutorial].', 'https://github.com/example/python-tutorial'],
    [
      '(https://github.com/example/python-tutorial/blob/main/demo(example)).',
      'https://github.com/example/python-tutorial/blob/main/demo(example)',
    ],
    [
      '(https://github.com/example/python-tutorial/blob/main/demo.).',
      'https://github.com/example/python-tutorial/blob/main/demo.',
    ],
    [
      'https://github.com/example/python-tutorial/blob/main/demo)',
      'https://github.com/example/python-tutorial/blob/main/demo)',
    ],
  ])('recognizes the repository in %s without URL entities or URL path keywords', (full_text, url) => {
    const result = analyzeBookmarks(parseBookmarks({ full_text }));
    expect(result.opportunities[0]).toMatchObject({
      bookmarkId: '1',
      signals: [{ kind: 'openSource', evidence: [{ source: 'url', value: url, bookmarkId: '1' }] }],
    });
    expect(result.classifications[0]).toMatchObject({
      primaryTheme: { id: 'programming', evidence: [{ source: 'domain', value: 'github.com' }] },
      keywords: [],
    });
  });

  it('preserves the unmatched closing parenthesis in inferred evidence alongside the metadata URL', () => {
    const url = 'https://github.com/example/demo/blob/main/file';
    const result = analyzeBookmarks(parseBookmarks({ full_text: url + ')', card: { url } }));
    expect(result.opportunities[0].signals[0].evidence.map(({ value }) => value)).toEqual([url, url + ')']);
    expect(result.classifications[0].keywords).toEqual([]);
  });

  it('retains a longer text URL when a known URL shares only its prefix', () => {
    const result = analyzeBookmarks(parseBookmarks({
      full_text: 'https://github.com/example/demo.python-tutorial',
      entities: { urls: [{ expanded_url: 'https://github.com/example/demo' }] },
    }));
    expect(result.opportunities[0].signals[0].evidence.map(({ value }) => value)).toEqual([
      'https://github.com/example/demo',
      'https://github.com/example/demo.python-tutorial',
    ]);
    expect(result.classifications[0].keywords).toEqual([]);
  });

  it('keeps embedded link prefixes within the hostname and query of a text URL', () => {
    const result = analyzeBookmarks(parseBookmarks({
      full_text: 'https://store.www.example.com/search?next=https://github.com/owner/python-tutorial，正念',
    }));
    expect(result.domains).toMatchObject([{ value: 'store.www.example.com', count: 1 }]);
    expect(result.classifications[0].keywords).toEqual([{ source: 'text', value: '正念', bookmarkId: '1' }]);
    expect(result.opportunities).toEqual([]);
  });

  it('ignores unsafe or misleading links and derives domains from valid URLs', () => {
    const [bookmark] = parseBookmarks({
      full_text: 'See https://evil.test/tutorial and https://user:password@github.com/owner/repo',
    });
    bookmark.urls = [
      'javascript:alert("github.com/owner/repo")',
      'data:text/html,github.com/owner/repo',
      '//github.com/owner/repo',
      'https://user:password@github.com/owner/repo',
      'https://github.com@evil.test/owner/repo',
      'https://github.com.evil.test/owner/repo',
      'https://evil.test/github.com/owner/repo',
      'https://github.com/topics/ai',
      'https://github.com/copilot/features',
      'https://github.com/owner',
    ];
    bookmark.domains = ['github.com', 'fake.example'];
    const result = analyzeBookmarks([bookmark]);
    expect(result.opportunities).toEqual([]);
    expect(result.domains).toMatchObject([
      { value: 'evil.test', count: 1 },
      { value: 'github.com', count: 1 },
      { value: 'github.com.evil.test', count: 1 },
    ]);
  });

  it('finds late keywords in long multilingual text and counts each keyword once per bookmark', () => {
    const result = analyzeBookmarks(parseBookmarks(
      {
        full_text: `こんにちは 🌊 内容丰富 élan `.repeat(8000) + '关于Ｐｙｔｈｏｎ的笔记：Python Python，附 Python。',
        quoted_tweet: { full_text: 'PYTHON' },
        entities: { hashtags: ['Python', '手帐'] },
      },
      { full_text: 'Python Python' },
    ));
    expect(result.classifications[0].primaryTheme.id).toBe('programming');
    expect(result.keywords).toMatchObject([
      { value: 'python', count: 2, bookmarkIds: ['1', '2'] },
      { value: '手帐', count: 1, bookmarkIds: ['1'] },
    ]);
  });

  it('counts primary themes, normalized authors, domains, and bookmark observation months', () => {
    const result = analyzeBookmarks(parseBookmarks(
      {
        full_text: '大模型 Python',
        author: { screen_name: 'Example' },
        _archive: { first_seen_at: '2026-02-15T10:30:00Z' },
        entities: { urls: [{ expanded_url: 'https://www.example.com/guide' }, { url: 'https://example.com/other' }] },
      },
      {
        full_text: 'Python',
        author: { screen_name: 'example' },
        created_at: '2025-01-01T00:00:00Z',
        _archive: { first_seen_at: '2026-03-02T11:30:00Z' },
        entities: { urls: [{ url: 'https://example.com' }] },
      },
      { full_text: 'Python', created_at: '2024-04-01T00:00:00Z' },
    ));
    expect(result.themes).toMatchObject([
      { id: 'programming', count: 2, bookmarkIds: ['2', '3'], evidence: [expect.objectContaining({ bookmarkId: '2' }), expect.objectContaining({ bookmarkId: '3' })] },
      { id: 'ai-tools', count: 1, bookmarkIds: ['1'] },
    ]);
    expect(result.authors).toMatchObject([{ value: '@example', count: 2 }]);
    expect(result.domains).toMatchObject([{ value: 'example.com', count: 2 }]);
    expect(result.timeline).toMatchObject([{ value: '2026-02', count: 1 }, { value: '2026-03', count: 1 }]);
  });

  it('applies manual theme and score edits while retaining detected labels and explanations', () => {
    const bookmarks = parseBookmarks({ full_text: 'Python 教程' }, { full_text: 'Python' });
    const result = analyzeBookmarks(bookmarks, {
      themes: { '1': 'learning' },
      scores: { '1': { startupCost: 0 } },
    });
    expect(result.classifications[0]).toMatchObject({
      primaryTheme: { id: 'learning', evidence: [{ source: 'manual', value: '学习效率', bookmarkId: '1' }] },
      tags: [{ id: 'programming', evidence: [expect.objectContaining({ value: 'python' })] }],
    });
    const score = result.opportunities[0].score;
    expect(score.dimensions.startupCost).toMatchObject({ value: 0, estimatedValue: 80, edited: true });
    expect(score.dimensions.interestMatch).toMatchObject({ value: 75 });
    expect(result.themes).toMatchObject([{ id: 'programming', count: 1 }, { id: 'learning', count: 1 }]);
    expect(analyzeBookmarks(bookmarks).classifications[0].primaryTheme.id).toBe('programming');
  });
});
