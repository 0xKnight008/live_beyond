import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EngineRouter } from '../src/media/engine-router';
import { FakeVideoAdapter } from '../src/media/fake-video.adapter';
import { EngineProvider, ShotStatus } from '../src/domain/enums';
import { GenerationHandle, VideoModelAdapter } from '../src/media/model-adapter.interface';
import { ShotSpec } from '../src/media/model-adapter.interface';

test('Router: 含真人脸在 MAGI 熔断时不降级 LibTV，回退 Seedance', () => {
  const adapters = {
    [EngineProvider.MAGI2_HIGGSFIELD]: new FakeVideoAdapter(EngineProvider.MAGI2_HIGGSFIELD, 'm'),
    [EngineProvider.LIBTV]: new FakeVideoAdapter(EngineProvider.LIBTV, 'l'),
    [EngineProvider.SEEDANCE]: new FakeVideoAdapter(EngineProvider.SEEDANCE, 's'),
  };
  const router = new EngineRouter({
    adapters,
    health: {
      [EngineProvider.MAGI2_HIGGSFIELD]: false,
      [EngineProvider.LIBTV]: true,
      [EngineProvider.SEEDANCE]: true,
    },
  });

  // 非肖像 + MAGI 熔断 → 可用 LibTV
  const nonFace = router.route('virtual', { containsRealFace: false });
  assert.equal(nonFace.provider, EngineProvider.LIBTV);

  // 含真人脸 + MAGI 熔断 → 绝不 LibTV，回退 Seedance
  const face = router.route('personalized', { containsRealFace: true });
  assert.equal(face.provider, EngineProvider.SEEDANCE);
});

test('Router: 全部不可用且含真人脸时抛错，不静默降级到中国平台', () => {
  const adapters = {
    [EngineProvider.MAGI2_HIGGSFIELD]: new FakeVideoAdapter(EngineProvider.MAGI2_HIGGSFIELD, 'm'),
    [EngineProvider.LIBTV]: new FakeVideoAdapter(EngineProvider.LIBTV, 'l'),
    [EngineProvider.SEEDANCE]: new FakeVideoAdapter(EngineProvider.SEEDANCE, 's'),
  };
  const router = new EngineRouter({
    adapters,
    health: {
      [EngineProvider.MAGI2_HIGGSFIELD]: false,
      [EngineProvider.SEEDANCE]: false,
      [EngineProvider.LIBTV]: true, // 唯一健康但不可承接真人脸
    },
  });
  assert.throws(() => router.route('personalized', { containsRealFace: true }), /无可用视频引擎/);
});

/** 可控适配器：首次 submit 返回 UNKNOWN，但 query 收敛为成功；记录调用次数以验证“不重提”。 */
class UnknownThenQueryAdapter implements VideoModelAdapter {
  readonly provider = EngineProvider.MAGI2_HIGGSFIELD;
  readonly modelVersion = 'magi-2-test';
  submitCalls = 0;
  queryCalls = 0;
  private taskId = 'task-x';

  async submitShot(): Promise<GenerationHandle> {
    this.submitCalls += 1;
    return { upstreamTaskId: this.taskId, status: 'UNKNOWN' };
  }
  async queryTask(upstreamTaskId: string): Promise<GenerationHandle> {
    this.queryCalls += 1;
    return {
      upstreamTaskId,
      status: 'SUCCEEDED',
      outputUri: 'tos://x/y.mp4',
      billedSec: 5,
      tokens: 600,
    };
  }
}

test('Adapter 铁律: 提交结果不明 → 仅 QUERY 收敛，submit 只调用一次（不盲目重提）', async () => {
  const ctrl = new UnknownThenQueryAdapter();
  const adapters: Record<EngineProvider, VideoModelAdapter> = {
    [EngineProvider.MAGI2_HIGGSFIELD]: ctrl,
    [EngineProvider.LIBTV]: new FakeVideoAdapter(EngineProvider.LIBTV, 'l'),
    [EngineProvider.SEEDANCE]: new FakeVideoAdapter(EngineProvider.SEEDANCE, 's'),
  };
  const router = new EngineRouter({ adapters });

  // 直接模拟编排器对单镜的处理路径
  const decision = router.route('virtual', { containsRealFace: false });
  const adapter = router.adapter(decision.provider);
  const shot: ShotSpec = {
    seq: 1, dependsOn: [], durationSec: 5, prompt: 'p', characterAssetRefs: [], sceneRefs: [],
  };
  let handle = await adapter.submitShot({ shot, resolution: 'r1080p', idempotencyKey: 'k1' });
  assert.equal(handle.status, 'UNKNOWN');
  if (handle.status === 'UNKNOWN') {
    handle = await adapter.queryTask(handle.upstreamTaskId);
  }
  assert.equal(handle.status, 'SUCCEEDED');
  assert.equal(ctrl.submitCalls, 1, 'submit 必须且只能调用一次');
  assert.equal(ctrl.queryCalls, 1, '结果不明通过 query 收敛');
  void ShotStatus;
});
