import { randomUUID } from 'node:crypto';
import {
  JobStatus,
  ShotStatus,
  Resolution,
  assertTransition,
  EngineProvider,
} from '../../domain/enums';
import { EngineRouter } from '../../media/engine-router';
import { GenerationHandle } from '../../media/model-adapter.interface';
import { QuotaService } from '../billing/quota.service';
import { ConsentService } from '../consent/consent.service';
import {
  JobRepository,
  ShotRepository,
  ProductionJob,
  ShotTask,
} from './production.repositories';
import { StoryboardPlanner, VideoComposer, PlannedShot } from './storyboard.planner';

export class OrchestratorError extends Error {}

export interface CreateJobInput {
  userId: string;
  instanceId: string;
  nodeId: string;
  sceneGoal: string;
  availableCharacters: string[];
  characterId?: string;
  idempotencyKey: string;
  cycle: string;
  resolution?: Resolution;
  shotBudgetSec?: number;
  costCap?: number;
  isFreeTrial?: boolean;
}

export interface JobRunResult {
  jobId: string;
  status: JobStatus;
  masterUri?: string;
  shots: { seq: number; provider?: string; status: ShotStatus; upstreamTaskId?: string }[];
}

/**
 * Production Orchestrator —— 制作编排核心。
 *
 * 不变量：
 *  1. 客户端 idempotencyKey 唯一：重复请求返回同一作业，绝不重复占额/重提；
 *  2. 两阶段额度：建作业 HOLD，过检 READY 后 DEBIT，失败/取消 RELEASE；
 *  3. 状态机只允许沿 JOB_TRANSITIONS 推进；
 *  4. 镜头 DAG：dependsOn 未 SUCCEEDED 不调度（连续性串行），无依赖可并发；
 *  5. 引擎只经 EngineRouter 选路，含真人脸不降级 LibTV；
 *  6. 上游结果不明 → queryTask，仍不明转 QUERY_PENDING/人工，禁止盲目重新 submit；
 *  7. 真人镜头制作前过 Consent 门禁，授权失效转 CONSENT_EXPIRED。
 */
export class ProductionOrchestrator {
  constructor(
    private readonly jobs: JobRepository,
    private readonly shots: ShotRepository,
    private readonly quota: QuotaService,
    private readonly consent: ConsentService,
    private readonly router: EngineRouter,
    private readonly planner: StoryboardPlanner,
    private readonly composer: VideoComposer,
  ) {}

  /** 创建作业（幂等）并预占额度。重复键直接返回既有作业。 */
  async createJob(input: CreateJobInput): Promise<ProductionJob> {
    const existing = await this.jobs.findByIdempotencyKey(input.idempotencyKey);
    if (existing) return existing;

    const holdKey = `hold:${input.idempotencyKey}`;
    if (!input.isFreeTrial) {
      await this.quota.hold({ userId: input.userId, cycle: input.cycle, holdKey });
    }

    const now = new Date().toISOString();
    const job: ProductionJob = {
      jobId: randomUUID(),
      userId: input.userId,
      instanceId: input.instanceId,
      nodeId: input.nodeId,
      idempotencyKey: input.idempotencyKey,
      cycle: input.cycle,
      status: JobStatus.QUOTA_HELD,
      resolution: input.resolution ?? Resolution.R720P,
      shotBudgetSec: input.shotBudgetSec ?? 120,
      costCap: input.costCap ?? 200,
      isFreeTrial: input.isFreeTrial ?? false,
      holdKey,
      sceneGoal: input.sceneGoal,
      availableCharacters: [...input.availableCharacters],
      characterId: input.characterId,
      createdAt: now,
      updatedAt: now,
    };
    await this.jobs.save(job);
    return job;
  }

