/**
 * 真实 Cloudflare Stream 交付适配器（M5）。
 * 实现既有 VideoDeliveryAdapter 端口，DeliveryService 零改动即可从 Fake 切到真实 API。
 *
 * 铁律：OCI 不落视频字节，ingest 用 URL 直拉（copy），本地只存 playbackId/cfstream 引用。
 * 凭证仅从 config/环境变量注入，不打印、不入 URL 日志。
 * 依赖 Node 22 全局 fetch；签名播放用 JWT(HMAC-SHA256)，与 Cloudflare 签名 URL 规则一致。
 */
import { createHmac } from 'node:crypto';
import { DeliveryProvider, Locale } from '../../domain/enums';
import {
  IngestVideoInput,
  IngestedVideo,
  SignedPlayback,
  VideoDeliveryAdapter,
} from '../../media/delivery-adapter.interface';

export interface CloudflareStreamConfig {
  accountId: string;
  apiToken: string;
  /** 签名播放的 HMAC 密钥（Stream dashboard 配置的 signing key），仅环境变量注入。 */
  signingKey: string;
  /** 签名 key id（形如 65b5a5...）。 */
  signingKeyId: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class CloudflareApiDeliveryAdapter implements VideoDeliveryAdapter {
  readonly provider = DeliveryProvider.CLOUDFLARE_STREAM;
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly cfg: CloudflareStreamConfig) {
    if (!cfg.accountId || !cfg.apiToken) {
      throw new Error('Cloudflare Stream 缺少 accountId/apiToken 配置');
    }
    this.base = cfg.baseUrl ?? 'https://api.cloudflare.com/client/v4';
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  private endpoint(path: string): string {
    return `${this.base}/accounts/${this.cfg.accountId}${path}`;
  }

  private authHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.cfg.apiToken}`,
      'Content-Type': 'application/json',
    };
  }

  /** URL 直拉入片（ingress/编码免费），强制 AI 标记通过 meta 与 allowedOrigins 留痕。 */
  async ingest(input: IngestVideoInput): Promise<IngestedVideo> {
    if (input.aiGenerated !== true) {
      throw new Error('AI 内容标记必须为 true（合规强制）');
    }
    const res = await this.fetchImpl(this.endpoint('/stream/copy'), {
      method: 'POST',
      headers: this.authHeaders(),
      body: JSON.stringify({
        url: input.sourceUrl,
        meta: {
          job_id: input.jobId,
          ai_generated: 'true',
          content_label: 'ai-generated',
          default_locale: input.defaultLocale,
          scheduled_deletion_at: input.scheduledDeletionAt.toISOString(),
        },
        // 到期删除由本系统 sweep 主动 DELETE，同时让 Stream 侧也设删除计划作双保险
        scheduledDeletion: input.scheduledDeletionAt.toISOString(),
      }),
    });
    if (!res.ok) {
      throw new Error(`Cloudflare ingest 失败: HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      success: boolean;
      result?: { uid: string; duration?: number };
      errors?: unknown[];
    };
    if (!json.success || !json.result?.uid) {
      throw new Error(`Cloudflare ingest 返回异常: ${JSON.stringify(json.errors ?? [])}`);
    }
    const uid = json.result.uid;
    return {
      provider: this.provider,
      playbackId: uid,
      storageUri: `cfstream://${uid}`,
      durationSec: json.result.duration ?? 0,
    };
  }

  /** 签发短时签名播放地址：JWT(HS256)，claim 含 sub=playbackId、kid、exp。 */
  async signPlayback(playbackId: string, ttlSec: number): Promise<SignedPlayback> {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = { alg: 'HS256', typ: 'JWT' };
    const payload = {
      sub: playbackId,
      kid: this.cfg.signingKeyId,
      exp: nowSec + ttlSec,
      downloadable: false,
    };
    const b64 = (obj: unknown) =>
      Buffer.from(JSON.stringify(obj)).toString('base64url');
    const head = b64(header);
    const body = b64(payload);
    const data = `${head}.${body}`;
    const sig = createHmac('sha256', this.cfg.signingKey).update(data).digest('base64url');
    const token = `${data}.${sig}`;
    const expiresAt = new Date((nowSec + ttlSec) * 1000);
    return {
      signedUrl: `https://iframe.videodelivery.net/${playbackId}?token=${token}`,
      expiresAt,
    };
  }

  /** 到期/撤回联动删除：删除后 Cloudflare 立即停发所有签名地址。 */
  async delete(playbackId: string): Promise<{ deletedAt: Date }> {
    const res = await this.fetchImpl(this.endpoint(`/stream/${playbackId}`), {
      method: 'DELETE',
      headers: this.authHeaders(),
    });
    // 已删除幂等：404 视为成功（重复清理不报错）
    if (!res.ok && res.status !== 404) {
      throw new Error(`Cloudflare 删除失败: HTTP ${res.status}`);
    }
    return { deletedAt: new Date() };
  }

  // locale 仅用于字幕/音轨选择，签名不需要；保留参数避免接口漂移
  static withLocale(_l: Locale): void {
    void _l;
  }
}
