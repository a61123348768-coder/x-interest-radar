import { analyzeBookmarks, type AggregateCount, type AnalysisResult, type BookmarkClassification, type Opportunity, type UserEdits } from './analyzer';
import { barChart, timelineChart } from './charts';
import { ANALYSIS_EXPORT_FILENAMES, buildJsonExport, buildMarkdownExport } from './exporters';
import { mergeArchives, type MergeResult } from './merge';
import { accountRedactor, type RedactAccountId } from './privacy';
import { parseXArchive } from './parser';
import { EVIDENCE_SOURCE_LABELS, SCORE_DIMENSION_LABELS, type Evidence, type ScoreDimension } from './scoring';
import {
  clearState, createEmptyState, loadSnapshot, saveState, StateConflictError, type AppState, type StateSnapshot,
} from './storage';
import { THEME_LABELS, type ThemeId } from './taxonomy';
import type { Bookmark, BookmarkAuthor } from './types';

const navigation = {
  import: { label: '导入收藏', icon: 'import' },
  overview: { label: '兴趣总览', icon: 'overview' },
  library: { label: '收藏库', icon: 'library' },
  opportunities: { label: '机会清单', icon: 'opportunities' },
  data: { label: '数据管理', icon: 'data' },
} as const;

type View = keyof typeof navigation;
type Repository = { loadSnapshot: typeof loadSnapshot; saveState: typeof saveState; clearState: typeof clearState };
type Option = readonly [string, string];

