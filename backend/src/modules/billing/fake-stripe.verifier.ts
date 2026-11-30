import { NormalizedStripeEvent, StripeSignatureVerifier } from './stripe.types';

/**
 * Fake Stripe 验签器（M3 可测）。
 * 生产替换为 StripeWebhookVerifier：stripe.webhooks.constructEvent(rawBody, sig, secret)，
 * 再把 Stripe event 归一化为 NormalizedStripeEvent；签名不符直接抛错（400）。
 */
export class FakeStripeVerifier implements StripeSignatureVerifier {
  constructor(private readonly expectedSecret: string) {}

  verify(rawBody: string, signature: string, signingSecret: string): NormalizedStripeEvent {
    if (signingSecret !== this.expectedSecret) {
      throw new Error('Stripe webhook 签名密钥不匹配');
    }
    // 约定测试签名：'t=' + 事件 eventId；真实实现做时间戳+签名串校验防重放
    const parsed = JSON.parse(rawBody) as NormalizedStripeEvent;
    if (!parsed.eventId) throw new Error('缺少 eventId');
    if (signature !== `t=${parsed.eventId}`) {
      throw new Error('Stripe webhook 签名验证失败');
    }
    return parsed;
  }
}
