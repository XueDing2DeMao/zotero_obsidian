/** Safe input path: no reader internals, canvases, PDF.js, or background browsers. */
export async function chooseAnnotationImage(): Promise<string | null> {
  const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
  const picker = new FilePicker();
  const win = Zotero.getMainWindow();
  picker.init(win, '选择当前高亮区域的截图（PNG / JPEG）', picker.modeOpen);
  picker.appendFilters(picker.filterImages);
  if (await picker.show() !== picker.returnOK) return null;
  const limit = 10 * 1024 * 1024;
  const info = await IOUtils.stat(picker.file);
  if (!info.size || info.size > limit) throw new Error('截图需为非空 PNG/JPEG 文件，且不超过 10 MB');
  const bytes = await IOUtils.read(picker.file, { maxBytes: limit + 1 });
  if (bytes.length > limit) throw new Error('截图超过 10 MB');
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!png && !jpeg) throw new Error('请选择 PNG 或 JPEG 截图，不支持 PDF 或其他格式');
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return `data:image/${png ? 'png' : 'jpeg'};base64,${win.btoa(binary)}`;
}