const browserRepository: Repository = { loadSnapshot, saveState, clearState };
const themes = Object.entries(THEME_LABELS);
const dimensions = Object.keys(SCORE_DIMENSION_LABELS) as ScoreDimension[];
const pageSize = 18;
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeZone: 'UTC' });
const languageNames = new Intl.DisplayNames(['zh-CN'], { type: 'language', fallback: 'none' });
const demoArchive = {
  export_metadata: { tool: 'xarchive', schema_version: 3, exported_at: '2026-06-01T00:00:00Z' },
  bookmarks: [
    {
      tweet_id: '101', full_text: '用 ChatGPT 写一个整理阅读笔记的工作流。这里是我用过的模板和提示词。',
      lang: 'zh', author: { name: '示例作者', screen_name: 'sample_writer' }, _archive: { first_seen_at: '2026-05-16T00:00:00Z' },
    },
    {
      tweet_id: '102', full_text: 'Python tutorial: create a tiny dashboard from your own data.',
      lang: 'en', author: { name: '示例作者', screen_name: 'sample_reader' }, _archive: { first_seen_at: '2026-04-23T00:00:00Z' },
    },
    {
      tweet_id: '103', full_text: '周末练习摄影，把三张照片做成一张小画报。',
      lang: 'zh', _archive: { first_seen_at: '2026-06-01T00:00:00Z' },
    },
  ],
};

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function icon(name: string): HTMLElement {
  const node = element('span', `icon icon--${name}`);
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function button(text: string, action: () => void, className = 'button button--secondary'): HTMLButtonElement {
  const node = element('button', className, text);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function heading(title: string, description: string): HTMLElement {
  const section = element('header', 'page-heading');
  const h1 = element('h1', '', title);
  h1.tabIndex = -1;
  section.append(h1, element('p', 'muted', description));
  return section;
}

function panel(title: string, ...children: (Node | string)[]): HTMLElement {
  const node = element('section', 'panel');
  node.append(element('h2', '', title), ...children);
  return node;
}

function field(label: string, control: HTMLInputElement | HTMLSelectElement, ariaLabel = label): HTMLLabelElement {
  const wrapper = element('label', 'field');
  control.setAttribute('aria-label', ariaLabel);
  wrapper.append(element('span', 'field-label', label), control);
  return wrapper;
}

function select(options: Option[], value: string): HTMLSelectElement {
  const control = element('select');
  for (const [id, label] of options) {
    const option = element('option', '', label);
    option.value = id;
    control.append(option);
  }
  control.value = value;
  return control;
}

function authorHandle(author: BookmarkAuthor | null): string {
  return author?.screenName ? `@${author.screenName}` : author?.name || '未知作者';
}

function authorLabel(author: BookmarkAuthor | null): string {
  const handle = authorHandle(author);
  return author?.name && author.screenName ? `${author.name} ${handle}` : handle;
}

function displayLanguage(language: string): string {
  try {
    return languageNames.of(language) ?? language;
  } catch {
    return language;
  }
}

function formatDate(value: string | null | undefined): string {
  return value ? date.format(new Date(value)) : '日期未提供';
}

function metric(label: string, value: string | number): HTMLElement {
  const group = element('div', 'metric');
  group.append(element('dt', '', label), element('dd', '', typeof value === 'number' ? number.format(value) : value));
  return group;
}

function overview(analysis: AnalysisResult, redact: RedactAccountId): DocumentFragment {
  const content = document.createDocumentFragment();
  const metrics = element('dl', 'metrics');
  metrics.append(
    metric('收藏总量', analysis.totalBookmarks),
    metric('兴趣主题', analysis.themes.length),
    metric('可执行机会', analysis.opportunities.length),
    metric('来源站点', analysis.domains.length),
  );
  const ranked = (rows: AggregateCount[], emptyText: string) => barChart(
    rows.slice(0, 8).map(({ value, count }) => ({ value: redact(value), count })), emptyText,
  );
  const charts = element('div', 'overview-grid');
  charts.append(
    panel('首次收录趋势', timelineChart(analysis.timeline)),
    panel('主题占比', barChart(analysis.themes.map(({ label, count }) => ({ value: label, count })), '暂无主题。', analysis.totalBookmarks)),
    panel('常见关键词', ranked(analysis.keywords, '暂无关键词。')),
    panel('常见作者', ranked(analysis.authors, '暂无作者。')),
    panel('来源站点', ranked(analysis.domains, '暂无来源站点。')),
  );
  content.append(metrics, charts);
  return content;
}

function originalLink(bookmark: Bookmark, redact: RedactAccountId): HTMLAnchorElement | undefined {
  if (!/^\d+$/.test(bookmark.id) || redact(bookmark.id) !== bookmark.id) return undefined;
  const link = element('a', 'text-link', '查看原帖 ↗');
  link.href = `https://x.com/i/web/status/${bookmark.id}`;
  link.id = `original-${bookmark.id}`;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function bookmarkMetadata(bookmark: Bookmark, redact: RedactAccountId): HTMLElement {
  const node = element('p', 'bookmark-meta');
  node.append(element('strong', '', redact(authorLabel(bookmark.author))));
  if (bookmark.firstSeenAt) {
    const time = element('time', '', formatDate(bookmark.firstSeenAt));
    time.dateTime = bookmark.firstSeenAt;
    node.append(time);
  }
  if (bookmark.language) node.append(element('span', '', redact(displayLanguage(bookmark.language))));
  return node;
}

function bookmarkCard(
  bookmark: Bookmark, classification: BookmarkClassification | undefined,
  redact: RedactAccountId, expandedEvidence: Set<string>, changeTheme: (theme: ThemeId) => void,
): HTMLElement {
  const article = element('article', 'panel bookmark-card');
  article.dataset.bookmarkId = bookmark.id;
  article.append(bookmarkMetadata(bookmark, redact), element('p', 'bookmark-text', redact(bookmark.text) || '暂无正文'));
  if (bookmark.quotedTweet?.text) {
    article.append(element('blockquote', 'bookmark-quote', redact(bookmark.quotedTweet.text)));
  }

  const tags = [...(classification?.tags.map(({ label }) => label) ?? []), ...bookmark.folders, ...bookmark.hashtags.map((tag) => `#${tag}`)];
  if (tags.length) {
    const list = element('ul', 'tag-list');
    for (const tag of new Set(tags)) list.append(element('li', 'tag', redact(tag)));
    article.append(list);
  }

  if (classification) {
    const details = element('details', 'classification-details');
    details.open = expandedEvidence.has(bookmark.id);
    details.addEventListener('toggle', () => {
      if (!details.isConnected) return;
      if (details.open) expandedEvidence.add(bookmark.id);
      else expandedEvidence.delete(bookmark.id);
    });
    details.append(element('summary', '', '分类依据'));
    const reasons = element('dl');
    for (const [index, match] of [classification.primaryTheme, ...classification.tags].entries()) {
      const evidence = element('dd');
      evidence.append(evidenceList(match.evidence, redact));
      reasons.append(element('dt', '', `${index === 0 ? '主分类' : '标签'} · ${match.label}`), evidence);
    }
    details.append(reasons);
    article.append(details);
  }

  const actions = element('footer', 'card-actions');
  const theme = select(themes, classification?.primaryTheme.id ?? 'unsorted');
  theme.id = `theme-${bookmark.id}`;
  theme.addEventListener('change', () => {
    if (!Object.hasOwn(THEME_LABELS, theme.value)) return;
    expandedEvidence.add(bookmark.id);
    changeTheme(theme.value as ThemeId);
  });
  actions.append(field('主分类', theme));
  const original = originalLink(bookmark, redact);
  if (original) actions.append(original);
  article.append(actions);
  return article;
}

function evidenceList(evidence: readonly Evidence[], redact: RedactAccountId): HTMLUListElement {
  const list = element('ul', 'evidence');
  for (const { source, value } of evidence) list.append(element('li', '', `${EVIDENCE_SOURCE_LABELS[source]} · ${redact(value)}`));
  return list;
}

function opportunityCard(
  bookmark: Bookmark,
  opportunity: Opportunity,
  redact: RedactAccountId,
  open: boolean,
  toggle: (open: boolean) => void,
  changeScore: (dimension: ScoreDimension, value: number) => void,
): HTMLElement {
  const article = element('article', 'panel opportunity-card');
  article.dataset.bookmarkId = bookmark.id;
  const text = redact(bookmark.text);
  const [firstLine, ...remainingLines] = text.trim().split(/\r?\n/);
  const cardTitle = bookmark.card?.title && redact(bookmark.card.title.trim());
  const title = element('h2', 'opportunity-title', cardTitle || firstLine || '暂无正文');
  const score = element('output', 'score-total', number.format(opportunity.score.total));
  score.setAttribute('aria-label', '综合评分');
  const scoreGroup = element('div', 'score-badge');
  scoreGroup.append(score, element('span', '', '综合分'));
  const header = element('header', 'opportunity-header');
  header.append(title, scoreGroup);
  article.append(bookmarkMetadata(bookmark, redact), header);

  const body = cardTitle ? text : remainingLines.join('\n');
  if (body) article.append(element('p', 'bookmark-text', body));
  const tags = element('ul', 'tag-list');
  for (const signal of opportunity.signals) tags.append(element('li', 'tag tag--accent', signal.label));
  article.append(tags);

  const details = element('details', 'score-details');
  details.open = open;
  details.addEventListener('toggle', () => toggle(details.open));
  const summary = element('summary', '', '评分依据与调整');
  summary.id = `score-summary-${bookmark.id}`;
  details.append(summary);
  const scores = element('div', 'score-grid');
  for (const dimension of dimensions) {
    const { value, evidence, reason } = opportunity.score.dimensions[dimension];
    const label = SCORE_DIMENSION_LABELS[dimension];
    const control = element('input');
    control.type = 'number';
    control.id = `score-${bookmark.id}-${dimension}`;
    control.min = '0';
    control.max = '100';
    control.step = 'any';
    control.value = String(value);
    control.addEventListener('change', () => {
      if (!Number.isFinite(control.valueAsNumber) || control.valueAsNumber < 0 || control.valueAsNumber > 100) {
        control.setCustomValidity('请输入 0 到 100 之间的分数。');
        control.reportValidity();
        return;
      }
      control.setCustomValidity('');
      if (control.valueAsNumber !== value) changeScore(dimension, control.valueAsNumber);
    });
    control.addEventListener('input', () => control.setCustomValidity(''));
    const item = element('div', 'score-dimension');
    const reasonText = element('p', 'muted', redact(reason));
    reasonText.id = `${control.id}-reason`;
    control.setAttribute('aria-describedby', reasonText.id);
    item.append(field(label, control), reasonText, evidenceList(evidence, redact));
    scores.append(item);
  }
  details.append(scores);
  article.append(details);
  const original = originalLink(bookmark, redact);
  if (original) article.append(original);
  return article;
}

function searchText(bookmark: Bookmark): string {
  return [
    bookmark.text, bookmark.quotedTweet?.text, bookmark.card?.title, bookmark.card?.description,
    authorLabel(bookmark.author), ...bookmark.urls, ...bookmark.hashtags, ...bookmark.folders,
  ].join(' ').normalize('NFKC').toLowerCase();
}

function dateCompare(first: Bookmark, second: Bookmark, oldest: boolean): number {
  if (first.firstSeenAt === second.firstSeenAt) return 0;
  if (!first.firstSeenAt) return 1;
  if (!second.firstSeenAt) return -1;
  const difference = Date.parse(first.firstSeenAt) - Date.parse(second.firstSeenAt);
  return oldest ? difference : -difference;
}

function emptyView(message: string, openImport: () => void): HTMLElement {
  const node = element('div', 'panel empty-state');
  node.append(icon('radar'), element('p', 'muted', message), button('前往导入', openImport, 'button button--primary'));
  return node;
}

function summarizeImport(summary: MergeResult['summary']): HTMLElement {
  const metrics = element('dl', 'metrics metrics--import');
  metrics.append(metric('新增', summary.added), metric('更新', summary.updated), metric('未变', summary.unchanged), metric('跳过', summary.skipped));
  return panel('本次导入', metrics);
}

export async function mountApp(root: HTMLElement, repository: Repository = browserRepository): Promise<void> {
  let state = createEmptyState();
  let redact = accountRedactor(state);
  let snapshot: StateSnapshot | undefined;
  let view: View = 'import';
  let working = false;
  let readFailed = false;
  let lastImport: MergeResult['summary'] | undefined;
  const filters = { query: '', theme: '', language: '', author: '', sort: 'newest' };
  const expandedScores = new Map<string, boolean>();
  const expandedEvidence = new Set<string>();
  let libraryPage = 0;
  let opportunitiesPage = 0;

  const skip = element('a', 'skip-link', '跳至主要内容');
  skip.href = '#main-content';
  const shell = element('div', 'shell');
  const sidebar = element('aside', 'sidebar');
  const brand = element('div', 'brand');
  brand.append(icon('radar'), element('span', '', 'X 兴趣雷达'));
  const nav = element('nav', 'navigation');
  nav.setAttribute('aria-label', '主导航');
  const navButtons = new Map<View, HTMLButtonElement>();
  for (const key of Object.keys(navigation) as View[]) {
    const entry = navigation[key];
    const item = button(entry.label, () => navigate(key), 'nav-button');
    item.prepend(icon(entry.icon));
    navButtons.set(key, item);
    nav.append(item);
  }
  const privacy = element('p', 'sidebar-privacy', '资料仅保存在此浏览器');
  privacy.prepend(icon('lock'));
  sidebar.append(brand, nav, privacy);
  const workspace = element('div', 'workspace');
  const notice = element('p', 'notice');
  notice.setAttribute('role', 'status');
  const error = element('p', 'notice notice--error');
  error.setAttribute('role', 'alert');
  const main = element('main');
  main.id = 'main-content';
  main.tabIndex = -1;
  workspace.append(notice, error, main);
  shell.append(sidebar, workspace);
  root.replaceChildren(skip, shell);
  root.addEventListener('dragover', preventFileNavigation);
  root.addEventListener('drop', preventFileNavigation);

  function preventFileNavigation(event: DragEvent) {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  }

  function announce(message = '', failure = '') {
    notice.textContent = message;
    error.textContent = failure;
  }

  function navigate(next: View) {
    if (!working && !readFailed) announce();
    view = next;
    render();
    focusHeading();
  }

  function focusHeading() {
    main.querySelector('h1')?.focus();
  }

  function adopt(saved: StateSnapshot) {
    if (snapshot && snapshot.generation !== saved.generation) {
      lastImport = undefined;
      expandedScores.clear();
      expandedEvidence.clear();
      libraryPage = 0;
      opportunitiesPage = 0;
      Object.assign(filters, { query: '', theme: '', language: '', author: '', sort: 'newest' });
    }
    snapshot = saved;
    const current = saved.state;
    redact = accountRedactor(current);
    state = current.bookmarks.length && !current.analysis
      ? { ...current, analysis: analyzeBookmarks(current.bookmarks, current.edits) }
      : current;
    readFailed = false;
  }

  async function restore() {
    if (working) return;
    working = true;
    main.inert = true;
    main.setAttribute('aria-busy', 'true');
    announce('正在读取本地收藏…');
    try {
      adopt(await repository.loadSnapshot());
      view = state.bookmarks.length ? 'overview' : 'import';
      announce();
    } catch (cause) {
      readFailed = true;
      announce('', `无法读取本地数据。 ${cause instanceof Error ? cause.message : ''}`.trim());
    } finally {
      working = false;
      render();
    }
  }

  async function operate(action: () => Promise<string>, keepFocus = false) {
    if (working) return;
    working = true;
    const previousView = view;
    const previousGeneration = snapshot?.generation;
    const focusId = document.activeElement instanceof HTMLElement ? document.activeElement.id : '';
    if (keepFocus) {
      for (const control of main.querySelectorAll<HTMLInputElement>('.score-dimension input')) control.readOnly = true;
    } else {
      main.inert = true;
    }
    main.setAttribute('aria-busy', 'true');
    announce('正在处理…');
    try {
      announce(await action());
    } catch (cause) {
      announce('', cause instanceof Error ? cause.message : '无法完成操作，请重试。');
    } finally {
      const active = document.activeElement;
      const sameView = view === previousView;
      const focusTarget = sameView && keepFocus && active instanceof HTMLElement && main.contains(active) ? active : null;
      const focusedBookmark = focusTarget?.closest<HTMLElement>('[data-bookmark-id]')?.dataset.bookmarkId;
      const restoreFocus = previousGeneration === snapshot?.generation;
      if (restoreFocus && focusedBookmark && view === 'opportunities') {
        const rank = state.analysis?.opportunities.findIndex((item) => item.bookmarkId === focusedBookmark) ?? -1;
        if (rank >= 0) {
          opportunitiesPage = Math.floor(rank / pageSize);
          if (focusTarget?.closest('details')?.open) expandedScores.set(focusedBookmark, true);
        }
      }
      working = false;
      render();
      if (!sameView) focusHeading();
      else if (focusTarget || (!keepFocus && focusId)) {
        const targetId = restoreFocus ? (focusTarget?.id || focusId) : '';
        const target = [...main.querySelectorAll<HTMLElement>('[id]')].find(({ id }) => id === targetId);
        const canFocus = target && !target.matches(':disabled') && target.checkVisibility?.({ visibilityProperty: true }) !== false;
        if (canFocus) target.focus();
        if (!canFocus || document.activeElement !== target) focusHeading();
      }
    }
  }

  async function saveChange<T>(apply: (current: AppState) => { next: AppState; result: T }): Promise<T> {
    if (!snapshot) throw new Error('请先读取本地数据。');
    for (let attempts = 0; attempts < 3; attempts++) {
      const base = snapshot;
      const { next, result } = apply(state);
      try {
        adopt(await repository.saveState(next, base));
        return result;
      } catch (cause) {
        if (!(cause instanceof StateConflictError)) {
          throw new Error('无法保存到此浏览器，请检查本地存储空间和权限后重试。', { cause });
        }
        adopt(cause.current);
        if (base.generation !== cause.current.generation) {
          throw new Error('本地数据已在其他页面清空或重新导入。已载入最新数据，请确认后重试。');
        }
      }
    }
    throw new Error('本地数据正在其他页面更新，请重试。');
  }

  function importFile(files: FileList | null) {
    if (working || !files?.length) return;
    if (files.length !== 1 || !/\.json$/i.test(files[0].name)) {
      announce('', '请选择一个 xarchive 导出的 .json 文件。');
      return;
    }
    if (readFailed) {
      announce('', '请先重试读取本地数据，再导入新文件。');
      return;
    }
    const file = files[0];
    void operate(async () => {
      let source: string;
      try {
        source = await file.text();
      } catch (cause) {
        throw new Error('无法读取所选文件，请重新选择。', { cause });
      }
      let data: unknown;
      try {
        data = JSON.parse(source);
      } catch (cause) {
        throw new Error('JSON 格式有误，请重新从 xarchive 导出。', { cause });
      }
      const archive = parseXArchive(data);
      lastImport = await saveChange((current) => {
        const merged = mergeArchives(current, archive);
        const analysis = merged.state.analysis ?? analyzeBookmarks(merged.state.bookmarks, merged.state.edits);
        return { next: { ...merged.state, analysis }, result: merged.summary };
      });
      if (view === 'import') view = 'overview';
      const { added, updated, unchanged, skipped } = lastImport;
      return `导入完成。新增 ${added} 条，更新 ${updated} 条，未变 ${unchanged} 条，跳过 ${skipped} 条。`;
    });
  }

  function changeEdits(bookmarkId: string, change: (current: AppState) => UserEdits, message: string, keepFocus = false) {
    void operate(() => saveChange((current) => {
      if (!current.bookmarks.some(({ id }) => id === bookmarkId)) {
        throw new Error('该收藏已在其他页面更新。已载入最新数据，请查看收藏库。');
      }
      const edits = change(current);
      return { next: { ...current, edits, analysis: analyzeBookmarks(current.bookmarks, edits) }, result: message };
    }), keepFocus);
  }

  function changeTheme(bookmarkId: string, theme: ThemeId) {
    const before = state.edits.themes?.[bookmarkId];
    changeEdits(bookmarkId, (current) => {
      const latest = current.edits.themes?.[bookmarkId];
      if (latest !== before && latest !== theme) {
        throw new Error('此分类已在其他页面更新。已载入最新分类，请确认后重试。');
      }
      return { ...current.edits, themes: { ...current.edits.themes, [bookmarkId]: theme } };
    }, '主分类已更新。');
  }

  function changeScore(bookmarkId: string, dimension: ScoreDimension, value: number) {
    const before = state.edits.scores?.[bookmarkId]?.[dimension];
    changeEdits(bookmarkId, (current) => {
      if (!current.analysis?.opportunities.some((item) => item.bookmarkId === bookmarkId)) {
        throw new Error('该机会已在其他页面更新。已载入最新数据，请查看机会清单。');
      }
      const latest = current.edits.scores?.[bookmarkId]?.[dimension];
      if (latest !== before && latest !== value) {
        throw new Error('该分数已在其他页面更新。已载入最新评分，请确认后重试。');
      }
      const scores = { ...current.edits.scores, [bookmarkId]: { ...current.edits.scores?.[bookmarkId], [dimension]: value } };
      return { ...current.edits, scores };
    }, '评分已更新。', true);
  }

  function filePicker() {
    const zone = element('div', 'file-drop');
    zone.dataset.dropZone = '';
    const input = element('input', 'file-input');
    input.type = 'file';
    input.id = 'archive-file';
    input.accept = '.json,application/json';
    input.tabIndex = -1;
    input.hidden = true;
    input.setAttribute('aria-label', 'xarchive JSON 文件');
    input.addEventListener('change', () => {
      importFile(input.files);
      input.value = '';
    });
    const choose = button('选择 JSON 文件', () => input.click(), 'button button--primary');
    choose.id = 'choose-file';
    choose.prepend(icon('import'));
    zone.append(
      icon('file'),
      element('h2', '', '将文件拖到这里'),
      element('p', 'muted', '支持 xarchive 版本 2 和 3 的 JSON 导出文件'),
      choose,
      input,
    );
    zone.addEventListener('dragover', (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      zone.classList.add('file-drop--active');
    });
    zone.addEventListener('dragleave', (event) => {
      if (!(event.relatedTarget instanceof Node) || !zone.contains(event.relatedTarget)) zone.classList.remove('file-drop--active');
    });
    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      zone.classList.remove('file-drop--active');
      importFile(event.dataTransfer?.files ?? null);
    });
    return zone;
  }

  function importView() {
    const content = document.createDocumentFragment();
    const importPanel = element('section', 'panel import-panel');
    importPanel.append(filePicker());
    const example = element('a', 'text-link', '下载示例 JSON ↓');
    example.href = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(demoArchive, null, 2))}`;
    example.download = 'xarchive-example.json';
    const note = element('div', 'import-note');
    const local = element('p', 'muted', '在浏览器内完成分析，关闭或刷新页面后仍可查看。');
    local.prepend(icon('lock'));
    note.append(local, example);
    importPanel.append(note);
    content.append(importPanel);
    if (readFailed) {
      const retry = button('重试读取', async () => {
        await restore();
        if (readFailed) document.getElementById('retry-local-data')?.focus();
        else focusHeading();
      });
      retry.id = 'retry-local-data';
      content.append(retry);
    }
    return content;
  }

  function libraryView(analysis: AnalysisResult) {
    const content = document.createDocumentFragment();
    const toolbar = element('div', 'panel library-toolbar');
    const results = element('div', 'collection-results');
    const search = element('input');
    search.type = 'search';
    search.value = filters.query;
    search.placeholder = '搜索正文、作者、标签或链接';
    search.addEventListener('input', () => {
      filters.query = search.value;
      libraryPage = 0;
      renderResults();
    });
    const languages = new Map<string, string>();
    const authors = new Map<string, string>();
    for (const bookmark of state.bookmarks) {
      const language = bookmark.language ?? '未标注';
      languages.set(language, redact(displayLanguage(language)));
      authors.set(authorHandle(bookmark.author), redact(authorLabel(bookmark.author)));
    }
    const sortOptions = (options: Map<string, string>) => [...options].sort((first, second) => first[1].localeCompare(second[1], 'zh-CN'));
    const filterGroup = element('div', 'library-filters');
    const filterFields: [keyof typeof filters, string, Option[], string][] = [
      ['theme', '主题', [['', '全部主题'], ...themes], '主题筛选'],
      ['language', '语言', [['', '全部语言'], ...sortOptions(languages)], '语言筛选'],
      ['author', '作者', [['', '全部作者'], ...sortOptions(authors)], '作者筛选'],
      ['sort', '时间排序', [['newest', '首次收录 · 最新'], ['oldest', '首次收录 · 最早']], '时间排序'],
    ];
    for (const [key, label, options, ariaLabel] of filterFields) {
      const control = select(options, filters[key]);
      control.addEventListener('change', () => {
        filters[key] = control.value;
        libraryPage = 0;
        renderResults();
      });
      filterGroup.append(field(label, control, ariaLabel));
    }
    toolbar.append(field('搜索收藏', search), filterGroup);
    content.append(toolbar, results);

    const classifications = new Map(analysis.classifications.map((item) => [item.bookmarkId, item]));
    const indexed = state.bookmarks.map((bookmark) => ({ bookmark, query: searchText(bookmark) }));
    renderResults();
    return content;

    function renderResults() {
      const query = filters.query.normalize('NFKC').trim().toLowerCase();
      const matches = indexed.filter(({ bookmark, query: text }) => (
        (!query || text.includes(query))
        && (!filters.theme || classifications.get(bookmark.id)?.primaryTheme.id === filters.theme)
        && (!filters.language || (bookmark.language ?? '未标注') === filters.language)
        && (!filters.author || authorHandle(bookmark.author) === filters.author)
      )).sort((first, second) => dateCompare(first.bookmark, second.bookmark, filters.sort === 'oldest'));
      const summary = element('p', 'result-count', `找到 ${number.format(matches.length)} 条收藏`);
      summary.setAttribute('role', 'status');
      summary.tabIndex = -1;
      results.replaceChildren(summary);
      if (!matches.length) {
        results.append(element('p', 'panel empty-state', '没有符合条件的收藏。'));
        return;
      }
      libraryPage = Math.min(libraryPage, Math.ceil(matches.length / pageSize) - 1);
      const list = element('div', 'bookmark-grid');
      for (const { bookmark } of matches.slice(libraryPage * pageSize, (libraryPage + 1) * pageSize)) {
        list.append(bookmarkCard(bookmark, classifications.get(bookmark.id), redact, expandedEvidence,
          (theme) => changeTheme(bookmark.id, theme)));
      }
      results.append(list);
      results.append(pagination(libraryPage, matches.length, (page) => {
        libraryPage = page;
        renderResults();
        results.querySelector<HTMLElement>('.result-count')?.focus();
      }));
    }
  }

  function pagination(page: number, count: number, change: (page: number) => void): HTMLElement {
    const node = element('div', 'pagination');
    const pages = Math.ceil(count / pageSize);
    if (pages <= 1) return node;
    const previous = button('上一页', () => change(page - 1));
    previous.id = 'previous-page';
    previous.disabled = page === 0;
    const next = button('下一页', () => change(page + 1));
    next.id = 'next-page';
    next.disabled = page + 1 >= pages;
    node.append(previous, element('span', 'muted', `第 ${page + 1} / ${pages} 页`), next);
    return node;
  }

  function opportunitiesView(analysis: AnalysisResult): HTMLElement {
    const section = element('div', 'collection-results');
    if (!analysis.opportunities.length) {
      opportunitiesPage = 0;
      section.append(element('p', 'panel empty-state', '当前收藏中还没有找到可执行的机会。'));
      return section;
    }

    const byId = new Map(state.bookmarks.map((bookmark) => [bookmark.id, bookmark]));
    opportunitiesPage = Math.min(opportunitiesPage, Math.ceil(analysis.opportunities.length / pageSize) - 1);
    const visible = analysis.opportunities.slice(opportunitiesPage * pageSize, (opportunitiesPage + 1) * pageSize);
    const summary = element('p', 'result-count', `共 ${number.format(analysis.opportunities.length)} 个机会 · 按综合分排序`);
    const list = element('div', 'opportunity-list');
    section.append(summary, list);
    for (const [index, item] of visible.entries()) {
      const bookmark = byId.get(item.bookmarkId);
      if (!bookmark) continue;
      list.append(opportunityCard(bookmark, item, redact, expandedScores.get(bookmark.id) ?? index === 0,
        (open) => expandedScores.set(bookmark.id, open),
        (dimension, value) => changeScore(bookmark.id, dimension, value)));
    }
    section.append(pagination(opportunitiesPage, analysis.opportunities.length, (page) => {
      opportunitiesPage = page;
      render();
      focusHeading();
    }));
    return section;
  }

  function clearDialog(trigger: HTMLButtonElement) {
    const dialog = element('dialog', 'confirm-dialog');
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-labelledby', 'clear-title');
    dialog.setAttribute('aria-describedby', 'clear-description');
    const title = element('h2', '', '清空本地数据？');
    title.id = 'clear-title';
    const description = element('p', 'muted', '将删除当前浏览器中的收藏、分析结果和人工调整。此操作无法撤销。');
    description.id = 'clear-description';
    const actions = element('div', 'dialog-actions');
    const cancel = button('取消', dismiss);
    const confirm = button('确认清空', () => {
      dismiss();
      void operate(async () => {
        try {
          adopt(await repository.clearState(snapshot ?? 'unreadable'));
        } catch (cause) {
          if (cause instanceof StateConflictError) {
            adopt(cause.current);
            throw new Error('本地数据已在其他页面更新。请查看当前数据后再次确认清空。');
          }
          throw new Error('无法清空本地数据，请重试。', { cause });
        }
        view = 'import';
        return '已清空本地收藏数据。';
      });
    }, 'button button--danger');
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      dismiss();
    });
    actions.append(cancel, confirm);
    dialog.append(title, description, actions);
    root.append(dialog);
    dialog.showModal();
    cancel.focus();

    function dismiss() {
      dialog.close();
      dialog.remove();
      trigger.focus();
    }
  }

  function downloadAnalysis(format: keyof typeof ANALYSIS_EXPORT_FILENAMES) {
    if (working || readFailed || !state.bookmarks.length) return;
    const markdown = format === 'markdown';
    const label = markdown ? 'Markdown' : 'JSON';
    try {
      const content = markdown ? buildMarkdownExport(state) : JSON.stringify(buildJsonExport(state), null, 2);
      const type = markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8';
      const link = element('a');
      link.hidden = true;
      link.download = ANALYSIS_EXPORT_FILENAMES[format];
      const url = URL.createObjectURL(new Blob([content], { type }));
      try {
        link.href = url;
        root.append(link);
        link.click();
      } finally {
        link.remove();
        // Keep the Blob URL available while the browser starts the download.
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      announce(`已发起 ${label} 下载。`);
    } catch {
      announce('', `无法生成 ${label} 下载，请重试。`);
    }
  }

  function dataView() {
    const content = element('div', 'data-grid');
    const status = element('dl', 'metrics metrics--data');
    status.append(metric('本地收藏', state.bookmarks.length), metric('最近导出日期', formatDate(state.metadata?.exportedAt)));
    const importPanel = panel('增量导入', element('p', 'muted', '按推文 ID 合并收藏，并保留你的分类和评分调整。'), filePicker());
    const clear = button('清空本地数据', () => clearDialog(clear), 'button button--danger-outline');
    clear.id = 'clear-local-data';
    clear.disabled = state.bookmarks.length === 0 && !readFailed;
    const exports = element('div', 'export-actions');
    const markdown = button('下载 Markdown', () => downloadAnalysis('markdown'));
    const json = button('下载 JSON', () => downloadAnalysis('json'));
    markdown.disabled = json.disabled = readFailed || state.bookmarks.length === 0;
    exports.append(markdown, json);
    content.append(panel('本地数据', status), importPanel);
    if (lastImport) content.append(summarizeImport(lastImport));
    content.append(panel(
      '导出分析',
      element('p', 'muted', 'Markdown 汇总主题和机会，JSON 也包含分析所用的收藏正文、作者和链接。'),
      exports,
    ));
    content.append(panel('清除数据', element('p', 'muted', '从当前浏览器删除收藏、分析结果和人工调整。'), clear));
    return content;
  }

  function render() {
    const descriptions: Record<View, string> = {
      import: '导入从 xarchive 导出的 X 收藏文件，梳理你的兴趣和可执行机会。',
      overview: '浏览收藏的主题、来源和新增趋势。',
      library: '搜索收藏，查看分类并按需要调整。',
      opportunities: '查看收藏中的工具、教程与项目线索。五项评分为规则估算，可自行调整。',
      data: '在此浏览器中管理收藏，并导出分析结果。',
    };
    for (const [key, item] of navButtons) {
      if (view === key) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    }
    main.inert = working;
    main.setAttribute('aria-busy', String(working));
    main.replaceChildren(heading(navigation[view].label, descriptions[view]));
    if (view === 'import') main.append(importView());
    else if (view === 'data') main.append(dataView());
    else if (!state.analysis) main.append(emptyView('导入收藏后即可查看这里的内容。', () => navigate('import')));
    else if (view === 'overview') main.append(overview(state.analysis, redact));
    else if (view === 'library') main.append(libraryView(state.analysis));
    else main.append(opportunitiesView(state.analysis));
  }

  await restore();
}
