const PREFIX = 'extensions.obsidianSync.vision.';
export interface VisionSettings { enabled: boolean; endpoint: string; model: string; apiKey: string }
export function resolveVisionEndpoint(endpoint: string): { url: string; protocol: 'responses' | 'chat' } {
  const url = new URL(endpoint.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('模型接口需为不含密钥、查询参数的 HTTPS 地址');
  }
  url.pathname = url.pathname.replace(/\/+$/, '');
  if (url.hostname === 'open.bigmodel.cn' && /^\/api\/v1(?:\/|$)/.test(url.pathname)) {
    throw new Error('模型接口地址错误：智谱请填写 https://open.bigmodel.cn/api/paas/v4/chat/completions');
  }
  if (url.pathname.endsWith('/responses')) return { url: url.href, protocol: 'responses' };
  if (url.pathname.endsWith('/chat/completions')) return { url: url.href, protocol: 'chat' };
  if (/\/(?:v1|paas\/v4)$/.test(url.pathname)) {
    const protocol = url.hostname === 'api.openai.com' ? 'responses' : 'chat';
    url.pathname += protocol === 'responses' ? '/responses' : '/chat/completions';
    return { url: url.href, protocol };
  }
  throw new Error('模型接口地址不完整：请填写以 /responses 或 /chat/completions 结尾的完整地址');
}
export function getVisionSettings(): VisionSettings {
  return {
    enabled: Zotero.Prefs.get(PREFIX + 'enabled', true) === true,
    endpoint: String(Zotero.Prefs.get(PREFIX + 'endpoint', true) || 'https://api.openai.com/v1/responses'),
    model: String(Zotero.Prefs.get(PREFIX + 'model', true) || 'gpt-5.5'),
    apiKey: String(Zotero.Prefs.get(PREFIX + 'apiKey', true) || ''),
  };
}
export function validateVisionSettings(settings: VisionSettings): void {
  resolveVisionEndpoint(settings.endpoint);
  if (!settings.model.trim()) throw new Error('请填写支持图像输入的模型名称');
  if (settings.enabled && !settings.apiKey.trim()) throw new Error('启用公式识别前请填写 API Key');
}
export function saveVisionSettings(settings: VisionSettings): void {
  validateVisionSettings(settings);
  for (const [key, value] of Object.entries(settings)) Zotero.Prefs.set(PREFIX + key, value, true);
}
