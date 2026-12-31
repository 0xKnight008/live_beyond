/**
 * 制作域 PostgreSQL 仓储（M5）。
 * 实现 production.repositories.ts 的既有接口，编排器零改动即可从内存切到 PG。
 * 行 ↔ 领域对象映射集中在本文件；jsonb 承载 ShotSpec/依赖，枚举存字面值。
 */
import { PgExecutor, parseJsonb, toIso, toNum } from './pg.database';
import {
  JobRepository,
  ProductionJob,
  ShotRepository,
  ShotTask,
} from '../../modules/production/production.repositories';
import { ShotSpec } from '../../media/model-adapter.interface';

interface JobRow {
  job_id: string;
  user_id: string;
  instance_id: string;
  node_id: string;
  idempotency_key: string;
  cycle: string | null;
  status: string;
  resolution: string;
  shot_budget_sec: number;
  cost_cap: string;
  is_free_trial: boolean;
  hold_key: string | null;
  scene_goal: string | null;
  available_characters: string[] | string | null;
  character_id: string | null;
  master_uri: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface ShotRow {
  shot_id: string;
  job_id: string;
  seq: number;
  depends_on_seq: number[];
  spec_json: ShotSpec | string;
  route_tag: string | null;
  contains_real_face: boolean;
  provider: string | null;
  upstream_task_id: string | null;
  model_version: string | null;
  attempts: number;
  tokens: string;
  billed_sec: string;
  status: string;
  output_uri: string | null;
  error_note: string | null;
}

function mapJob(r: JobRow): ProductionJob {
  return {
    jobId: r.job_id,
    userId: r.user_id,
    instanceId: r.instance_id,
    nodeId: r.node_id,
    idempotencyKey: r.idempotency_key,
    cycle: r.cycle ?? '',
    status: r.status as ProductionJob['status'],
    resolution: r.resolution as ProductionJob['resolution'],
    shotBudgetSec: toNum(r.shot_budget_sec),
    costCap: toNum(r.cost_cap),
    isFreeTrial: r.is_free_trial,
    holdKey: r.hold_key ?? '',
    sceneGoal: r.scene_goal ?? undefined,
    availableCharacters: parseJsonb<string[]>(r.available_characters, []),
    characterId: r.character_id ?? undefined,
    masterUri: r.master_uri ?? undefined,
    createdAt: toIso(r.created_at) as string,
    updatedAt: toIso(r.updated_at) as string,
  };
}

function mapShot(r: ShotRow): ShotTask {
  return {
    shotId: r.shot_id,
    jobId: r.job_id,
    seq: toNum(r.seq),
    dependsOnSeq: r.depends_on_seq ?? [],
    spec: parseJsonb<ShotSpec>(r.spec_json, {
      seq: toNum(r.seq),
      dependsOn: r.depends_on_seq ?? [],
      durationSec: 0,
      prompt: '',
      characterAssetRefs: [],
      sceneRefs: [],
    }),
    routeTag: (r.route_tag ?? 'virtual') as ShotTask['routeTag'],
    containsRealFace: r.contains_real_face,
    provider: r.provider ?? undefined,
    upstreamTaskId: r.upstream_task_id ?? undefined,
    modelVersion: r.model_version ?? undefined,
    attempts: toNum(r.attempts),
    tokens: toNum(r.tokens),
    billedSec: toNum(r.billed_sec),
    status: r.status as ShotTask['status'],
    outputUri: r.output_uri ?? undefined,
    errorNote: r.error_note ?? undefined,
  };
}

export class PgJobRepository implements JobRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(job: ProductionJob): Promise<void> {
    await this.db.query(
      `INSERT INTO production_jobs
        (job_id, user_id, instance_id, node_id, idempotency_key, cycle, status,
         resolution, shot_budget_sec, cost_cap, is_free_trial, hold_key, scene_goal,
         available_characters, character_id, master_uri, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now())
       ON CONFLICT (job_id) DO UPDATE SET
         status = EXCLUDED.status,
         resolution = EXCLUDED.resolution,
         shot_budget_sec = EXCLUDED.shot_budget_sec,
         cost_cap = EXCLUDED.cost_cap,
         is_free_trial = EXCLUDED.is_free_trial,
         hold_key = EXCLUDED.hold_key,
         scene_goal = EXCLUDED.scene_goal,
         available_characters = EXCLUDED.available_characters,
         character_id = EXCLUDED.character_id,
         master_uri = EXCLUDED.master_uri,
         node_id = EXCLUDED.node_id,
         updated_at = now()`,
      [
        job.jobId,
        job.userId,
        job.instanceId,
        job.nodeId,
        job.idempotencyKey,
        job.cycle || null,
        job.status,
        job.resolution,
        job.shotBudgetSec,
        job.costCap,
        job.isFreeTrial,
        job.holdKey || null,
        job.sceneGoal ?? null,
        JSON.stringify(job.availableCharacters ?? []),
        job.characterId ?? null,
        job.masterUri ?? null,
      ],
    );
  }

