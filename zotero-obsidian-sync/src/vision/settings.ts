import { inferProvider, providerPreset } from './providers';
const PREFIX = 'extensions.obsidianSync.vision.';
export interface VisionSettings { enabled: boolean; endpoint: string; model: string; apiKey: string; provider?: string }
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
  const endpoint = String(Zotero.Prefs.get(PREFIX + 'endpoint', true) || 'https://api.openai.com/v1/responses');
  const savedProvider = Zotero.Prefs.get(PREFIX + 'provider', true);
  return {
    provider: savedProvider ? providerPreset(String(savedProvider)).id : inferProvider(endpoint),
    enabled: Zotero.Prefs.get(PREFIX + 'enabled', true) === true,
    endpoint,
    model: String(Zotero.Prefs.get(PREFIX + 'model', true) || 'gpt-4.1'),
    apiKey: String(Zotero.Prefs.get(PREFIX + 'apiKey', true) || ''),
  };
}
export function getVisionProviderProfile(id: string): Pick<VisionSettings, 'endpoint' | 'model' | 'apiKey'> {
  const preset = providerPreset(id);
  const read = (key: 'endpoint' | 'model' | 'apiKey', fallback: string) => {
    const value = Zotero.Prefs.get(`${PREFIX}profiles.${preset.id}.${key}`, true);
    return typeof value === 'string' ? value : fallback;
  };
  return { endpoint: read('endpoint', preset.endpoint), model: read('model', preset.model), apiKey: read('apiKey', '') };
}
export function validateVisionSettings(settings: VisionSettings): void {
  resolveVisionEndpoint(settings.endpoint);
  if (!settings.model.trim()) throw new Error('请填写支持图像输入的模型名称');
  if (settings.enabled && !settings.apiKey.trim()) throw new Error('启用公式识别前请填写 API Key');
}
export function saveVisionSettings(settings: VisionSettings): void {
  validateVisionSettings(settings);
  // Preserve an existing single-provider configuration before the first switch/save.
  const previous = getVisionSettings();
  if (Zotero.Prefs.get(`${PREFIX}profiles.${previous.provider}.endpoint`, true) === undefined) {
    for (const key of ['endpoint', 'model', 'apiKey'] as const) {
      Zotero.Prefs.set(`${PREFIX}profiles.${previous.provider}.${key}`, previous[key], true);
    }
  }
  const provider = providerPreset(settings.provider ?? inferProvider(settings.endpoint)).id;
  for (const key of ['endpoint', 'model', 'apiKey'] as const) {
    Zotero.Prefs.set(`${PREFIX}profiles.${provider}.${key}`, settings[key], true);
  }
  for (const [key, value] of Object.entries({ ...settings, provider })) Zotero.Prefs.set(PREFIX + key, value, true);
}
