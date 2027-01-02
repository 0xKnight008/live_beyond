/**
 * Resend 事务邮件适配器：直接调用 HTTPS API，适用于 Node 与 Cloudflare Workers。
 * API Key 只进入 Authorization header；不打印、不落盘，也不进入 URL 或邮件正文。
 * fetchImpl 可注入以便离线测试；只发送登录/播放入口，绝不携带视频字节。
 */
import type { TransactionalEmailer } from '../../modules/notification/notification.service';

export interface ResendConfig {
  apiKey: string;
  fromAddress: string;
  /** 仅用于测试或显式代理；生产默认 https://api.resend.com/emails。 */
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

export class ResendTransactionalEmailer implements TransactionalEmailer {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: ResendConfig) {
    if (!cfg.apiKey || !cfg.fromAddress) {
      throw new Error('Resend 缺少 API Key/发件地址配置');
    }
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  async send(input: { toUserId: string; subject: string; body: string }): Promise<void> {
    // 与 SES 适配器一致：生产上层必须先把 userId 解析为已验证邮箱。
    const destination = input.toUserId.includes('@') ? input.toUserId : undefined;
    if (!destination) throw new Error('Resend 发送缺少有效收件邮箱（userId 需先解析为 email）');

    const res = await this.fetchImpl(this.cfg.endpoint ?? RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.cfg.fromAddress,
        to: [destination],
        subject: input.subject,
        html: input.body,
      }),
    });

    if (!res.ok) {
      // 不把上游响应正文写入 EmailMessage.lastError，避免意外记录邮箱、链接或其他敏感内容。
      throw new Error(`Resend 发送失败: HTTP ${res.status}`);
    }
  }
}
