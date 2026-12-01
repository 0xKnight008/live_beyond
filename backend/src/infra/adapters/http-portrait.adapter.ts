/**
 * 真实肖像私域 HTTP 适配器（M5）—— 方舟 Assets H5 授权骨架。
 * 实现既有 PortraitAssetAdapter 端口，ConsentService 零改动即可从 Fake 切换。
 *
 * 合规铁律：人脸原图/生物特征始终留在上游，本系统只存 asset:// 引用与有效期；
 * 撤回即调用上游删除并记录回执时间。凭证仅经 config 注入，fetchImpl 可注入离线测。
 */
import { PortraitAssetAdapter } from '../../media/model-adapter.interface';

export interface PortraitProviderConfig {
  baseUrl: string;
  apiKey: string;
  /** H5 授权页路径与回调地址模板。 */
  consentPath?: string;
  exchangePath?: string;
  fetchImpl?: typeof fetch;
}

export class HttpPortraitAssetAdapter implements PortraitAssetAdapter {
  private readonly fetchImpl: typeof fetch;
  private readonly consentPath: string;
  private readonly exchangePath: string;

  constructor(private readonly cfg: PortraitProviderConfig) {
    if (!cfg.baseUrl || !cfg.apiKey) throw new Error('肖像私域缺少 baseUrl/apiKey 配置');
    this.fetchImpl = cfg.fetchImpl ?? fetch;
    this.consentPath = cfg.consentPath ?? '/v1/assets/consent/h5';
    this.exchangePath = cfg.exchangePath ?? '/v1/assets/exchange';
  }

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.cfg.apiKey}`, 'Content-Type': 'application/json' };
  }

  async buildConsentH5Url(user: { userId: string; redirectUrl: string }): Promise<{ authUrl: string }> {
    const res = await this.fetchImpl(`${this.cfg.baseUrl}${this.consentPath}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ userId: user.userId, redirectUrl: user.redirectUrl }),
    });
    if (!res.ok) throw new Error(`肖像授权 H5 创建失败: HTTP ${res.status}`);
    const json = (await res.json()) as { authUrl?: string };
    if (!json.authUrl) throw new Error('肖像授权 H5 未返回 authUrl');
    return { authUrl: json.authUrl };
  }

  async exchangeAsset(callbackPayload: unknown): Promise<{ assetRef: string; expiresAt: Date }> {
    const res = await this.fetchImpl(`${this.cfg.baseUrl}${this.exchangePath}`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(callbackPayload ?? {}),
    });
    if (!res.ok) throw new Error(`asset 换取失败: HTTP ${res.status}`);
    const json = (await res.json()) as { assetId?: string; expiresAt?: string };
    if (!json.assetId) throw new Error('asset 换取未返回 assetId');
    return {
      assetRef: `asset://portrait/${json.assetId}`,
      expiresAt: json.expiresAt ? new Date(json.expiresAt) : new Date(Date.now() + 365 * 86400e3),
    };
  }

  async deleteAsset(assetRef: string): Promise<{ deletedAt: Date }> {
    const assetId = assetRef.replace(/^asset:\/\/portrait\//, '');
    const res = await this.fetchImpl(`${this.cfg.baseUrl}/v1/assets/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
      headers: this.headers(),
    });
    // 幂等：404 视为已删除
    if (!res.ok && res.status !== 404) throw new Error(`上游 asset 删除失败: HTTP ${res.status}`);
    return { deletedAt: new Date() };
  }

  async assertUsable(assetRef: string): Promise<{ usable: boolean; expiresAt: Date }> {
    const assetId = assetRef.replace(/^asset:\/\/portrait\//, '');
    const res = await this.fetchImpl(`${this.cfg.baseUrl}/v1/assets/${encodeURIComponent(assetId)}`, {
      headers: this.headers(),
    });
    if (!res.ok) return { usable: false, expiresAt: new Date(0) };
    const json = (await res.json()) as { active?: boolean; expiresAt?: string };
    const expiresAt = json.expiresAt ? new Date(json.expiresAt) : new Date(0);
    return { usable: json.active !== false && expiresAt.getTime() > Date.now(), expiresAt };
  }
}