  async findById(jobId: string): Promise<ProductionJob | null> {
    const r = await this.db.query<JobRow>(
      'SELECT * FROM production_jobs WHERE job_id = $1',
      [jobId],
    );
    return r.rowCount ? mapJob(r.rows[0]) : null;
  }

  async findByIdempotencyKey(key: string): Promise<ProductionJob | null> {
    const r = await this.db.query<JobRow>(
      'SELECT * FROM production_jobs WHERE idempotency_key = $1',
      [key],
    );
    return r.rowCount ? mapJob(r.rows[0]) : null;
  }

  async listByUser(userId: string): Promise<ProductionJob[]> {
    const r = await this.db.query<JobRow>(
      'SELECT * FROM production_jobs WHERE user_id = $1 ORDER BY created_at DESC',
      [userId],
    );
    return r.rows.map(mapJob);
  }

  async listAll(): Promise<ProductionJob[]> {
    const r = await this.db.query<JobRow>('SELECT * FROM production_jobs ORDER BY created_at');
    return r.rows.map(mapJob);
  }
}

export class PgShotRepository implements ShotRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(shot: ShotTask): Promise<void> {
    await this.db.query(
      `INSERT INTO shot_tasks
        (shot_id, job_id, seq, depends_on_seq, spec_json, route_tag, contains_real_face,
         provider, upstream_task_id, model_version, attempts, tokens, billed_sec,
         status, output_uri, error_note, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now())
       ON CONFLICT (shot_id) DO UPDATE SET
         upstream_task_id = EXCLUDED.upstream_task_id,
         attempts = EXCLUDED.attempts,
         tokens = EXCLUDED.tokens,
         billed_sec = EXCLUDED.billed_sec,
         status = EXCLUDED.status,
         output_uri = EXCLUDED.output_uri,
         error_note = EXCLUDED.error_note,
         provider = EXCLUDED.provider,
         model_version = EXCLUDED.model_version,
         updated_at = now()`,
      [
        shot.shotId,
        shot.jobId,
        shot.seq,
        shot.dependsOnSeq,
        JSON.stringify(shot.spec),
        shot.routeTag,
        shot.containsRealFace,
        shot.provider ?? null,
        shot.upstreamTaskId ?? null,
        shot.modelVersion ?? null,
        shot.attempts,
        shot.tokens,
        shot.billedSec,
        shot.status,
        shot.outputUri ?? null,
        shot.errorNote ?? null,
      ],
    );
  }

  async saveMany(shots: ShotTask[]): Promise<void> {
    for (const s of shots) await this.save(s);
  }

  async listByJob(jobId: string): Promise<ShotTask[]> {
    const r = await this.db.query<ShotRow>(
      'SELECT * FROM shot_tasks WHERE job_id = $1 ORDER BY seq',
      [jobId],
    );
    return r.rows.map(mapShot);
  }

  async findById(shotId: string): Promise<ShotTask | null> {
    const r = await this.db.query<ShotRow>('SELECT * FROM shot_tasks WHERE shot_id = $1', [
      shotId,
    ]);
    return r.rowCount ? mapShot(r.rows[0]) : null;
  }
}
