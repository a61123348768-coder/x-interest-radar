interface ChartRow {
  value: string;
  count: number;
}

const number = new Intl.NumberFormat('zh-CN');
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

/** The labels and values remain readable independently of the CSS bars. */
export function barChart(rows: ChartRow[], emptyText: string, total?: number): HTMLElement {
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = emptyText;
    return empty;
  }
  const list = document.createElement('ul');
  list.className = 'bar-chart';
  const max = total ?? rows.reduce((largest, row) => Math.max(largest, row.count), 1);
  for (const { value, count } of rows) {
    const item = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = value;
    const amount = document.createElement('span');
    amount.className = 'chart-value';
    amount.textContent = total ? `${number.format(count)} · ${percent.format(count / total)}` : number.format(count);
    const track = document.createElement('span');
    track.className = 'bar-track';
    track.setAttribute('aria-hidden', 'true');
    const bar = document.createElement('span');
    bar.className = 'bar-fill';
    bar.style.setProperty('--bar-size', `${count / max * 100}%`);
    track.append(bar);
    item.append(label, amount, track);
    list.append(item);
  }
  return list;
}

export function timelineChart(rows: ChartRow[]): HTMLElement {
  if (!rows.length) return barChart(rows, '暂无首次收录日期。');

  const list = document.createElement('ol');
  list.className = 'timeline-chart';
  if (rows.length > 4) {
    list.tabIndex = 0;
    list.setAttribute('aria-label', '每月首次收录的收藏数量');
  }
  const max = rows.reduce((largest, row) => Math.max(largest, row.count), 1);
  for (const { value, count } of rows) {
    const item = document.createElement('li');
    const amount = document.createElement('span');
    amount.className = 'chart-value';
    amount.textContent = number.format(count);
    const track = document.createElement('span');
    track.className = 'timeline-track';
    track.setAttribute('aria-hidden', 'true');
    const bar = document.createElement('span');
    bar.className = 'timeline-fill';
    bar.style.setProperty('--bar-size', `${count / max * 100}%`);
    const month = document.createElement('time');
    month.dateTime = value;
    month.textContent = value;
    track.append(bar);
    item.append(amount, track, month);
    list.append(item);
  }
  return list;
}
