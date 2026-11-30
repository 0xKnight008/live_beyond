import { randomUUID } from 'node:crypto';
import { EngineProvider, Resolution } from '../domain/enums';
import { GenerationHandle, ShotSpec, VideoModelAdapter } from './model-adapter.interface';

/**
 * 可测的内存视频适配器（M2）。封装统一的提交/回查/幂等/结果不明语义，
 * 真实供应商 HTTP client 在密钥就绪时替换 submitShot/queryTask 内部实现，接口不变。
 *
 * 关键行为：
 *  - 同一 idempotencyKey 重复提交 → 返回同一 upstreamTaskId（绝不重复计费任务）；
 *  - submit 结果不明（flaky）→ 落 UNKNOWN，编排器只能 queryTask，禁止再次 submit；
 *  - attempts 与状态由编排器持久化到 shot_tasks，这里只模拟上游。
 */
export class FakeVideoAdapter implements VideoModelAdapter {
  private tasks = new Map<string, { status: GenerationHandle['status']; shot: ShotSpec; billedSec: number }>();
  private keyToTask = new Map<string, string>();

  constructor(
    readonly provider: EngineProvider,
    readonly modelVersion: string,
    private readonly opts: { flakyRate?: number; failRate?: number } = {},
  ) {}

  async submitShot(input: {
    shot: ShotSpec;
    resolution: Resolution;
    idempotencyKey: string;
  }): Promise<GenerationHandle> {
    const existing = this.keyToTask.get(input.idempotencyKey);
    if (existing) {
      return this.toHandle(existing); // 幂等：不新建任务
    }

    const upstreamTaskId = `${this.provider}-${randomUUID()}`;
    const roll = Math.random();
    let status: GenerationHandle['status'];
    if (roll < (this.opts.flakyRate ?? 0)) {
      status = 'UNKNOWN'; // 提交结果不明：交给回查，不重提
    } else if (roll < (this.opts.flakyRate ?? 0) + (this.opts.failRate ?? 0)) {
      status = 'FAILED';
    } else {
      status = 'SUCCEEDED';
    }
    this.tasks.set(upstreamTaskId, {
      status: status === 'UNKNOWN' ? 'RUNNING' : status, // 上游实际仍在跑，只是本次应答不明
      shot: input.shot,
      billedSec: input.shot.durationSec,
    });
    this.keyToTask.set(input.idempotencyKey, upstreamTaskId);
    return this.toHandle(upstreamTaskId, status);
  }

  async queryTask(upstreamTaskId: string): Promise<GenerationHandle> {
    const t = this.tasks.get(upstreamTaskId);
    if (!t) return { upstreamTaskId, status: 'UNKNOWN' };
    return this.toHandle(upstreamTaskId);
  }

  private toHandle(upstreamTaskId: string, overrideStatus?: GenerationHandle['status']): GenerationHandle {
    const t = this.tasks.get(upstreamTaskId)!;
    const status = overrideStatus ?? t.status;
    return {
      upstreamTaskId,
      status,
      outputUri: status === 'SUCCEEDED' ? `tos://${this.provider}/${upstreamTaskId}.mp4` : undefined,
      billedSec: status === 'SUCCEEDED' ? t.billedSec : 0,
      tokens: status === 'SUCCEEDED' ? t.billedSec * 120 : 0,
      failureReason: status === 'FAILED' ? 'upstream generation failed' : undefined,
      auditFailed: false,
    };
  }
}

export function buildDefaultAdapters(): Record<EngineProvider, VideoModelAdapter> {
  return {
    [EngineProvider.MAGI2_HIGGSFIELD]: new FakeVideoAdapter(EngineProvider.MAGI2_HIGGSFIELD, 'magi-2'),
    [EngineProvider.LIBTV]: new FakeVideoAdapter(EngineProvider.LIBTV, 'libtv-aggregator'),
    [EngineProvider.SEEDANCE]: new FakeVideoAdapter(EngineProvider.SEEDANCE, 'seedance-2.5'),
  };
}
