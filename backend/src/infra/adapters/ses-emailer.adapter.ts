/**
 * 真实事务邮件适配器（M5）—— Amazon SES v2，手写 SigV4，不引 AWS SDK。
 * 实现 notification.service 的 TransactionalEmailer 端口，NotificationService 零改动。
 *
 * 安全：AK/SK 仅从环境变量注入；不打印、不落盘、不进 URL。
 * 依赖 Node 22 全局 fetch 与内置 crypto；fetchImpl 可注入以便离线测试。
 * 仅发播放入口/通知，绝不携带视频字节。
 */
import { createHash, createHmac } from 'node:crypto';
import { TransactionalEmailer } from '../../modules/notification/notification.service';

export interface SesConfig {
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  fromAddress: string;
  /** 配置集（可选，用于退信/投诉追踪）。 */
  configurationSet?: string;
  endpoint?: string;
  fetchImpl?: typeof fetch;
}

const AWS_SERVICE = 'ses';
const SES_HOST_TEMPLATE = 'email.%REGION%.amazonaws.com';

export class SesTransactionalEmailer implements TransactionalEmailer {
  private readonly host: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: SesConfig) {
    if (!cfg.accessKeyId || !cfg.secretAccessKey || !cfg.fromAddress) {
      throw new Error('SES 缺少 region/凭证/发件地址配置');
    }
    this.host = cfg.endpoint ?? SES_HOST_TEMPLATE.replace('%REGION%', cfg.region);
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  async send(input: { toUserId: string; subject: string; body: string }): Promise<void> {
    // toUserId 在生产由上层解析为用户邮箱；这里契约层把它当收件地址占位，
    // 真正的 userId→email 解析在 NotificationService/IAM 侧完成后传入。
    const destination = input.toUserId.includes('@') ? input.toUserId : undefined;
    if (!destination) throw new Error('SES 发送缺少有效收件邮箱（userId 需先解析为 email）');

    const payload = JSON.stringify({
      FromEmailAddress: this.cfg.fromAddress,
      Destination: { ToAddresses: [destination] },
      ConfigurationSetName: this.cfg.configurationSet,
      Content: {
        Simple: {
          Subject: { Data: input.subject, Charset: 'UTF-8' },
          Body: { Html: { Data: input.body, Charset: 'UTF-8' } },
        },
      },
    });

    const headers = this.signedHeaders(payload);
    const res = await this.fetchImpl(`https://${this.host}/v2/email/outbound-emails`, {
      method: 'POST',
      headers,
      body: payload,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`SES 发送失败: HTTP ${res.status} ${text.slice(0, 200)}`);
    }
  }

  /** AWS Signature V4（对称签名 HMAC-SHA256）。 */
  private signedHeaders(payload: string): Record<string, string> {
    const now = new Date();
    const amzDate = this.amzDate(now);
    const dateStamp = amzDate.slice(0, 8);
    const canonicalUri = '/v2/email/outbound-emails';
    const headers = {
      host: this.host,
      'content-type': 'application/json',
      'x-amz-date': amzDate,
    };
    const signedHeaderNames = Object.keys(headers).sort().join(';');
    const canonicalHeaders =
      Object.keys(headers)
        .sort()
        .map((k) => `${k}:${(headers as Record<string, string>)[k].trim()}\n`)
        .join('');
    const payloadHash = createHash('sha256').update(payload).digest('hex');
    const canonicalRequest = [
      'POST',
      canonicalUri,
      '',
      canonicalHeaders,
      signedHeaderNames,
      payloadHash,
    ].join('\n');

    const scope = `${dateStamp}/${this.cfg.region}/${AWS_SERVICE}/aws4_request`;
    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      scope,
      createHash('sha256').update(canonicalRequest).digest('hex'),
    ].join('\n');

    const kDate = this.hmac(`AWS4${this.cfg.secretAccessKey}`, dateStamp);
    const kRegion = this.hmac(kDate, this.cfg.region);
    const kService = this.hmac(kRegion, AWS_SERVICE);
    const kSigning = this.hmac(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

    return {
      ...headers,
      Authorization:
        `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaderNames}, Signature=${signature}`,
    };
  }

  private hmac(key: string | Buffer, data: string): Buffer {
    return createHmac('sha256', key).update(data).digest();
  }

  private amzDate(d: Date): string {
    return d.toISOString().replace(/[:-]|\.\d{3}/g, '');
  }
}
