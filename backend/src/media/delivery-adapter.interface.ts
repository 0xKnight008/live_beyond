/**
 * 视频交付适配器 —— 大视频不落 OCI。
 *
 * V2 主实现：Cloudflare Stream（存储 $5/1000 分钟·月，分发≈$1/1000 分钟，
 * 入站/编码免费、无额外 egress；单集 120s×3 次观看成本 < $0.05）。
 * YouTube 仅实现营销用途，禁止用于付费私有交付（private 限 50 人、
 * unlisted 无访问控制、政策禁止对嵌入播放收费）。
 */
import { DeliveryProvider, Locale } from '../domain/enums';

export interface IngestVideoInput {
  jobId: string;
  /** Worker 合成后的 MP4；可为 URL 或上游可读流，OCI 本身不落字节 */
  sourceUrl: string;
  /** 90 天观看窗口到期时间（ISO），到期自动/定时删除 */
  scheduledDeletionAt: Date;
  defaultLocale: Locale;
  aiGenerated: true; // 强制 AI 内容标记
}

export interface IngestedVideo {
  provider: DeliveryProvider;
  playbackId: string; // Cloudflare Stream uid
  storageUri: string; // cfstream://uid
  durationSec: number;
}

export interface SignedPlayback {
  /** 短时签名播放地址，仅在订阅权益有效时签发 */
  signedUrl: string;
  expiresAt: Date;
}

export interface VideoDeliveryAdapter {
  readonly provider: DeliveryProvider;

  /** 入片（ingress/编码免费）；不落 OCI 本地盘 */
  ingest(input: IngestVideoInput): Promise<IngestedVideo>;

  /** 权益校验通过后签发短期播放地址 */
  signPlayback(playbackId: string, ttlSec: number): Promise<SignedPlayback>;

  /** 90 天到期 / 授权撤回时删除，停发签名地址 */
  delete(playbackId: string): Promise<{ deletedAt: Date }>;

  /** 到期前提醒时间点由 Notification 模块负责，这里只做生命周期删除 */
}

/**
 * 营销发布适配器（仅公共预告/Unlisted 衍生片，非私密剧集）。
 * 与付费交付严格分离。
 */
export interface MarketingPublishAdapter {
  publishUnlisted(input: {
    sourceUrl: string;
    title: string;
    aiDisclosed: boolean; // YouTube AI 内容披露，强制 true
  }): Promise<{ videoId: string; privacy: 'unlisted' }>;
  takedown(videoId: string): Promise<void>;
}
