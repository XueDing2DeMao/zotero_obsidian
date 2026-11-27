const PREFIX = 'extensions.obsidianSync.vision.';
export interface VisionSettings { enabled: boolean; endpoint: string; model: string; apiKey: string }
export function getVisionSettings(): VisionSettings {
  return {
    enabled: Zotero.Prefs.get(PREFIX + 'enabled', true) === true,
    endpoint: String(Zotero.Prefs.get(PREFIX + 'endpoint', true) || 'https://api.openai.com/v1/responses'),
    model: String(Zotero.Prefs.get(PREFIX + 'model', true) || 'gpt-5.5'),
    apiKey: String(Zotero.Prefs.get(PREFIX + 'apiKey', true) || ''),
  };
}
export function validateVisionSettings(settings: VisionSettings): void {
  const url = new URL(settings.endpoint);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('模型接口需为不含密钥、查询参数的 HTTPS Responses API 地址');
  }
  if (!settings.model.trim()) throw new Error('请填写支持图像输入的模型名称');
  if (settings.enabled && !settings.apiKey.trim()) throw new Error('启用公式识别前请填写 API Key');
}
export function saveVisionSettings(settings: VisionSettings): void {
  validateVisionSettings(settings);
  for (const [key, value] of Object.entries(settings)) Zotero.Prefs.set(PREFIX + key, value, true);
}
