import { DeliveryProvider, Locale } from '../domain/enums';
import {
  IngestVideoInput,
  IngestedVideo,
  SignedPlayback,
  VideoDeliveryAdapter,
} from './delivery-adapter.interface';

/**
 * Fake Cloudflare Stream 适配器（M3 可测）。
 * 生产替换为 CloudflareApiDeliveryAdapter：
 *  - ingest：POST /accounts/{acct}/stream/copy（URL 直拉，ingress/编码免费，OCI 不落字节）
 *  - 签名：JWT 签名播放地址（仅订阅权益有效时签发，短 TTL）
 *  - 删除：DELETE /stream/{uid}，到期/撤回联动
 * 本地内存表保留 uid→{删除时间、签名吊销}，用于验证生命周期与撤回语义。
 */
export class FakeCloudflareStreamAdapter implements VideoDeliveryAdapter {
  readonly provider = DeliveryProvider.CLOUDFLARE_STREAM;
  private videos = new Map<string, { deleted: boolean; signedRevoked: boolean; deletionAt?: string }>();

  async ingest(input: IngestVideoInput): Promise<IngestedVideo> {
    if (input.aiGenerated !== true) {
      throw new Error('AI 内容标记必须为 true（合规强制）');
    }
    const playbackId = `cf_${Math.random().toString(36).slice(2, 12)}`;
    this.videos.set(playbackId, { deleted: false, signedRevoked: false });
    return {
      provider: this.provider,
      playbackId,
      storageUri: `cfstream://${playbackId}`,
      durationSec: 0, // 由生产 webhook 回填
    };
  }

  async signPlayback(playbackId: string, ttlSec: number): Promise<SignedPlayback> {
    const v = this.videos.get(playbackId);
    if (!v) throw new Error('视频不存在');
    if (v.deleted) throw new Error('视频已删除，无法签发播放地址');
    if (v.signedRevoked) throw new Error('签名已吊销（授权撤回）');
    const exp = new Date(Date.now() + ttlSec * 1000);
    return {
      signedUrl: `https://stream.example.com/signed/${playbackId}?exp=${exp.getTime()}`,
      expiresAt: exp,
    };
  }

  async delete(playbackId: string): Promise<{ deletedAt: Date }> {
    const v = this.videos.get(playbackId);
    const deletedAt = new Date();
    if (v) {
      v.deleted = true;
      v.signedRevoked = true;
      v.deletionAt = deletedAt.toISOString();
    }
    return { deletedAt };
  }

  /** 撤回授权：先吊销签名（立即停发），再删除。 */
  async revoke(playbackId: string): Promise<{ revokedAt: Date; deletedAt: Date }> {
    const v = this.videos.get(playbackId);
    const revokedAt = new Date();
    if (v) v.signedRevoked = true;
    const { deletedAt } = await this.delete(playbackId);
    return { revokedAt, deletedAt };
  }

  /** 测试辅助：读取内部状态。 */
  inspect(playbackId: string) {
    return this.videos.get(playbackId);
  }

  // Locale 仅用于生产侧字幕/音轨选择，Fake 不使用，保留接口一致性
  static checkLocale(_l: Locale) {
    void _l;
  }
}
