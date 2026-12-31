import { ShotSpec } from '../../media/model-adapter.interface';
import { ShotRouteTag } from '../../domain/enums';

/** 规划后的镜头：在通用 ShotSpec 上附加 V2 选路元数据。 */
export interface PlannedShot extends ShotSpec {
  routeTag: ShotRouteTag;
  containsRealFace: boolean;
}

export interface StoryboardPlan {
  shots: PlannedShot[];
  modelVersion: string;
}

/**
 * 分镜规划端口：M2 用确定性 FakePlanner（可测）；
 * 生产实现由 ScriptLLMAdapter 把节点快照结构化为台词+分镜，并做角色/因果/预算校验。
 */
export interface StoryboardPlanner {
  plan(input: {
    nodeId: string;
    sceneGoal: string;
    availableCharacters: string[];
    shotBudgetSec: number;
  }): Promise<StoryboardPlan>;
}

/** 默认确定性规划器：2 个虚拟镜头发 + 1 个真人特写，覆盖三类选路与一条串行依赖。 */
export class FakeStoryboardPlanner implements StoryboardPlanner {
  async plan(input: {
    nodeId: string;
    availableCharacters: string[];
    shotBudgetSec: number;
  }): Promise<StoryboardPlan> {
    const shots: PlannedShot[] = [
      {
        seq: 1,
        dependsOn: [],
        durationSec: 5,
        prompt: `${input.nodeId}#1 establishing virtual shot`,
        characterAssetRefs: [],
        sceneRefs: ['scene:platform_night'],
        routeTag: 'virtual',
        containsRealFace: false,
      },
      {
        seq: 2,
        dependsOn: [1], // 连续性：承接镜头 1
        durationSec: 6,
        prompt: `${input.nodeId}#2 personalized reaction`,
        characterAssetRefs: [],
        sceneRefs: ['scene:platform_night'],
        routeTag: 'personalized',
        containsRealFace: false,
      },
      {
        seq: 3,
        dependsOn: [2], // 高保真真人特写，连续性串行
        durationSec: 5,
        prompt: `${input.nodeId}#3 premium portrait close-up`,
        characterAssetRefs: [input.availableCharacters.find((ref) => ref.startsWith('asset://')) ?? 'asset://portrait/lead'],
        sceneRefs: [],
        routeTag: 'premium_portrait',
        containsRealFace: true,
      },
    ];
    const total = shots.reduce((s, x) => s + x.durationSec, 0);
    if (total > input.shotBudgetSec) throw new Error('分镜总时长超出镜头预算');
    return { shots, modelVersion: 'magi-2+seedance-2.5' };
  }
}

/** 合成端口：生产实现用 FFmpeg 拼接镜头+音轨+字幕；M2 用占位实现产出 master uri。 */
export interface VideoComposer {
  compose(input: { jobId: string; shotUris: string[] }): Promise<{ masterUri: string; durationSec: number }>;
}
export class FakeVideoComposer implements VideoComposer {
  async compose(input: { jobId: string }): Promise<{ masterUri: string; durationSec: number }> {
    return { masterUri: `tos://master/${input.jobId}/master.mp4`, durationSec: 16 };
  }
}
