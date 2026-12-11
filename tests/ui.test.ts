// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryStorageAdapter, createStateRepository } from '../src/storage';
import { mountApp } from '../src/ui';

const archive = {
  export_metadata: { schema_version: 3, exported_at: '2026-05-20T00:00:00Z' },
  bookmarks: [
    {
      tweet_id: '11',
      full_text: 'ChatGPT 工具教程：整理你的资料\n附上复习笔记。',
      lang: 'zh',
      author: { name: '林楠', screen_name: 'lin' },
      entities: { urls: [{ url: 'https://openai.com/example' }] },
      _archive: { first_seen_at: '2026-05-19T00:00:00Z' },
    },
    {
      tweet_id: '12',
      full_text: 'Python tutorial for data projects',
      lang: 'en',
      author: { name: 'Taylor', screen_name: 'taylor' },
      _archive: { first_seen_at: '2026-04-14T00:00:00Z' },
    },
    {
      tweet_id: '13',
      full_text: '周末的摄影记录',
      lang: 'zh',
      author: { name: '林楠', screen_name: 'lin' },
      _archive: { first_seen_at: '2026-04-10T00:00:00Z' },
    },
  ],
};

const archiveJson = JSON.stringify(archive);

async function start(adapter = createMemoryStorageAdapter()) {
  const repository = createStateRepository(adapter);
  const root = document.createElement('div');
  document.body.append(root);
  await mountApp(root, repository);
  return { root, repository };
}

function findButton(root: ParentNode, label: string) {
  const button = [...root.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  return button!;
}

function click(root: ParentNode, label: string) {
  findButton(root, label).click();
}

function selectFile(root: ParentNode, contents: string) {
  const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
  expect(input).not.toBeNull();
  const transfer = new DataTransfer();
  transfer.items.add(new File([contents], 'bookmarks.json', { type: 'application/json' }));
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
}

function dropFile(root: ParentNode, contents: string) {
  const zone = root.querySelector('[data-drop-zone]');
  expect(zone).not.toBeNull();
  const transfer = new DataTransfer();
  transfer.items.add(new File([contents], 'bookmarks.json', { type: 'application/json' }));
  // Happy DOM exposes DragEvent as Event, so attach the native transfer payload explicitly.
  const event = Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: transfer });
  zone!.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
}

