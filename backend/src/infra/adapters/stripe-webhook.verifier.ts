/**
 * 真实 Stripe Webhook 验签器（M5）。
 *
 * 实现既有 StripeSignatureVerifier 端口，领域层仍只见 NormalizedStripeEvent。
 * 用 Node 内置 crypto 复现 Stripe 签名方案（stripe-signature: t=...,v1=...），
 * 不引入 stripe SDK；生产若改用 SDK，替换本类即可，BillingService 零改动。
 *
 * 安全要点：
 *  - 对原始字节/原始 body 字符串签名，必须在任何 body parser 之前拿到 rawBody；
 *  - 校验时间戳容差，防重放；
 *  - timingSafeEqual 做恒定时间比较，避免时序侧信道；
 *  - 签名不符直接抛错 → 控制器返回 400，事件不落库。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  NormalizedStripeEvent,
  StripeSignatureVerifier,
  StripeEventType,
  StripeSubStatus,
} from '../../modules/billing/stripe.types';

export interface StripeVerifierOptions {
  /** 默认容差 5 分钟，对齐 Stripe 官方 SDK 默认值。 */
  toleranceSec?: number;
  now?: () => Date;
}

interface RawStripeEvent {
  id: string;
  type: string;
  created: number;
  data?: { object?: Record<string, unknown> };
}

export class StripeWebhookVerifier implements StripeSignatureVerifier {
  private readonly toleranceSec: number;
  private readonly now: () => Date;

  constructor(opts: StripeVerifierOptions = {}) {
    this.toleranceSec = opts.toleranceSec ?? 300;
    this.now = opts.now ?? (() => new Date());
  }

  verify(rawBody: string, signature: string, signingSecret: string): NormalizedStripeEvent {
    const parsedHeader = this.parseHeader(signature);
    const t = parsedHeader.get('t');
    const v1 = parsedHeader.get('v1');
    if (!t || !v1) throw new Error('Stripe 签名头缺少 t 或 v1');

    const timestamp = Number(t);
    if (!Number.isFinite(timestamp)) throw new Error('Stripe 签名时间戳非法');
    const ageSec = this.now().getTime() / 1000 - timestamp;
    if (Math.abs(ageSec) > this.toleranceSec) {
      throw new Error('Stripe webhook 超出时间容差（疑似重放）');
    }

    const expected = createHmac('sha256', signingSecret)
      .update(`${t}.${rawBody}`)
      .digest('hex');
    if (!this.safeEqual(expected, v1)) {
      throw new Error('Stripe webhook 签名验证失败');
    }

    const raw = JSON.parse(rawBody) as RawStripeEvent;
    return this.normalize(raw);
  }

  private parseHeader(header: string): Map<string, string> {
    const map = new Map<string, string>();
    for (const part of header.split(',')) {
      const idx = part.indexOf('=');
      if (idx > 0) map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
    }
    return map;
  }

  private safeEqual(a: string, b: string): boolean {
    const ab = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ab.length !== bb.length) return false;
    return timingSafeEqual(ab, bb);
  }

  /** 把 Stripe 原始事件归一化为领域端口类型；customer.metadata.user_id 映射本系统用户。 */
  private normalize(raw: RawStripeEvent): NormalizedStripeEvent {
    const obj = raw.data?.object ?? {};
    const customerId = String(obj.customer ?? '');
    const metadata = (obj.metadata ?? {}) as Record<string, string>;
    const sub = (obj.subscription ?? obj.id ?? '') as string;
    const status = obj.status as StripeSubStatus | undefined;
    const amountUsd = typeof obj.amount_paid === 'number' ? obj.amount_paid / 100 : undefined;

    return {
      eventId: raw.id,
      type: raw.type as StripeEventType,
      customerId,
      userId: metadata.user_id ?? '',
      subscriptionId: typeof sub === 'string' ? sub : undefined,
      invoiceId: obj.id && raw.type.startsWith('invoice') ? String(obj.id) : undefined,
      amountUsd,
      currency: (obj.currency as string)?.toUpperCase(),
      planCode: metadata.plan_code ?? undefined,
      status,
      occurredAt: new Date(raw.created * 1000).toISOString(),
    };
  }
}
