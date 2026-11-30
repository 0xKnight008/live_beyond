/**
 * Model Adapter —— 上游供应商隔离层。
 *
 * 铁律：业务/编排层只依赖本接口，绝不出现火山方舟专有类型或 SDK。
 * V1 唯一实现是 VolcAdapter（Seedance 2.5 / 豆包 / Assets 私域）。
 * 替换供应商（可灵/即梦/Vidu、DeepSeek 等）时新增实现即可，编排层零改动。
 */

/** 分镜中的单个镜头（由 LLM 把节点快照结构化产出） */
export interface ShotSpec {
  seq: number;
  dependsOn: number[]; // 连续性依赖的镜头 seq；空数组表示可并发
  durationSec: number; // 常用 5–10s，单镜硬上限 30s
  prompt: string;
  characterAssetRefs: string[]; // asset:// ID；OCI 侧不持有原图
  sceneRefs: string[]; // 可复用公共场景素材
  voiceTrack?: string;
}

export interface Storyboard {
  jobId: string;
  shots: ShotSpec[];
  totalBudgetSec: number;
  modelVersion: string;
}

/** 视频生成提交/回查的统一结果，屏蔽上游 task 语义 */
export interface GenerationHandle {
  upstreamTaskId: string;
  status: 'SUBMITTED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';
  outputUri?: string; // 私有 TOS uri，绝不经 OCI 中转字节
  billedSec?: number;
  tokens?: number;
  failureReason?: string;
  auditFailed?: boolean; // 方舟审核失败：不计费
}

/** LLM 产出：台词 + 结构化分镜 */
export interface ScriptLLMResult {
  dialogues: { character: string; line: string }[];
  storyboard: Storyboard;
}

export interface VideoModelAdapter {
  readonly provider: string;
  readonly modelVersion: string;

  /** 提交一个镜头；返回上游句柄，必须持久化 upstreamTaskId */
  submitShot(input: {
    shot: ShotSpec;
    resolution: 'r720p' | 'r1080p';
    idempotencyKey: string;
  }): Promise<GenerationHandle>;

  /**
   * 回查任务。提交结果不明时只能走这里，禁止直接重新 submit。
   * 回查仍不明 → 返回 status 'UNKNOWN'，由编排器转人工对账。
   */
  queryTask(upstreamTaskId: string): Promise<GenerationHandle>;
}

export interface ScriptLLMAdapter {
  readonly provider: string;
  /** 节点快照 + 编辑设定 → 台词与分镜 JSON，并做角色/因果/镜头预算校验 */
  buildStoryboard(input: {
    nodeSnapshot: unknown;
    sceneGoal: string;
    availableCharacters: string[];
    shotBudgetSec: number;
  }): Promise<ScriptLLMResult>;
}

export interface PortraitAssetAdapter {
  /** 构造方舟真人私域 H5 授权入口；生物特征留在上游，本地只拿回 asset:// */
  buildConsentH5Url(user: { userId: string; redirectUrl: string }): Promise<{ authUrl: string }>;
  /** H5 回调入库后换取 asset:// 引用与授权有效期 */
  exchangeAsset(callbackPayload: unknown): Promise<{ assetRef: string; expiresAt: Date }>;
  /** 撤回授权：发起上游删除并返回回执时间；本地同步封停 */
  deleteAsset(assetRef: string): Promise<{ deletedAt: Date }>;
  /** 制作前强制复核素材有效性 */
  assertUsable(assetRef: string): Promise<{ usable: boolean; expiresAt: Date }>;
}

/** 供应商工厂在组合根装配，编排器只面向接口编程 */
export interface ProviderBundle {
  video: VideoModelAdapter;
  script: ScriptLLMAdapter;
  portrait: PortraitAssetAdapter;
}
