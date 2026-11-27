import { recognizeImages, recognitionFailure } from './annotationVision';
import { captureAnnotationImages } from './captureAnnotation';
import { getVisionSettings, validateVisionSettings } from './settings';
import { ensureDir } from '../vault/fs';

export function appendRecognition(comment: string, markdown: string): string {
  const block = `【公式与上下标识别】\n${markdown.trim()}\n【识别结束】`;
  return comment.includes(block) ? comment : [comment, block].filter(Boolean).join('\n\n');
}

export class ReaderRecognitionAction {
  private active = new Map<string, Promise<void>>();
  private stopped = false;
  private buttons = new Set<HTMLButtonElement>();
  private statuses = new Map<string, { text: string; title: string }>();
  private setStatus(id: string, text: string, title: string): void {
    this.statuses.set(id, { text, title });
    for (const button of this.buttons) {
      if (button.dataset.recognitionID !== id) continue;
      button.textContent = text;
      button.title = title;
      button.setAttribute('aria-label', title);
    }
  }
  constructor(private onSaved: (parent: any) => Promise<string>,
    private capture = captureAnnotationImages) {}
  private handler = (event: any) => {
    const data = event.params?.annotation;
    if (this.stopped || !data?.id || event.reader?.type !== 'pdf'
      || !['highlight', 'underline', 'image'].includes(data.type)) return;
    // Like Translate for Zotero: use the sidebar annotation ID, not global selection.
    const attachmentID = Number(event.reader.itemID);
    const annotationKey = String(data.id);
    const button: HTMLButtonElement = event.doc.createElement('button');
    button.type = 'button';
    button.className = 'icon zos-recognize-annotation';
    button.textContent = '𝑥₂';
    button.title = '识别公式与上下标 → 写入评论并同步';
    button.setAttribute('aria-label', button.title);
    button.style.cssText = 'font-size:14px;min-width:24px;cursor:pointer;';
    button.disabled = this.active.has(`${attachmentID}-${annotationKey}`);
    button.dataset.recognitionID = `${attachmentID}-${annotationKey}`;
    button.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.run(attachmentID, annotationKey).catch(() => {});
    });
    for (const old of this.buttons) if (!old.isConnected) this.buttons.delete(old);
    this.buttons.add(button);
    const status = this.statuses.get(button.dataset.recognitionID!);
    if (status) this.setStatus(button.dataset.recognitionID!, status.text, status.title);
    event.append(button);
  };
  start(pluginID: string): void {
    this.stopped = false;
    (Zotero as any).Reader?.registerEventListener('renderSidebarAnnotationHeader', this.handler, pluginID);
  }
  async stop(): Promise<void> {
    this.stopped = true;
    (Zotero as any).Reader?.unregisterEventListener('renderSidebarAnnotationHeader', this.handler);
    for (const button of this.buttons) button.remove();
    this.buttons.clear();
    await Promise.allSettled(this.active.values());
    this.statuses.clear();
  }
  run(attachmentID: number, annotationKey: string): Promise<void> {
    const id = `${attachmentID}-${annotationKey}`;
    if (this.stopped) return Promise.resolve();
    if (this.active.has(id)) return this.active.get(id)!;
    for (const button of this.buttons) if (button.dataset.recognitionID === id) button.disabled = true;
    this.setStatus(id, '…', '正在准备识别当前标注');
    const work = this.recognize(attachmentID, annotationKey).catch(() => {
      this.setStatus(id, '!', '识别未完成，请重试；原评论保留');
    }).finally(() => {
      this.active.delete(id);
      for (const button of this.buttons) if (button.dataset.recognitionID === id) button.disabled = false;
    });
    this.active.set(id, work);
    return work;
  }
  private async recognize(attachmentID: number, annotationKey: string): Promise<void> {
    const id = `${attachmentID}-${annotationKey}`;
    let pw: InstanceType<typeof Zotero.ProgressWindow> | undefined;
    let stage = '配置检查';
    let saved = false;
    try {
      pw = new Zotero.ProgressWindow({ closeOnClick: false });
      const settings = getVisionSettings();
      if (!settings.enabled) throw new Error('请先在 Obsidian 同步设置中勾选“允许手动调用视觉模型”');
      validateVisionSettings(settings);
      const [attachment] = await Zotero.Items.getAsync([attachmentID]);
      const annotation: any = await Zotero.Items.getByLibraryAndKeyAsync(attachment.libraryID, annotationKey);
      if (!annotation || annotation.deleted || annotation.parentItemID !== attachmentID
        || !['highlight', 'underline', 'image'].includes(annotation.annotationType)
        || annotation.annotationIsExternal || !annotation.isEditable?.()) {
        throw new Error('请选择一条可编辑的 PDF 高亮、下划线或区域标注');
      }
      const position = annotation.annotationPosition;
      const originalText = annotation.annotationText;
      stage = 'PDF 截图';
      this.setStatus(id, '…', '正在读取当前高亮区域');
      pw.changeHeadline('正在读取当前高亮区域…');
      pw.show();
      const capture = await this.capture(attachment, position);
      if (this.stopped) return;
      pw.changeHeadline('正在识别公式与上下标…');
      stage = '模型识别';
      this.setStatus(id, '…', '正在识别公式与上下标，请稍候');
      const markdown = await recognizeImages(capture.images, String(originalText || ''), settings, capture.scriptHints);
      if (this.stopped) return;
      if (annotation.deleted || !annotation.isEditable?.()
        || annotation.annotationPosition !== position || annotation.annotationText !== originalText) {
        throw new Error('识别期间高亮已变更，请重新选择后识别');
      }
      stage = '评论备份';
      const dir = PathUtils.join(Zotero.DataDirectory.dir, 'zotero-obsidian-sync', 'annotation-comment-backups');
      await ensureDir(dir);
      const backup = PathUtils.join(dir, `${attachment.libraryID}-${annotationKey}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
      await IOUtils.writeUTF8(backup, JSON.stringify({ key: annotationKey, text: originalText,
        position, comment: String(annotation.annotationComment || '') }, null, 2), { noOverwrite: true });
      if (this.stopped || annotation.deleted) return;
      if (!annotation.isEditable?.() || annotation.annotationPosition !== position || annotation.annotationText !== originalText) {
        throw new Error('识别期间高亮已变更，请重新选择后识别');
      }
      stage = '评论写入';
      this.setStatus(id, '…', '正在保存识别结果到评论');
      const before = String(annotation.annotationComment || '');
      const next = appendRecognition(before, markdown);
      if (next !== before) {
        annotation.annotationComment = next;
        try { await annotation.saveTx(); }
        catch (error) { annotation.annotationComment = before; throw error; }
      }
      saved = true;
      const parent = (await Zotero.Items.getAsync([(attachment as any).parentItemID]))[0];
      stage = 'Obsidian 同步';
      this.setStatus(id, '…', '评论已保存，正在同步到 Obsidian');
      const message = await this.onSaved(parent);
      pw.changeHeadline('识别结果已写入当前高亮评论');
      pw.addDescription(message);
      this.setStatus(id, '✓', `识别结果已写入当前评论。${message} 点击可重新识别。`);
    } catch (error: any) {
      const detail = stage === '配置检查' || /^(请选择|截图|识别期间|PDF 文件|PDF 已加密|PDF 区域|PDF 处理|PDF 截图|PDF 识别组件)/.test(error?.message || '')
        ? String(error?.message || '配置不可用') : recognitionFailure(stage, error);
      const headline = saved ? '评论已保存，Obsidian 尚未同步' : '当前高亮识别失败，原评论未修改';
      this.setStatus(id, '!', `${headline}：${detail}。点击可重试。`);
      pw?.show();
      pw?.changeHeadline(headline);
      pw?.addDescription(detail);
    } finally {
      pw?.startCloseTimer(12000);
    }
  }
}
