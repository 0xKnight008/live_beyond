import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AiDisclosureService,
  InMemoryDisclosureRepository,
  AiDisclosureLabel,
  ComplianceError,
} from '../src/modules/compliance/ai-disclosure.service';
import { Locale } from '../src/domain/enums';

function svc() {
  const repo = new InMemoryDisclosureRepository();
  const service = new AiDisclosureService(repo, [Locale.EN_US, Locale.ZH_CN, Locale.ES_US]);
  return { service, repo };
}

test('Compliance: 未附 AI 标识的作业禁止交付', async () => {
  const { service } = svc();
  await assert.rejects(() => service.assertDisclosed('j1'), ComplianceError);
});

test('Compliance: 附标识后通过门禁，含机器标记与三语', async () => {
  const { service } = svc();
  const r = await service.attach({ jobId: 'j1' });
  assert.equal(r.label, AiDisclosureLabel.AI_GENERATED);
  assert.equal(r.machineMarkers.c2paAiHint, true);
  assert.equal(r.machineMarkers.platformContentLabel, 'ai-generated');
  assert.equal(r.locales.length, 3);
  const passed = await service.assertDisclosed('j1');
  assert.equal(passed.jobId, 'j1');
});

test('Compliance: 同作业重复附标识幂等', async () => {
  const { service, repo } = svc();
  const r1 = await service.attach({ jobId: 'j1' });
  const r2 = await service.attach({ jobId: 'j1' });
  assert.equal(r1.disclosureId, r2.disclosureId);
  assert.equal((await repo.listAll()).length, 1);
});
