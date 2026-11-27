/** Zotero reader palette. Empty names deliberately fall back to 未分类. */
export const ANNOTATION_COLORS = [
  ['#ffd400', '黄色'], ['#ff6666', '红色'], ['#5fb236', '绿色'],
  ['#2ea8e5', '蓝色'], ['#a28ae5', '紫色'], ['#e56eee', '洋红'],
  ['#f19837', '橙色'], ['#aaaaaa', '灰色'],
] as const;
const PREF = 'extensions.obsidianSync.annotationCategories';
export const DEFAULT_CATEGORIES: Record<string, string> = {
  '#ffd400': '创新点',
  '#ff6666': '实验方法',
  '#5fb236': '结论',
  '#2ea8e5': '研究背景',
  '#a28ae5': '重要概念',
  '#e56eee': '未来展望',
  '#f19837': '存疑',
  '#aaaaaa': '次要信息',
};

export function getAnnotationCategories(): Record<string, string> {
  const raw = Zotero.Prefs.get(PREF, true);
  if (raw === undefined || raw === null || raw === '') return { ...DEFAULT_CATEGORIES };
  try {
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ...DEFAULT_CATEGORIES };
    return Object.fromEntries(Object.entries(parsed)
      .filter(([color, name]) => /^#[0-9a-f]{6}$/i.test(color) && typeof name === 'string')
      .map(([color, name]) => [color.toLowerCase(), String(name).replace(/[\r\n]+/g, ' ').trim()]));
  } catch { return { ...DEFAULT_CATEGORIES }; }
}

export function saveAnnotationCategories(categories: Record<string, string>): void {
  Zotero.Prefs.set(PREF, JSON.stringify(categories), true);
}