async function imported(adapter = createMemoryStorageAdapter()) {
  const app = await start(adapter);
  selectFile(app.root, archiveJson);
  await vi.waitFor(() => expect(app.root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
  return app;
}

function input(root: ParentNode, label: string, value: string, event = 'change') {
  const field = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[aria-label="${label}"]`);
  expect(field, label).not.toBeNull();
  field!.value = value;
  field!.dispatchEvent(new Event(event, { bubbles: true }));
}

function cards(root: ParentNode) {
  return [...root.querySelectorAll('main article[data-bookmark-id]')].map((item) => item.getAttribute('data-bookmark-id'));
}

afterEach(() => document.body.replaceChildren());

describe('X 兴趣雷达', () => {
  it.each([2, 3])('imports a version %s archive and restores the saved overview', async (schemaVersion) => {
    const { root, repository } = await start();
    expect(root.textContent).toContain('支持 xarchive 版本 2 和 3');
    selectFile(root, JSON.stringify({
      ...archive,
      export_metadata: { ...archive.export_metadata, schema_version: schemaVersion },
    }));
    await vi.waitFor(() => expect(root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    expect((await repository.loadState()).metadata?.schemaVersion).toBe(schemaVersion);
    expect((await repository.loadState()).bookmarks.map(({ id }) => id)).toEqual(['11', '12', '13']);
    const restored = document.createElement('div');
    root.replaceWith(restored);
    await mountApp(restored, repository);
    expect(restored.querySelector('main h1')?.textContent).toBe('兴趣总览');
  });

  it('imports a dropped file and reports an unchanged reimport', async () => {
    const { root, repository } = await start();
    dropFile(root, archiveJson);
    await vi.waitFor(() => expect(root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    click(root, '数据管理');
    dropFile(root, archiveJson);
    await vi.waitFor(() => expect(root.textContent).toMatch(/未变\s*3/));
    expect((await repository.loadState()).bookmarks).toHaveLength(3);
  });

  it.each([
    ['{invalid', /JSON 格式有误/],
    ['{"export_metadata":{"schema_version":4}}', /不支持 xarchive 版本 4/],
    ['{"export_metadata":{"schema_version":3},"bookmarks":[]}', /这个 xarchive 文件没有收藏/],
    ['{}', /缺少有效的 export_metadata/],
  ])('displays a Chinese error for invalid archive %s', async (contents, message) => {
    const { root, repository } = await start();
    selectFile(root, contents);
    await vi.waitFor(() => expect(root.querySelector('[role="alert"]')?.textContent).toMatch(message));
    expect((await repository.loadState()).bookmarks).toEqual([]);
  });

  it('shows themes, keywords, authors, sources, and collection months in the overview', async () => {
    const { root } = await imported();
    const content = root.querySelector('main')!.textContent!;
    expect(content).toContain('AI 工具');
    expect(content).toMatch(/chatgpt/i);
    expect(content).toContain('@lin');
    expect(content).toContain('openai.com');
    expect(content).toContain('2026-04');
    expect(content).toContain('2026-05');
    expect(content).toMatch(/收藏总量\s*3/);
  });

  it('searches text and combines theme, language, and author filters in collection order', async () => {
    const { root } = await imported();
    click(root, '收藏库');
    expect(cards(root)).toEqual(['11', '12', '13']);
    input(root, '时间排序', 'oldest');
    expect(cards(root)).toEqual(['13', '12', '11']);
    input(root, '搜索收藏', '教程', 'input');
    expect(cards(root)).toEqual(['11']);
    input(root, '搜索收藏', '', 'input');
    input(root, '主题筛选', 'lifestyle');
    expect(cards(root)).toEqual(['13']);
    input(root, '主题筛选', '');
    input(root, '语言筛选', 'en');
    expect(cards(root)).toEqual(['12']);
    input(root, '作者筛选', '@lin');
    expect(cards(root)).toEqual([]);
    input(root, '语言筛选', 'zh');
    expect(cards(root)).toEqual(['13', '11']);
  });

  it('keeps known archive owner IDs out of visible content, filters, and evidence after incremental import', async () => {
    const { root } = await start();
    const first = '990088776655';
    const second = '990088776644';
    selectFile(root, JSON.stringify({
      export_metadata: { schema_version: 3, user_id: first, exported_at: '2026-11-01' },
      bookmarks: [{
        tweet_id: '71', full_text: `教程 ${first} / ${second}`,
        author: { screen_name: `author_${first}` }, folders: [`saved by ${first}`],
        entities: { urls: [{ url: `https://github.com/example/repo?owner=${second}` }] },
      }],
    }));
    await vi.waitFor(() => expect(root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    click(root, '数据管理');
    selectFile(root, JSON.stringify({
      export_metadata: { schema_version: 3, user_id: second, exported_at: '2026-11-03' },
      bookmarks: [{ tweet_id: '72', full_text: `笔记 ${second}` }],
    }));
    await vi.waitFor(() => expect(root.querySelector('.metrics--data dd')?.textContent).toBe('2'));
    for (const view of ['兴趣总览', '收藏库', '机会清单', '数据管理']) {
      click(root, view);
      for (const owner of [first, second]) expect(root.textContent).not.toContain(owner);
    }
  });

  it('explains primary and secondary themes on ordinary bookmarks and identifies manual changes', async () => {
    const { root, repository } = await start();
    selectFile(root, JSON.stringify({
      ...archive, bookmarks: [
        { tweet_id: '61', full_text: '摄影和旅行', entities: { hashtags: ['正念'] } },
        { tweet_id: '62', full_text: 'A saved note' },
      ],
    }));
    await vi.waitFor(() => expect(root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    expect((await repository.loadState()).analysis?.opportunities).toEqual([]);
    click(root, '收藏库');
    const details = (id: string) => root.querySelector<HTMLDetailsElement>(`article[data-bookmark-id="${id}"] details`);
    expect(details('61')?.querySelector('summary')?.textContent).toBe('分类依据');
    expect(details('61')?.open).toBe(false);
    expect(details('61')?.textContent).toMatch(/主分类.*审美生活.*正文 · 摄影.*标签.*心理成长.*标签 · 正念/s);
    expect(details('62')?.textContent).toContain('没有匹配任何主题规则');
    input(root.querySelector('article[data-bookmark-id="61"]')!, '主分类', 'learning');
    await vi.waitFor(() => expect(details('61')?.textContent).toMatch(/主分类.*学习效率.*人工调整 · 学习效率/s));
    expect(details('61')?.open).toBe(true);
    expect(details('61')?.textContent).toMatch(/标签.*审美生活.*正文 · 摄影/s);
  });

  it('renders stored classification evidence as literal text', async () => {
    const adapter = createMemoryStorageAdapter();
    const { repository } = await imported(adapter);
    const snapshot = await repository.loadSnapshot();
    const theme = snapshot.state.analysis!.classifications[0].primaryTheme;
    const markup = '<img src="https://example.invalid/evidence">';
    theme.evidence.push({ source: 'text', value: markup });
    await repository.saveState(snapshot.state, snapshot);
    const { root } = await start(adapter);
    click(root, '收藏库');
    const details = root.querySelector('article[data-bookmark-id="11"] details')!;
    expect(details.textContent).toContain(markup);
    expect(details.querySelector('img')).toBeNull();
  });

  it('persists a manual category and recalculates the overview', async () => {
    const { root, repository } = await imported();
    click(root, '收藏库');
    const bookmark = root.querySelector('[data-bookmark-id="11"]')!;
    input(bookmark, '主分类', 'learning');
    await vi.waitFor(async () => expect((await repository.loadState()).edits.themes?.['11']).toBe('learning'));
    click(root, '兴趣总览');
    expect(root.querySelector('main')?.textContent).toContain('学习效率');
    expect(root.querySelector('main')?.textContent).not.toContain('AI 工具');
  });

  it('shows five reasons and persists a changed opportunity score with a new total', async () => {
    const { root, repository } = await imported();
    click(root, '机会清单');
    const opportunity = root.querySelector<HTMLElement>('[data-bookmark-id="11"]')!;
    expect(opportunity.querySelectorAll('input[type="number"]')).toHaveLength(5);
    expect(opportunity.textContent).toContain('启动资源');
    expect(opportunity.textContent).toMatch(/工具.*教程/s);
    expect(opportunity.textContent).toContain('附上复习笔记。');
    const originalTotal = opportunity.querySelector('output')?.textContent;
    input(opportunity, '兴趣匹配', '20');
    await vi.waitFor(async () => {
      const state = await repository.loadState();
      expect(state.edits.scores?.['11']?.interestMatch).toBe(20);
      expect(state.analysis?.opportunities.find(({ bookmarkId }) => bookmarkId === '11')?.score.total).toBe(62.2);
      const displayedTotal = root.querySelector('[data-bookmark-id="11"] output')?.textContent;
      expect(displayedTotal).toContain('62.2');
      expect(displayedTotal).not.toBe(originalTotal);
    });
  });

  it.each([
    ['兴趣匹配', '启动成本', '31', 'interestMatch'],
    ['启动成本', '兴趣匹配', '47', 'startupCost'],
  ] as const)('keeps the keyboard destination when leaving the %s score for %s', async (from, to, value, key) => {
    const { root, repository } = await imported();
    click(root, '机会清单');
    const article = root.querySelector('[data-bookmark-id="11"]')!;
    const source = article.querySelector<HTMLInputElement>(`[aria-label="${from}"]`)!;
    const destination = article.querySelector<HTMLInputElement>(`[aria-label="${to}"]`)!;
    source.focus();
    source.value = value;
    source.dispatchEvent(new Event('change', { bubbles: true }));
    destination.focus();
    await vi.waitFor(() => expect(root.textContent).toContain('评分已更新。'));

    expect((await repository.loadState()).edits.scores?.['11']?.[key]).toBe(Number(value));
    expect(root.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(to);
  });

  it('focuses the destination heading when a score save finishes after navigation', async () => {
    const { root } = await imported();
    click(root, '机会清单');
    input(root.querySelector('[data-bookmark-id="11"]')!, '兴趣匹配', '31');
    const library = findButton(root, '收藏库');
    library.focus();
    library.click();
    expect(root.querySelector('main')?.inert).toBe(true);
    expect(document.activeElement).toBe(library);

    await vi.waitFor(() => expect(root.textContent).toContain('评分已更新。'));
    const heading = root.querySelector('main h1');
    expect(heading?.textContent).toBe('收藏库');
    expect(document.activeElement).toBe(heading);
  });

  it('focuses the heading when score reconciliation disables the focused next-page button', async () => {
    const adapter = createMemoryStorageAdapter();
    const writer = await start(adapter);
    const bookmarks = Array.from({ length: 37 }, (_, index) => ({
      tweet_id: String(index + 1),
      full_text: 'ChatGPT 工具教程',
    }));
    selectFile(writer.root, JSON.stringify({ ...archive, bookmarks }));
    await vi.waitFor(() => expect(writer.root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    const stale = await start(adapter);
    click(stale.root, '机会清单');
    click(stale.root, '下一页');
    const score = stale.root.querySelector('article')!;
    const next = findButton(stale.root, '下一页');
    const removed = bookmarks.find(({ tweet_id }) => tweet_id !== score.getAttribute('data-bookmark-id'))!;

    click(writer.root, '数据管理');
    dropFile(writer.root, JSON.stringify({
      export_metadata: { schema_version: 3, exported_at: '2026-05-21T00:00:00Z' },
      bookmarks: [{ ...removed, full_text: '摄影记录' }],
    }));
    await vi.waitFor(() => expect(writer.root.textContent).toMatch(/更新\s*1/));
    input(score, '兴趣匹配', '31');
    expect(next.disabled).toBe(false);
    next.focus();
    expect(document.activeElement).toBe(next);

    await vi.waitFor(() => expect(stale.root.textContent).toContain('评分已更新。'));
    expect(findButton(stale.root, '下一页').disabled).toBe(true);
    expect(document.activeElement?.tagName).toBe('H1');
    expect(stale.root.contains(document.activeElement)).toBe(true);
  });

  it('rebases an independent score change over newer imported content and categories', async () => {
    const adapter = createMemoryStorageAdapter();
    const writer = await imported(adapter);
    const stale = await start(adapter);
    click(stale.root, '机会清单');
    click(writer.root, '数据管理');
    dropFile(writer.root, JSON.stringify({
      export_metadata: { schema_version: 3, exported_at: '2026-05-21T00:00:00Z' },
      bookmarks: [
        { tweet_id: '11', full_text: 'ChatGPT 工作流教程：更新说明' },
        { tweet_id: '14', full_text: '新的收藏' },
      ],
    }));
    await vi.waitFor(() => expect(writer.root.textContent).toMatch(/更新\s*1/));
    click(writer.root, '收藏库');
    input(writer.root.querySelector('[data-bookmark-id="11"]')!, '主分类', 'learning');
    await vi.waitFor(() => expect(writer.root.textContent).toContain('主分类已更新。'));
    input(stale.root.querySelector('[data-bookmark-id="11"]')!, '兴趣匹配', '23');
    await vi.waitFor(() => expect(stale.root.textContent).toContain('评分已更新。'));

    const updated = await writer.repository.loadState();
    expect(updated.bookmarks.map(({ id }) => id)).toEqual(['11', '12', '13', '14']);
    expect(updated.bookmarks[0].text).toContain('更新说明');
    expect(updated.edits.themes?.['11']).toBe('learning');
    expect(updated.edits.scores?.['11']?.interestMatch).toBe(23);
  });

  it('refreshes a stale score edit without overriding a newer value for the same dimension', async () => {
    const adapter = createMemoryStorageAdapter();
    const writer = await imported(adapter);
    const stale = await start(adapter);
    click(writer.root, '机会清单');
    click(stale.root, '机会清单');
    input(writer.root.querySelector('[data-bookmark-id="11"]')!, '兴趣匹配', '23');
    await vi.waitFor(() => expect(writer.root.textContent).toContain('评分已更新。'));
    input(stale.root.querySelector('[data-bookmark-id="11"]')!, '兴趣匹配', '55');
    await vi.waitFor(() => expect(stale.root.querySelector('[role="alert"]')?.textContent).toContain('其他页面'));

    expect((await writer.repository.loadState()).edits.scores?.['11']?.interestMatch).toBe(23);
    expect(stale.root.querySelector<HTMLInputElement>('[data-bookmark-id="11"] [aria-label="兴趣匹配"]')?.value).toBe('23');
  });

  it('rejects a stale edit after another tab clears and reimports the same tweet ID', async () => {
    const adapter = createMemoryStorageAdapter();
    const writer = await imported(adapter);
    const stale = await start(adapter);
    click(stale.root, '机会清单');
    click(writer.root, '数据管理');
    click(writer.root, '清空本地数据');
    click(writer.root, '确认清空');
    await vi.waitFor(() => expect(writer.root.querySelector('main h1')?.textContent).toBe('导入收藏'));
    selectFile(writer.root, JSON.stringify({
      ...archive,
      bookmarks: [{ tweet_id: '11', full_text: '新的 ChatGPT 工具教程' }],
    }));
    await vi.waitFor(() => expect(writer.root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    input(stale.root.querySelector('[data-bookmark-id="11"]')!, '兴趣匹配', '23');
    await vi.waitFor(() => expect(stale.root.querySelector('[role="alert"]')?.textContent).toContain('其他页面'));

    const updated = await writer.repository.loadState();
    expect(updated.bookmarks.map(({ text }) => text)).toEqual(['新的 ChatGPT 工具教程']);
    expect(updated.edits).toEqual({});
  });

  it('requires a fresh file selection before importing from a tab opened before clear', async () => {
    const adapter = createMemoryStorageAdapter();
    const writer = await imported(adapter);
    const stale = await start(adapter);
    click(stale.root, '数据管理');
    click(writer.root, '数据管理');
    click(writer.root, '清空本地数据');
    click(writer.root, '确认清空');
    await vi.waitFor(() => expect(writer.root.querySelector('main h1')?.textContent).toBe('导入收藏'));
    dropFile(stale.root, archiveJson);
    await vi.waitFor(() => expect(stale.root.querySelector('[role="alert"]')?.textContent).toContain('其他页面'));
    expect((await writer.repository.loadState()).bookmarks).toEqual([]);

    dropFile(stale.root, archiveJson);
    await vi.waitFor(() => expect(stale.root.textContent).toMatch(/新增\s*3/));
    expect((await writer.repository.loadState()).bookmarks).toHaveLength(3);
  });

  it('requires a fresh clear confirmation when a newer tab changes the collection', async () => {
    const adapter = createMemoryStorageAdapter();
    const writer = await imported(adapter);
    const stale = await start(adapter);
    click(stale.root, '数据管理');
    click(stale.root, '清空本地数据');
    click(writer.root, '数据管理');
    dropFile(writer.root, JSON.stringify({ ...archive, bookmarks: [{ tweet_id: '14', full_text: '摄影' }] }));
    await vi.waitFor(() => expect(writer.root.textContent).toMatch(/新增\s*1/));
    click(stale.root, '确认清空');
    await vi.waitFor(() => expect(stale.root.querySelector('[role="alert"]')?.textContent).toContain('再次确认清空'));
    expect((await writer.repository.loadState()).bookmarks).toHaveLength(4);
    expect(stale.root.textContent).toMatch(/本地收藏\s*4/);
  });

  it('shows the last available opportunity page after an import reduces the results', async () => {
    const { root } = await start();
    const bookmarks = Array.from({ length: 19 }, (_, index) => ({
      tweet_id: String(index + 1),
      full_text: 'ChatGPT 工具教程',
    }));
    selectFile(root, JSON.stringify({ ...archive, bookmarks }));
    await vi.waitFor(() => expect(root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    click(root, '机会清单');
    click(root, '下一页');
    expect(cards(root)).toHaveLength(1);
    click(root, '数据管理');
    dropFile(root, JSON.stringify({
      export_metadata: { schema_version: 3, exported_at: '2026-05-21T00:00:00Z' },
      bookmarks: bookmarks.slice(0, 2).map(({ tweet_id }) => ({ tweet_id, full_text: '摄影记录' })),
    }));
    await vi.waitFor(() => expect(root.textContent).toMatch(/更新\s*2/));
    click(root, '机会清单');
    expect(cards(root)).toHaveLength(17);
  });

  it('keeps saved data until clear is explicitly confirmed', async () => {
    const { root, repository } = await imported();
    click(root, '数据管理');
    click(root, '清空本地数据');
    expect(root.querySelector('[role="alertdialog"]')?.textContent).toContain('此操作无法撤销');
    expect((await repository.loadState()).bookmarks).toHaveLength(3);
    click(root, '取消');
    expect(root.querySelector('[role="alertdialog"]')).toBeNull();
    expect((await repository.loadState()).bookmarks).toHaveLength(3);
    click(root, '清空本地数据');
    click(root, '确认清空');
    await vi.waitFor(() => expect(root.querySelector('main h1')?.textContent).toBe('导入收藏'));
    expect((await repository.loadState()).bookmarks).toEqual([]);
  });

  it('offers local downloads only when bookmarks are available', async () => {
    const { root } = await start();
    click(root, '数据管理');
    for (const label of ['下载 Markdown', '下载 JSON']) expect(findButton(root, label).disabled).toBe(true);
  });

  it('downloads the current report and analysis bundle with the right filenames and content', async () => {
    const { root } = await imported();
    click(root, '数据管理');
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:analysis-export');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const downloads: string[] = [];
    const clickLink = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.href).toBe('blob:analysis-export');
      downloads.push(this.download);
    });
    vi.useFakeTimers();
    try {
      click(root, '下载 Markdown');
      click(root, '下载 JSON');
      expect(downloads).toEqual(['x-interest-radar-analysis.md', 'x-interest-radar-analysis.json']);
      const [markdown, json] = create.mock.calls.map(([blob]) => blob as Blob);
      expect(markdown.type).toBe('text/markdown;charset=utf-8');
      expect(json.type).toBe('application/json;charset=utf-8');
      expect(await markdown.text()).toContain('收藏总量：3');
      expect(JSON.parse(await json.text()).totals.bookmarks).toBe(3);
      expect(root.querySelector('[role="status"]')?.textContent).toBe('已发起 JSON 下载。');
      expect(document.querySelector('a[download]')).toBeNull();
      await vi.runAllTimersAsync();
      expect(revoke.mock.calls).toEqual([['blob:analysis-export'], ['blob:analysis-export']]);
    } finally {
      vi.useRealTimers();
      clickLink.mockRestore();
      revoke.mockRestore();
      create.mockRestore();
    }
  });

  it('renders missing fields and markup-like content as literal text without loading external media', async () => {
    const { root } = await start();
    const markup = '<img src="https://evil.example/image" onerror="alert(1)">';
    selectFile(root, JSON.stringify({
      ...archive,
      bookmarks: [
        { tweet_id: '21', full_text: markup, media: [{ url: 'https://evil.example/preview.jpg' }] },
        { tweet_id: '22', author: { name: '<script>author</script>' } },
      ],
    }));
    await vi.waitFor(() => expect(root.querySelector('main h1')?.textContent).toBe('兴趣总览'));
    click(root, '收藏库');
    expect(root.querySelector('main')?.textContent).toContain(markup);
    expect(root.querySelector('main')?.textContent).toContain('<script>author</script>');
    expect(root.querySelector('main')?.textContent).toContain('未知作者');
    expect(root.querySelector('main')?.textContent).toContain('暂无正文');
    expect(root.querySelector('main img, main script, main iframe')).toBeNull();
  });
});
