import { PortraitAssetAdapter } from './model-adapter.interface';

/** 内存肖像私域适配器（M2 测试用）。真实实现接方舟 Assets H5，本地仍只持有 asset:// 引用。 */
export class FakePortraitAssetAdapter implements PortraitAssetAdapter {
  private assets = new Map<string, Date>(); // assetRef -> expiresAt
  private deleted = new Set<string>();

  async buildConsentH5Url(user: { userId: string; redirectUrl: string }): Promise<{ authUrl: string }> {
    return { authUrl: `https://upstream.example/h5/consent?u=${user.userId}&redirect=${encodeURIComponent(user.redirectUrl)}` };
  }

  async exchangeAsset(callbackPayload: unknown): Promise<{ assetRef: string; expiresAt: Date }> {
    const id = (callbackPayload as { assetId?: string })?.assetId ?? Math.random().toString(36).slice(2);
    const assetRef = `asset://portrait/${id}`;
    const expiresAt = new Date(Date.now() + 365 * 24 * 3600 * 1000); // 默认 1 年
    this.assets.set(assetRef, expiresAt);
    this.deleted.delete(assetRef);
    return { assetRef, expiresAt };
  }

  async deleteAsset(assetRef: string): Promise<{ deletedAt: Date }> {
    this.deleted.add(assetRef);
    this.assets.delete(assetRef);
    return { deletedAt: new Date() };
  }

  async assertUsable(assetRef: string): Promise<{ usable: boolean; expiresAt: Date }> {
    const expiresAt = this.assets.get(assetRef);
    if (!expiresAt) return { usable: false, expiresAt: new Date(0) };
    return { usable: expiresAt.getTime() > Date.now(), expiresAt };
  }
}
