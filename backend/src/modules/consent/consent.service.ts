import { randomUUID } from 'node:crypto';
import { ConsentStatus, ConsentJurisdiction } from '../../domain/enums';
import { PortraitAssetAdapter } from '../../media/model-adapter.interface';

export interface PortraitConsent {
  consentId: string;
  userId: string;
  characterId: string;
  assetRef?: string; // 仅 asset:// ID；本系统绝不持有原图/生物特征
  status: ConsentStatus;
  jurisdiction: ConsentJurisdiction;
  scopes: string[]; // preview | compose | share
  grantedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
  upstreamDeleteAt?: string;
  createdAt: string;
}

export interface ConsentRepository {
  save(c: PortraitConsent): Promise<void>;
  findById(consentId: string): Promise<PortraitConsent | null>;
  findByCharacter(characterId: string): Promise<PortraitConsent | null>;
  findByAssetRef(assetRef: string): Promise<PortraitConsent | null>;
  findActiveByUser(userId: string): Promise<PortraitConsent[]>;
  listAll(): Promise<PortraitConsent[]>;
}

export class InMemoryConsentRepository implements ConsentRepository {
  private byId = new Map<string, PortraitConsent>();
  async save(c: PortraitConsent) {
    this.byId.set(c.consentId, c);
  }
  async findById(consentId: string) {
    return this.byId.get(consentId) ?? null;
  }
  async findByCharacter(characterId: string) {
    return [...this.byId.values()].find((c) => c.characterId === characterId) ?? null;
  }
  async findByAssetRef(assetRef: string) {
    return [...this.byId.values()].find((c) => c.assetRef === assetRef) ?? null;
  }
  async findActiveByUser(userId: string) {
    const now = Date.now();
    return [...this.byId.values()].filter(
      (c) =>
        c.userId === userId &&
        c.status === ConsentStatus.ACTIVE &&
        (!c.expiresAt || new Date(c.expiresAt).getTime() > now),
    );
  }
  async listAll() {
    return [...this.byId.values()];
  }
}

export class ConsentError extends Error {}

/**
 * Consent 服务：美国肖像权授权（right of publicity）。
 *  - 授权走上游 H5（实名/活体在上游完成），本地只拿 asset:// 引用与有效期；
 *  - 撤回即封停、停发签名地址（交付侧联动）、清缓存并发起上游删除；
 *  - 制作前强制 assertUsable，过期/撤回一律阻断进入 ASSET_CHECK。
 */
export class ConsentService {
  constructor(
    private readonly repo: ConsentRepository,
    private readonly portrait: PortraitAssetAdapter,
  ) {}

  async startConsent(input: {
    userId: string;
    characterId: string;
    jurisdiction: ConsentJurisdiction;
    scopes: string[];
    redirectUrl: string;
  }): Promise<{ consentId: string; authUrl: string }> {
    const consentId = randomUUID();
    const pending: PortraitConsent = {
      consentId,
      userId: input.userId,
      characterId: input.characterId,
      status: ConsentStatus.PENDING,
      jurisdiction: input.jurisdiction,
      scopes: input.scopes,
      createdAt: new Date().toISOString(),
    };
    await this.repo.save(pending);
    const { authUrl } = await this.portrait.buildConsentH5Url({
      userId: input.userId,
      redirectUrl: input.redirectUrl,
    });
    return { consentId, authUrl };
  }

  /** H5 回调：换取 asset:// 与有效期，激活授权。 */
  async completeConsent(consentId: string, callbackPayload: unknown): Promise<PortraitConsent> {
    const c = await this.require(consentId);
    if (c.status !== ConsentStatus.PENDING) throw new ConsentError('授权不在待确认状态，无法完成');
    const { assetRef, expiresAt } = await this.portrait.exchangeAsset(callbackPayload);
    const activated: PortraitConsent = {
      ...c,
      assetRef,
      status: ConsentStatus.ACTIVE,
      grantedAt: new Date().toISOString(),
      expiresAt: expiresAt.toISOString(),
    };
    await this.repo.save(activated);
    return activated;
  }

  /** 撤回：本地封停 + 上游删除；幂等（重复撤回不报错）。 */
  async revoke(consentId: string): Promise<PortraitConsent> {
    const c = await this.require(consentId);
    if (c.status === ConsentStatus.REVOKED) return c;
    let upstreamDeleteAt = c.upstreamDeleteAt;
    if (c.assetRef) {
      const r = await this.portrait.deleteAsset(c.assetRef);
      upstreamDeleteAt = r.deletedAt.toISOString();
    }
    const revoked: PortraitConsent = {
      ...c,
      status: ConsentStatus.REVOKED,
      revokedAt: new Date().toISOString(),
      upstreamDeleteAt,
    };
    await this.repo.save(revoked);
    return revoked;
  }

  /** 制作前强制门禁（按 asset:// 引用）：返回可用 asset://，否则抛错。 */
  async assertUsableForAsset(assetRef: string): Promise<{ assetRef: string; expiresAt: string }> {
    const c = await this.repo.findByAssetRef(assetRef);
    if (!c) throw new ConsentError(`素材 ${assetRef} 无肖像授权记录`);
    if (c.status !== ConsentStatus.ACTIVE) throw new ConsentError(`授权状态 ${c.status}，不可用于制作`);
    if (!c.assetRef) throw new ConsentError('授权缺少 asset:// 引用');
    const localExpiry = c.expiresAt ? new Date(c.expiresAt).getTime() : Number.POSITIVE_INFINITY;
    if (c.expiresAt && (!Number.isFinite(localExpiry) || localExpiry <= Date.now())) {
      await this.repo.save({ ...c, status: ConsentStatus.EXPIRED });
      throw new ConsentError('授权已过期');
    }
    const check = await this.portrait.assertUsable(c.assetRef);
    if (!check.usable) throw new ConsentError('上游素材校验失败（不可用）');
    if (check.expiresAt.getTime() <= Date.now()) {
      await this.repo.save({ ...c, status: ConsentStatus.EXPIRED });
      throw new ConsentError('授权已过期');
    }
    return { assetRef: c.assetRef, expiresAt: check.expiresAt.toISOString() };
  }

  /** 制作前强制门禁（按角色）：返回可用 asset://，否则抛错（编排器据此转 CONSENT_EXPIRED/MANUAL_REVIEW）。 */
  async assertUsableForCharacter(characterId: string): Promise<{ assetRef: string; expiresAt: string }> {
    const c = await this.repo.findByCharacter(characterId);
    if (!c) throw new ConsentError(`角色 ${characterId} 无肖像授权记录`);
    if (!c.assetRef) throw new ConsentError(`角色 ${characterId} 授权缺少 asset:// 引用`);
    return this.assertUsableForAsset(c.assetRef);
  }

  private async require(consentId: string): Promise<PortraitConsent> {
    const c = await this.repo.findById(consentId);
    if (!c) throw new ConsentError('授权记录不存在');
    return c;
  }
}