  /** 端到端跑一个作业（M2 同步执行；生产由 BullMQ Worker 分阶段驱动，逻辑不变）。 */
  async run(jobId: string): Promise<JobRunResult> {
    const job = await this.requireJob(jobId);

    // 1. 分镜
    this.transition(job, JobStatus.QUEUED);
    this.transition(job, JobStatus.STORYBOARDING);
    const plan = await this.planner.plan({
      nodeId: job.nodeId,
      sceneGoal: job.sceneGoal ?? '',
      availableCharacters: job.availableCharacters ?? [],
      shotBudgetSec: job.shotBudgetSec,
    });
    const shotEntities = plan.shots.map((s) => this.toShotEntity(job.jobId, s));
    await this.shots.saveMany(shotEntities);

    // 2. 资产/授权门禁（失败时 assetGate 已将作业置为 CONSENT_EXPIRED 并落库）
    this.transition(job, JobStatus.ASSET_CHECK);
    await this.jobs.save(job);
    try {
      await this.assetGate(job, shotEntities);
    } catch (e) {
      // CONSENT_EXPIRED：保留预占额度，等待重新授权后从 ASSET_CHECK 恢复，不转 FAILED/不释放
      throw e;
    }

    try {
      // 3. DAG 生成
      this.transition(job, JobStatus.GENERATING);
      await this.executeDag(job, shotEntities);

      // 4. 合成
      this.transition(job, JobStatus.COMPOSING);
      const uris = shotEntities
        .sort((a, b) => a.seq - b.seq)
        .map((s) => s.outputUri)
        .filter((u): u is string => Boolean(u));
      const composed = await this.composer.compose({ jobId: job.jobId, shotUris: uris });
      job.masterUri = composed.masterUri;

      // 5. QC（M2：所有镜头成功即过；生产接入客观指标 + 抽审）
      this.transition(job, JobStatus.QC);
      const allOk = shotEntities.every((s) => s.status === ShotStatus.SUCCEEDED);
      if (!allOk) {
        return await this.fail(job, '存在未成功镜头，QC 不通过');
      }
    } catch (e) {
      if (job.status === JobStatus.CONSENT_EXPIRED) throw e;
      if (shotEntities.some((s) => s.status === ShotStatus.QUERY_PENDING)) {
        // 上游结果仍不明不是制作失败：保留预占与镜头句柄，交人工回查，禁止重提。
        this.transition(job, JobStatus.MANUAL_REVIEW);
        await this.jobs.save(job);
        return this.summarize(job, shotEntities);
      }
      return await this.fail(job, (e as Error).message);
    }

    // 6. 过检实扣额度
    this.transition(job, JobStatus.READY);
    if (!job.isFreeTrial) {
      await this.quota.debit({ userId: job.userId, cycle: job.cycle, holdKey: job.holdKey });
    }
    await this.jobs.save(job);
    return this.summarize(job, shotEntities);
  }

  async getJob(jobId: string): Promise<ProductionJob> {
    return this.requireJob(jobId);
  }

  async markNotifying(jobId: string): Promise<ProductionJob> {
    const job = await this.requireJob(jobId);
    if (job.status === JobStatus.NOTIFYING || job.status === JobStatus.DELIVERED) return job;
    this.transition(job, JobStatus.NOTIFYING);
    await this.jobs.save(job);
    return job;
  }

  async markDelivered(jobId: string): Promise<ProductionJob> {
    const job = await this.requireJob(jobId);
    if (job.status === JobStatus.DELIVERED) return job;
    this.transition(job, JobStatus.DELIVERED);
    await this.jobs.save(job);
    return job;
  }

  /** 取消：仅未进入生成的作业可取消，释放预占。 */
  async cancel(jobId: string): Promise<ProductionJob> {
    const job = await this.requireJob(jobId);
    this.transition(job, JobStatus.CANCELLED);
    if (!job.isFreeTrial) {
      await this.quota.release({ userId: job.userId, cycle: job.cycle, holdKey: job.holdKey });
    }
    await this.jobs.save(job);
    return job;
  }

  // ---- 内部 ----

  private async executeDag(job: ProductionJob, shots: ShotTask[]): Promise<void> {
    const bySeq = new Map(shots.map((s) => [s.seq, s]));
    const done = new Set<number>();
    const remaining = [...shots];

    while (remaining.length) {
      // 就绪 = 所有依赖已成功
      const ready = remaining.filter((s) => s.dependsOnSeq.every((d) => done.has(d)));
      if (!ready.length) {
        throw new OrchestratorError('DAG 死锁：存在无法满足的镜头依赖');
      }
      // 无相互依赖的就绪镜头在生产中可并发；这里逐镜执行，顺序不影响正确性
      for (const shot of ready) {
        await this.runShot(job, shot);
        if (shot.status !== ShotStatus.SUCCEEDED) {
          throw new OrchestratorError(`镜头 ${shot.seq} 未能成功：${shot.errorNote ?? '未知'}`);
        }
        done.add(shot.seq);
        remaining.splice(remaining.indexOf(shot), 1);
      }
    }
    void bySeq;
  }

