import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { StoryGraph, StorySnapshotData, StoryState } from './story-graph.types';
import { storyGraphSchema } from './story-graph.types';
import { StoryGraphValidator } from './story-graph.validator';
import {
  ScriptRepository,
  SnapshotRepository,
  StoryInstanceRecord,
  StoryInstanceRepository,
} from './story.repositories';

export class StoryEngineError extends Error {}

/**
 * Story Engine：剧本版本锁定、实例推进、每集快照。
 * 关键不变量：
 *  - locked 剧本只读，重复发布同版本必须内容一致；
 *  - 选择前校验节点存在、选项属于当前节点、目标节点进入条件满足；
 *  - 每次推进落一份不可变 Snapshot，保证两条路径在同一 merge node 也能承接不同历史。
 */
export class StoryEngine {
  private validator = new StoryGraphValidator();

  constructor(
    private readonly scripts: ScriptRepository,
    private readonly instances: StoryInstanceRepository,
    private readonly snapshots: SnapshotRepository,
  ) {}

  /** 导入并锁定剧本图；结构/引用校验通过才持久化。 */
  async publishGraph(raw: unknown): Promise<StoryGraph> {
    const graph = storyGraphSchema.parse(raw) as StoryGraph;
    this.validator.validate(graph);

    const existing = await this.scripts.get(graph.scriptId, graph.version);
    if (existing) {
      // PG jsonb 会规范化键顺序/空白，不能用 JSON.stringify 文本比较；按数据结构深比较。
      if (!isDeepStrictEqual(existing, graph)) {
        throw new StoryEngineError(`剧本版本 ${graph.scriptId}@${graph.version} 已锁定且内容不一致，禁止修改`);
      }
      return existing; // 幂等：同内容重复发布直接返回
    }
    if (!graph.locked) {
      throw new StoryEngineError('发布的剧本图必须 locked=true（版本锁定）');
    }
    await this.scripts.save(graph);
    return graph;
  }

  async startInstance(input: {
    userId: string;
    scriptId: string;
    version: string;
    entryNodeId: string;
    characterIds: string[];
  }): Promise<StoryInstanceRecord> {
    const graph = await this.requireGraph(input.scriptId, input.version);
    if (!graph.nodes.some((n) => n.nodeId === input.entryNodeId)) {
      throw new StoryEngineError(`入口节点 ${input.entryNodeId} 不存在`);
    }
    const instance: StoryInstanceRecord = {
      instanceId: randomUUID(),
      userId: input.userId,
      scriptId: input.scriptId,
      version: input.version,
      currentNode: input.entryNodeId,
      facts: {},
      relations: {},
      characterIds: input.characterIds,
    };
    await this.instances.save(instance);
    await this.snapshot(instance, 'instance_started');
    return instance;
  }

  /** 用户在当前节点做选择，推进剧情并返回新快照。 */
  async choose(instanceId: string, choiceId: string): Promise<StorySnapshotData> {
    const instance = await this.instances.get(instanceId);
    if (!instance) throw new StoryEngineError('故事实例不存在');
    const graph = await this.requireGraph(instance.scriptId, instance.version);
    const node = graph.nodes.find((n) => n.nodeId === instance.currentNode);
    if (!node) throw new StoryEngineError('当前节点缺失，剧本数据不一致');

    const choice = node.choices.find((c) => c.choiceId === choiceId);
    if (!choice) throw new StoryEngineError(`选项 ${choiceId} 不属于当前节点 ${node.nodeId}`);

    const target = graph.nodes.find((n) => n.nodeId === choice.to)!;
    // 应用 stateDelta 后再校验目标进入条件
    const nextFacts: StoryState = { ...instance.facts, ...choice.stateDelta };
    if (!this.validator.evaluateConditions(target.entryConditions, nextFacts)) {
      throw new StoryEngineError(`进入条件不满足，无法到达节点 ${target.nodeId}`);
    }

    instance.facts = nextFacts;
    instance.currentNode = target.nodeId;
    await this.instances.save(instance);
    return this.snapshot(instance, `choice:${choiceId}`);
  }

  async history(instanceId: string): Promise<StorySnapshotData[]> {
    return this.snapshots.listByInstance(instanceId);
  }

  async getGraph(scriptId: string, version: string): Promise<StoryGraph> {
    return this.requireGraph(scriptId, version);
  }

  private async requireGraph(scriptId: string, version: string): Promise<StoryGraph> {
    const graph = await this.scripts.get(scriptId, version);
    if (!graph) throw new StoryEngineError(`剧本 ${scriptId}@${version} 未发布`);
    return graph;
  }

  private async snapshot(instance: StoryInstanceRecord, reason: string): Promise<StorySnapshotData> {
    const snap: StorySnapshotData = {
      snapshotId: randomUUID(),
      instanceId: instance.instanceId,
      nodeId: instance.currentNode,
      facts: structuredClone(instance.facts),
      relations: structuredClone(instance.relations),
      characterIds: [...instance.characterIds],
      scriptVersion: instance.version,
      createdAt: new Date().toISOString(),
    };
    await this.snapshots.save(snap);
    return snap;
  }
}
