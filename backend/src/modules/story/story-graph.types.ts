import { z } from 'zod';

/** 与 contracts/story-graph.schema.json 对齐的运行时类型（zod 作为单一事实源）。 */

export const entryConditionSchema = z.object({
  fact: z.string().min(1),
  op: z.enum(['eq', 'neq', 'exists', 'gte', 'lte']),
  value: z.any().optional(),
});

export const choiceSchema = z.object({
  choiceId: z.string().min(1),
  text: z.string().min(1),
  to: z.string().min(1),
  stateDelta: z.record(z.string(), z.any()),
});

export const storyNodeSchema = z.object({
  nodeId: z.string().min(1),
  sceneGoal: z.string().min(1),
  playableCharacters: z.array(z.string().min(1)).min(1),
  entryConditions: z.array(entryConditionSchema),
  // 分支节点 2–3 项；终端/续集钩子节点允许 1 项延续，跨节点分支由 StoryGraphValidator 保证至少一处 ≥2
  choices: z.array(choiceSchema).min(1).max(3),
  shotBudgetSec: z.number().int().positive().max(600),
});

export const storyGraphSchema = z.object({
  scriptId: z.string().min(1),
  version: z.string().min(1),
  locked: z.boolean(),
  mergeNodes: z.array(z.string()).optional(),
  nodes: z.array(storyNodeSchema).min(1),
});

export type EntryCondition = z.infer<typeof entryConditionSchema>;
export type Choice = z.infer<typeof choiceSchema>;
export type StoryNode = z.infer<typeof storyNodeSchema>;
export type StoryGraph = z.infer<typeof storyGraphSchema>;

/** 节点选择后累积的剧情事实与人物关系，随每集快照固化。 */
export type StoryState = Record<string, unknown>;

export interface StorySnapshotData {
  snapshotId: string;
  instanceId: string;
  nodeId: string;
  facts: StoryState;
  relations: StoryState;
  characterIds: string[];
  scriptVersion: string;
  createdAt: string;
}
