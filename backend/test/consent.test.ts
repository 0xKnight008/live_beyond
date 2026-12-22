import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConsentService, InMemoryConsentRepository, ConsentError } from '../src/modules/consent/consent.service';
import { FakePortraitAssetAdapter } from '../src/media/fake-portrait.adapter';
import { ConsentStatus, ConsentJurisdiction } from '../src/domain/enums';

function svc() {
  const repo = new InMemoryConsentRepository();
  const portrait = new FakePortraitAssetAdapter();
  return { c: new ConsentService(repo, portrait), repo, portrait };
}

test('Consent: H5 起授权→回调换 asset://→激活，本地不持有原图', async () => {
  const { c, repo } = svc();
  const start = await c.startConsent({
    userId: 'u', characterId: 'char-1', jurisdiction: ConsentJurisdiction.US,
    scopes: ['compose'], redirectUrl: 'https://app/cb',
  });
  assert.ok(start.authUrl.includes('consent'));
  let rec = await repo.findById(start.consentId);
  assert.equal(rec!.status, ConsentStatus.PENDING);

  const done = await c.completeConsent(start.consentId, { assetId: 'abc' });
  assert.equal(done.status, ConsentStatus.ACTIVE);
  assert.match(done.assetRef!, /^asset:\/\//);
  assert.ok(done.expiresAt);

  const usable = await c.assertUsableForAsset(done.assetRef!);
  assert.equal(usable.assetRef, done.assetRef);
});

test('Consent: 撤回即封停并发起上游删除，asset:// 门禁拒绝', async () => {
  const { c, portrait } = svc();
  const start = await c.startConsent({
    userId: 'u', characterId: 'char', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  const done = await c.completeConsent(start.consentId, { assetId: 'z' });
  const revoked = await c.revoke(start.consentId);
  assert.equal(revoked.status, ConsentStatus.REVOKED);
  assert.ok(revoked.upstreamDeleteAt);
  await assert.rejects(() => c.assertUsableForAsset(done.assetRef!), ConsentError);
  void portrait;
});

test('Consent: 撤回幂等（重复撤回不报错）', async () => {
  const { c } = svc();
  const start = await c.startConsent({
    userId: 'u', characterId: 'ch', jurisdiction: ConsentJurisdiction.US, scopes: [], redirectUrl: 'x',
  });
  await c.completeConsent(start.consentId, {});
  const r1 = await c.revoke(start.consentId);
  const r2 = await c.revoke(start.consentId);
  assert.equal(r1.status, ConsentStatus.REVOKED);
  assert.equal(r2.status, ConsentStatus.REVOKED);
});

test('Consent: 无授权记录的 asset 被门禁拒绝', async () => {
  const { c } = svc();
  await assert.rejects(() => c.assertUsableForAsset('asset://portrait/none'), ConsentError);
});

test('Consent: 本地授权已过期时，即使上游仍有效也必须拒绝并落 EXPIRED', async () => {
  const { c, repo } = svc();
  const start = await c.startConsent({
    userId: 'u', characterId: 'char', jurisdiction: ConsentJurisdiction.US,
    scopes: ['compose'], redirectUrl: 'x',
  });
  const done = await c.completeConsent(start.consentId, { assetId: 'local-expiry' });
  await repo.save({ ...done, expiresAt: new Date(Date.now() - 1000).toISOString() });

  await assert.rejects(() => c.assertUsableForAsset(done.assetRef!), /授权已过期/);
  assert.equal((await repo.findById(start.consentId))!.status, ConsentStatus.EXPIRED);
});
