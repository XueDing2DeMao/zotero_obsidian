export const VISION_PROVIDERS = [
  { id: 'zhipu', label: '智谱', endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4.6v' },
  { id: 'openai', label: 'OpenAI', endpoint: 'https://api.openai.com/v1/responses', model: 'gpt-4.1' },
  { id: 'dashscope', label: '阿里云百炼', endpoint: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', model: 'qwen3-vl-plus' },
  { id: 'siliconflow', label: '硅基流动', endpoint: 'https://api.siliconflow.cn/v1/chat/completions', model: '' },
  { id: 'openrouter', label: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1/chat/completions', model: '' },
  { id: 'custom', label: '自定义（OpenAI 兼容）', endpoint: '', model: '' },
] as const;
export function providerPreset(id: string) {
  return VISION_PROVIDERS.find(p => p.id === id) ?? VISION_PROVIDERS[VISION_PROVIDERS.length - 1];
}
export function inferProvider(endpoint: string): string {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    if (host === 'open.bigmodel.cn') return 'zhipu';
    if (host === 'api.openai.com') return 'openai';
    if (['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com'].includes(host) || host.endsWith('.maas.aliyuncs.com')) return 'dashscope';
    if (host === 'api.siliconflow.cn') return 'siliconflow';
    if (host === 'openrouter.ai') return 'openrouter';
  } catch { /* An incomplete custom address stays editable. */ }
  return 'custom';
}
