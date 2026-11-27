import { recognizeImages } from './annotationVision';
import { validateVisionSettings, VisionSettings } from './settings';

/** Exercise the same image request as synchronization without reading any literature. */
export async function testVisionConnection(settings: VisionSettings): Promise<void> {
  // Testing requires a key even when automatic recognition is disabled.
  validateVisionSettings({ ...settings, enabled: true });
  const canvas = Zotero.getMainWindow().document.createElementNS('http://www.w3.org/1999/xhtml', 'canvas');
  canvas.width = 320;
  canvas.height = 100;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法生成测试图片');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    context.font = '32px sans-serif';
    context.fillText('x² + H₂O', 24, 64);
    await recognizeImages([canvas.toDataURL('image/png')], '', settings);
  } finally { canvas.width = canvas.height = 0; }
}

export function connectionErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const status = /HTTP (\d{3})/.exec(message)?.[1];
  const hints: Record<string, string> = {
    '400': '请求不被接受，请检查接口是否支持 Responses API、模型是否支持图像输入',
    '401': 'API Key 无效或已过期',
    '403': '无访问权限，请检查账户、模型权限或服务限制',
    '404': '接口地址或模型不存在，请检查完整 API 地址和模型名',
    '429': '请求受限，请检查账户额度、余额或请求频率',
  };
  if (status) return `HTTP ${status}：${hints[status] || (Number(status) >= 500 ? '模型服务暂时不可用，请稍后重试' : '请求失败，请检查服务配置')}`;
  if (/API Key|HTTPS|模型名称/.test(message)) return message;
  if (message === 'Invalid URL' || /Invalid URL/.test(message)) return 'API 地址格式无效，请填写完整 HTTPS 地址';
  if (/^模型/.test(message) || message === '无法生成测试图片') return message;
  return '连接测试失败，请检查网络、接口配置或稍后重试';
}
