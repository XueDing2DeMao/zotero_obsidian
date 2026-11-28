import type { FigureBatch, FigureGroup, FigureChoice } from './engine/figureResults';
import styles from './figurePicker.css';

export type Discover = (signal: AbortSignal, progress: (file: number, files: number, page: number, total: number) => void,
  addGroup: (group: FigureGroup, showTitle: boolean) => void) => Promise<void>;

export function mountFigureGallery(host: HTMLElement, discover: Discover, commit: (batch: FigureBatch) => Promise<void>) {
  const doc = host.ownerDocument, win = doc.defaultView!;
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string): HTMLElementTagNameMap[K] {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', tag) as HTMLElementTagNameMap[K];
    if (text) node.textContent = text;
    return node;
  }
  const panel = element('div');
  panel.className = 'zos-figure-picker';
  const style = element('style', styles);
  const header = element('header');
  const scan = element('button', '识别插图'), cancel = element('button', '取消识别');
  const bulk = element('label');
  const all = element('input');
  all.type = 'checkbox';
  bulk.append(all, doc.createTextNode('全选'));
  header.append(scan, cancel, bulk);
  const status = element('div');
  status.setAttribute('role', 'status');
  const gallery = element('div');
  gallery.className = 'gallery';
  const actions = element('div');
  actions.className = 'actions';
  const remove = element('button', '移除所选嵌入'), save = element('button', '导入所选图片');
  actions.append(save, remove);
  panel.append(style, header, status, actions, gallery);
  host.append(panel);

  const cards: { group: FigureGroup; figure: FigureChoice; box: HTMLInputElement; legend: HTMLElement }[] = [];
  const urls: string[] = [];
  let session = new win.AbortController();
  let phase: 'idle' | 'scanning' | 'ready' | 'saving' = 'idle';

  let automatic = false;

  function clearResults() {
    session.abort();
    cards.length = 0;
    gallery.replaceChildren();
    for (const url of urls.splice(0)) win.URL.revokeObjectURL(url);
  }

  function refresh(message?: string) {
    const selected = cards.filter(c => c.box.checked);
    const available = cards.filter(c => c.figure.available);
    const checked = available.filter(c => c.box.checked).length;
    bulk.hidden = !available.length;
    all.disabled = phase !== 'ready';
    all.checked = !!available.length && checked === available.length;
    all.indeterminate = checked > 0 && checked < available.length;
    scan.hidden = phase === 'scanning';
    scan.disabled = phase === 'saving';
    scan.textContent = phase === 'idle' ? '识别插图' : '重新识别';
    cancel.hidden = phase !== 'scanning';
    save.disabled = phase !== 'ready' || !selected.length || checked !== selected.length;
    remove.hidden = !selected.some(c => c.figure.saved);
    remove.disabled = phase !== 'ready' || !selected.every(c => c.figure.saved);
    for (const { box } of cards) box.disabled = phase === 'saving';
    if (message !== undefined) status.textContent = message;
    else if (phase === 'ready') status.textContent = cards.length
      ? '共 ' + cards.length + ' 张 · 已选 ' + selected.length + ' 张' : '未找到带编号图注的插图。';
  }

  function setLegend(legend: HTMLElement, box: HTMLInputElement, figure: FigureChoice, title: string) {
    legend.textContent = figure.tag + ' · 第 ' + figure.pageLabel + ' 页' + (figure.saved ? ' · 已导入' : '');
    box.setAttribute('aria-label', title + ' · ' + legend.textContent);
  }

  function addGroup(group: FigureGroup, showTitle: boolean, signal: AbortSignal) {
    if (signal.aborted) return;
    if (showTitle) gallery.append(element('h3', group.title));
    if (group.warning || (showTitle && !group.choices.length)) {
      gallery.append(element('p', group.warning || '未找到带编号图注的插图。'));
    }
    const grid = element('div');
    grid.className = 'grid';
    for (const figure of group.choices) {
      const card = element('label');
      card.className = 'card';
      const box = element('input');
      box.type = 'checkbox';
      box.onchange = () => refresh();
      const thumb = element('span');
      thumb.className = 'thumb';
      const img = element('img');
      img.alt = '';
      img.loading = 'lazy';
      if (figure.thumbnail) {
        img.src = figure.thumbnail;
        thumb.append(img);
      } else if (figure.savedPreview) {
        void figure.savedPreview().then(bytes => {
          if (signal.aborted) return;
          const url = win.URL.createObjectURL(new win.Blob([new Uint8Array(bytes)], { type: 'image/png' }));
          urls.push(url);
          img.src = url;
          thumb.replaceChildren(img);
        }).catch(() => { if (!signal.aborted) thumb.textContent = '预览不可用'; });
      } else thumb.textContent = '预览不可用';
      const legend = element('span');
      legend.className = 'legend';
      setLegend(legend, box, figure, group.title);
      card.append(box, thumb, legend);
      if (figure.comment) {
        const caption = element('span', figure.comment);
        caption.className = 'caption';
        caption.title = figure.comment;
        card.append(caption);
      }
      cards.push({ group, figure, box, legend });
      grid.append(card);
    }
    gallery.append(grid);
    refresh();
  }

  async function start(auto = false) {
    if (phase === 'scanning' || phase === 'saving') return;
    clearResults();
    session = new win.AbortController();
    const { signal } = session;
    phase = 'scanning';
    automatic = auto;
    refresh('正在读取本地 PDF…');
    try {
      await discover(signal, (file, files, page, total) => {
        if (!signal.aborted) status.textContent = '正在识别插图 · ' + (files > 1 ? 'PDF ' + file + '/' + files + ' · ' : '') + '第 ' + page + ' / ' + total + ' 页';
      }, (group, showTitle) => addGroup(group, showTitle, signal));
      if (signal.aborted) return;
      phase = 'ready';
      refresh();
    } catch (error: any) {
      if (signal.aborted) return;
      phase = 'ready';
      refresh(error?.message || '插图识别失败，请重试');
    }
  }

  async function submit(include: boolean) {
    if (include ? save.disabled : remove.disabled || remove.hidden) return;
    const { signal } = session;
    const selected = cards.filter(c => c.box.checked);
    const figures: FigureBatch['figures'] = [];
    phase = 'saving';
    const progress = (n: number) => { if (!signal.aborted) status.textContent = '正在准备原图 · ' + n + ' / ' + selected.length; };
    refresh();
    try {
      if (include) {
        progress(0);
        for (const group of new Set(selected.map(c => c.group))) {
          const chosen = selected.filter(c => c.group === group);
          const pngs = await group.render!(chosen.map(c => c.figure.id), signal, n => progress(figures.length + n));
          signal.throwIfAborted();
          chosen.forEach(({ figure }, i) => {
            const { id, tag, comment, pageIndex, pageLabel } = figure;
            figures.push({ attachmentKey: group.key, figureID: id, include: true,
              snapshot: { id, tag, comment, pageIndex, pageLabel, attachmentKey: group.key, png: pngs[i] } });
          });
        }
      } else {
        for (const { group, figure } of selected) figures.push({ attachmentKey: group.key, figureID: figure.id, include: false });
      }
      status.textContent = '正在更新 Obsidian 笔记…';
      await commit({ figures });
      if (signal.aborted) return;
      for (const { figure, group, box, legend } of selected) {
        figure.saved = include;
        box.checked = false;
        setLegend(legend, box, figure, group.title);
      }
      // An offline saved image has no current PDF candidate once its embed is removed.
      for (let i = cards.length - 1; i >= 0; i--) {
        const { figure, box } = cards[i];
        if (!figure.saved && !figure.available) { box.parentElement?.remove(); cards.splice(i, 1); }
      }
      phase = 'ready';
      refresh((include ? '已导入 ' : '已移除 ') + selected.length + ' 张');
    } catch (error: any) {
      if (signal.aborted) return;
      phase = 'ready';
      refresh(error?.message || '更新失败，请重试');
    }
  }
  scan.onclick = () => void start();
  function cancelScan() {
    clearResults();
    phase = 'idle';
    refresh('已取消识别');
  }
  cancel.onclick = cancelScan;
  all.onchange = () => {
    for (const { box, figure } of cards) if (figure.available) box.checked = all.checked;
    refresh();
  };
  save.onclick = () => void submit(true);
  remove.onclick = () => void submit(false);
  refresh('');
  return {
    startAutomatic() { if (phase === 'idle') void start(true); },
    cancelAutomatic() { if (phase === 'scanning' && automatic) cancelScan(); },
    destroy() { clearResults(); panel.remove(); },
  };
}
