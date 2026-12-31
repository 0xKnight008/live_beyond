import { JobStatus, ShotStatus, Resolution } from '../../domain/enums';
import { ShotSpec } from '../../media/model-adapter.interface';
import { ShotRouteTag } from '../../domain/enums';

/** 镜头任务：持久化上游句柄与尝试次数，满足回查/对账要求。 */
export interface ShotTask {
  shotId: string;
  jobId: string;
  seq: number;
  dependsOnSeq: number[];
  spec: ShotSpec;
  routeTag: ShotRouteTag;
  containsRealFace: boolean;
  provider?: string;
  upstreamTaskId?: string;
  modelVersion?: string;
  attempts: number;
  tokens: number;
  billedSec: number;
  status: ShotStatus;
  outputUri?: string;
  errorNote?: string;
}

export interface ProductionJob {
  jobId: string;
  userId: string;
  instanceId: string;
  nodeId: string;
  idempotencyKey: string; // 客户端幂等，唯一
  cycle: string;
  status: JobStatus;
  resolution: Resolution;
  shotBudgetSec: number;
  costCap: number;
  isFreeTrial: boolean;
  holdKey: string;
  sceneGoal?: string;
  availableCharacters?: string[];
  characterId?: string;
  masterUri?: string;
  createdAt: string;
  updatedAt: string;
}

export interface JobRepository {
  save(job: ProductionJob): Promise<void>;
  findById(jobId: string): Promise<ProductionJob | null>;
  findByIdempotencyKey(key: string): Promise<ProductionJob | null>;
  listByUser(userId: string): Promise<ProductionJob[]>;
  listAll(): Promise<ProductionJob[]>;
}
export interface ShotRepository {
  save(shot: ShotTask): Promise<void>;
  saveMany(shots: ShotTask[]): Promise<void>;
  listByJob(jobId: string): Promise<ShotTask[]>;
  findById(shotId: string): Promise<ShotTask | null>;
}

export class InMemoryJobRepository implements JobRepository {
  private byId = new Map<string, ProductionJob>();
  private byKey = new Map<string, string>();
  async save(j: ProductionJob) {
    this.byId.set(j.jobId, j);
    this.byKey.set(j.idempotencyKey, j.jobId);
  }
  async findById(id: string) {
    return this.byId.get(id) ?? null;
  }
  async findByIdempotencyKey(key: string) {
    const id = this.byKey.get(key);
    return id ? this.byId.get(id) ?? null : null;
  }
  async listByUser(userId: string): Promise<ProductionJob[]> {
    return [...this.byId.values()].filter((job) => job.userId === userId);
  }
  /** 后台/告警只读：全部作业。 */
  async listAll(): Promise<ProductionJob[]> {
    return [...this.byId.values()];
  }
}
export class InMemoryShotRepository implements ShotRepository {
  private store = new Map<string, ShotTask>();
  async save(s: ShotTask) {
    this.store.set(s.shotId, s);
  }
  async saveMany(list: ShotTask[]) {
    list.forEach((s) => this.store.set(s.shotId, s));
  }
  async listByJob(jobId: string) {
    return [...this.store.values()].filter((s) => s.jobId === jobId).sort((a, b) => a.seq - b.seq);
  }
  async findById(shotId: string) {
    return this.store.get(shotId) ?? null;
  }
}
