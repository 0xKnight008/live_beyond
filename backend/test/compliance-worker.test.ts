import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryQueue } from '../src/queue/in-memory.queue';
import { QUEUE } from '../src/queue/queue.names';
import { WorkerRegistrar, DeliveryJobData } from '../src/queue/worker.registrar';
import { buildHarness } from './harness';
import {
  DeliveryService,
  InMemoryDeliveryRepository,
  AccessPolicy,
} from '../src/modules/delivery/delivery.service';
import { FakeCloudflareStreamAdapter } from '../src/media/fake-cloudflare.adapter';
import {
  NotificationService,
  InMemoryEmailMessageRepository,
  FakeTransactionalEmailer,
} from '../src/modules/notification/notification.service';
import {
  AiDisclosureService,
  InMemoryDisclosureRepository,
  ComplianceError,
} from '../src/modules/compliance/ai-disclosure.service';
import { ReconciliationService } from '../src/modules/billing/reconciliation.service';
import { Locale } from '../src/domain/enums';

class AllowAll implements AccessPolicy {
  async canPlay() {
    return true;
  }
}
const tStub = (l: Locale, k: string) => `${k}#${l}`;

function stack(disclosure: AiDisclosureService) {
  const m2 = buildHarness();
  const delivery = new DeliveryService(
    new InMemoryDeliveryRepository(),
    new FakeCloudflareStreamAdapter(),
    new AllowAll(),
  );
  const notification = new NotificationService(
    new InMemoryEmailMessageRepository(),
    new FakeTransactionalEmailer(),
    { t: tStub },
  );
  const reconciliation = new ReconciliationService(
    { findByUser: async () => null } as never,
    m2.entitlements,
    m2.ledger,
  );
  const queue = new InMemoryQueue();
  new WorkerRegistrar(queue, { orchestrator: m2.orchestrator, delivery, notification, reconciliation, disclosure }).register();
  return { queue, delivery, disclosure };
}

const deliveryData: DeliveryJobData = {
  jobId: 'jDisc',
  userId: 'u1',
  sourceUrl: 'https://src/m.mp4',
  locale: Locale.EN_US,
  playEntryUrl: 'https://app/p',
};

test('Compliance×Worker: 交付时自动附 AI 标识并通过门禁', async () => {
  const disclosure = new AiDisclosureService(new InMemoryDisclosureRepository(), [Locale.EN_US]);
  const { queue } = stack(disclosure);
  await queue.add(QUEUE.DELIVERY, deliveryData);
  await queue.drain(QUEUE.DELIVERY);
  const record = await disclosure.assertDisclosed('jDisc');
  assert.equal(record.machineMarkers.platformContentLabel, 'ai-generated');
  assert.equal((await queue.getDeadLetters()).length, 0);
});

test('Compliance×Worker: 标识门禁失败时交付作业进死信，未标识内容不外流', async () => {
  // 用一个永远校验失败的披露服务模拟门禁拦截
  const blocking = new AiDisclosureService(new InMemoryDisclosureRepository(), [Locale.EN_US]);
  blocking.assertDisclosed = async () => {
    throw new ComplianceError('合规拦截：缺少 AI 标识');
  };
  const { queue, delivery } = stack(blocking);
  await queue.add(QUEUE.DELIVERY, deliveryData, { maxAttempts: 1 });
  await queue.drain(QUEUE.DELIVERY);
  assert.equal((await queue.getDeadLetters()).length, 1);
  // 门禁在 deliver 之前拦截：无交付记录，签名播放必然失败
  await assert.rejects(() => delivery.signPlayback('jDisc'));
});
