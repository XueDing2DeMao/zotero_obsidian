import { recognizeImages, recognitionFailure } from './annotationVision';
import { chooseAnnotationImage } from './imageInput';
import { getVisionSettings, validateVisionSettings } from './settings';
import { ensureDir } from '../vault/fs';

export function appendRecognition(comment: string, markdown: string): string {
  const block = `【公式与上下标识别】\n${markdown.trim()}\n【识别结束】`;
  return comment.includes(block) ? comment : [comment, block].filter(Boolean).join('\n\n');
}

export class ReaderRecognitionAction {
  private active = new Map<string, Promise<void>>();
  private stopped = false;
  constructor(private onSaved: (parent: any) => Promise<string>) {}
  private handler = (event: any) => {
    const ids = event.params?.ids;
    if (!Array.isArray(ids) || ids.length !== 1 || event.reader?.type !== 'pdf') return;
    // Copy primitive IDs now; do not retain reader/window wrappers in native menu callbacks.
    const attachmentID = Number(event.reader.itemID);
    const annotationKey = String(ids[0]);
    event.append({
      label: '选择高亮截图识别 → 写入评论并同步',
      disabled: this.stopped || this.active.has(`${attachmentID}-${annotationKey}`),
      // Let the native menu finish closing before opening a picker/progress window.
      onCommand: () => { setTimeout(() => { void this.run(attachmentID, annotationKey).catch(() => {}); }, 0); },
    });
  };
  start(pluginID: string): void {
    this.stopped = false;
    (Zotero as any).Reader?.registerEventListener('createAnnotationContextMenu', this.handler, pluginID);
  }
  async stop(): Promise<void> {
    this.stopped = true;
    (Zotero as any).Reader?.unregisterEventListener('createAnnotationContextMenu', this.handler);
    await Promise.allSettled(this.active.values());
  }
  run(attachmentID: number, annotationKey: string): Promise<void> {
    const id = `${attachmentID}-${annotationKey}`;
    if (this.stopped) return Promise.resolve();
    if (this.active.has(id)) return this.active.get(id)!;
    const work = this.recognize(attachmentID, annotationKey).finally(() => this.active.delete(id));
    this.active.set(id, work);
    return work;
  }
  private async recognize(attachmentID: number, annotationKey: string): Promise<void> {
    const pw = new Zotero.ProgressWindow({ closeOnClick: false });
    let stage = '配置检查';
    let saved = false;
    try {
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
      stage = '截图选择';
      const image = await chooseAnnotationImage();
      if (!image || this.stopped) return;
      pw.changeHeadline('正在识别所选高亮截图…');
      pw.show();
      stage = '模型识别';
      const markdown = await recognizeImages([image], String(originalText || ''), settings);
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
      const message = await this.onSaved(parent);
      pw.changeHeadline('识别结果已写入当前高亮评论');
      pw.addDescription(message);
    } catch (error: any) {
      pw.show();
      pw.changeHeadline(saved ? '评论已保存，Obsidian 尚未同步' : '当前高亮识别失败，原评论未修改');
      const detail = stage === '配置检查' || /^(请选择|截图|识别期间)/.test(error?.message || '')
        ? String(error?.message || '配置不可用') : recognitionFailure(stage, error);
      pw.addDescription(detail);
    } finally {
      pw.startCloseTimer(12000);
    }
  }
}