  private async runShot(job: ProductionJob, shot: ShotTask): Promise<void> {
    const decision = this.router.route(shot.routeTag, { containsRealFace: shot.containsRealFace });
    const adapter = this.router.adapter(decision.provider);
    shot.provider = decision.provider;
    shot.modelVersion = adapter.modelVersion;
    shot.attempts += 1;
    shot.status = ShotStatus.RUNNING;
    await this.shots.save(shot);

    const idempotencyKey = `${job.jobId}:shot${shot.seq}:a${shot.attempts}`;
    let handle: GenerationHandle;
    try {
      handle = await adapter.submitShot({
        shot: shot.spec,
        resolution: job.resolution,
        idempotencyKey,
      });
    } catch (e) {
      shot.status = ShotStatus.FAILED;
      shot.errorNote = (e as Error).message;
      await this.shots.save(shot);
      return;
    }

    shot.upstreamTaskId = handle.upstreamTaskId;
    // 正常异步提交（SUBMITTED/RUNNING）与结果不明（UNKNOWN）都只能回查，不能直接判失败。
    if (!['SUCCEEDED', 'FAILED'].includes(handle.status)) {
      shot.status = ShotStatus.QUERY_PENDING;
      await this.shots.save(shot);
      handle = await this.queryUntilSettled(shot, handle.upstreamTaskId);
    }

    shot.upstreamTaskId = handle.upstreamTaskId;
    if (handle.status === 'SUCCEEDED') {
      shot.status = ShotStatus.SUCCEEDED;
      shot.outputUri = handle.outputUri;
      shot.billedSec = handle.billedSec ?? 0;
      shot.tokens = handle.tokens ?? 0;
      shot.errorNote = undefined;
    } else if (handle.status === 'FAILED') {
      shot.status = ShotStatus.FAILED;
      shot.errorNote = handle.failureReason ?? '上游生成失败';
    } else {
      shot.status = ShotStatus.QUERY_PENDING;
      shot.errorNote = `回查后上游仍为 ${handle.status}，转人工对账`;
    }
    await this.shots.save(shot);
  }

  /** 回查：有限次，仍未终结则保持 QUERY_PENDING 交人工对账（不重提）。 */
  private async queryUntilSettled(shot: ShotTask, taskId: string, maxRounds = 3): Promise<GenerationHandle> {
    const provider = shot.provider as EngineProvider;
    const adapter = this.router.adapter(provider);
    let handle: GenerationHandle = { upstreamTaskId: taskId, status: 'UNKNOWN' };
    for (let round = 0; round < maxRounds; round += 1) {
      handle = await adapter.queryTask(taskId);
      if (handle.status === 'SUCCEEDED' || handle.status === 'FAILED') break;
    }
    return handle;
  }

  private async assetGate(job: ProductionJob, shots: ShotTask[]): Promise<void> {
    const realFaceShots = shots.filter((s) => s.containsRealFace);
    for (const shot of realFaceShots) {
      for (const assetRef of shot.spec.characterAssetRefs) {
        try {
          await this.consent.assertUsableForAsset(assetRef);
        } catch (e) {
          // 授权失效：作业进入 CONSENT_EXPIRED，释放预占由上层失败流程决定（这里直接抛并迁移状态）
          this.transition(job, JobStatus.CONSENT_EXPIRED);
          await this.jobs.save(job);
          throw new OrchestratorError(`授权门禁失败：${(e as Error).message}`);
        }
      }
    }
  }

  private async fail(job: ProductionJob, reason: string): Promise<JobRunResult> {
    this.transition(job, JobStatus.FAILED);
    if (!job.isFreeTrial) {
      await this.quota.release({ userId: job.userId, cycle: job.cycle, holdKey: job.holdKey });
    }
    await this.jobs.save(job);
    const shots = await this.shots.listByJob(job.jobId);
    return { ...this.summarize(job, shots), masterUri: undefined, status: JobStatus.FAILED };
  }

  private toShotEntity(jobId: string, p: PlannedShot): ShotTask {
    return {
      shotId: randomUUID(),
      jobId,
      seq: p.seq,
      dependsOnSeq: p.dependsOn,
      spec: {
        seq: p.seq,
        dependsOn: p.dependsOn,
        durationSec: p.durationSec,
        prompt: p.prompt,
        characterAssetRefs: p.characterAssetRefs,
        sceneRefs: p.sceneRefs,
        voiceTrack: p.voiceTrack,
      },
      routeTag: p.routeTag,
      containsRealFace: p.containsRealFace,
      attempts: 0,
      tokens: 0,
      billedSec: 0,
      status: ShotStatus.SUBMITTED,
    };
  }

  private transition(job: ProductionJob, to: JobStatus): void {
    assertTransition(job.status, to);
    job.status = to;
    job.updatedAt = new Date().toISOString();
  }

  private async requireJob(jobId: string): Promise<ProductionJob> {
    const job = await this.jobs.findById(jobId);
    if (!job) throw new OrchestratorError('作业不存在');
    return job;
  }

  private summarize(job: ProductionJob, shots: ShotTask[]): JobRunResult {
    return {
      jobId: job.jobId,
      status: job.status,
      masterUri: job.masterUri,
      shots: shots.map((s) => ({
        seq: s.seq,
        provider: s.provider,
        status: s.status,
        upstreamTaskId: s.upstreamTaskId,
      })),
    };
  }
}
