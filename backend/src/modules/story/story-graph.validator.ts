import { StoryGraph, StoryState, EntryCondition } from './story-graph.types';

export class StoryGraphValidationError extends Error {
  constructor(public readonly issues: string[]) {
    super(`剧本图校验失败: ${issues.join('; ')}`);
    this.name = 'StoryGraphValidationError';
  }
}

/**
 * 剧本图校验器：zod 负责结构，这里负责跨节点引用完整性与叙事规则。
 * 校验通过才允许锁定版本（locked=true），锁定后不可再改。
 */
export class StoryGraphValidator {
  validate(graph: StoryGraph): void {
    const issues: string[] = [];
    const nodeIds = new Set(graph.nodes.map((n) => n.nodeId));

    // 节点 ID 唯一
    if (nodeIds.size !== graph.nodes.length) {
      issues.push('存在重复的 nodeId');
    }

    for (const node of graph.nodes) {
      // 每个 choice.to 必须指向真实节点
      for (const c of node.choices) {
        if (!nodeIds.has(c.to)) {
          issues.push(`节点 ${node.nodeId} 的选项 ${c.choiceId} 指向不存在的节点 ${c.to}`);
        }
      }
      // choiceId 在节点内唯一
      const choiceIds = node.choices.map((c) => c.choiceId);
      if (new Set(choiceIds).size !== choiceIds.length) {
        issues.push(`节点 ${node.nodeId} 存在重复 choiceId`);
      }
      // 进入条件引用的 fact 与 stateDelta 写入的 fact 做基本健全性提示（非阻断，仅收集明显空值）
      for (const cond of node.entryConditions) {
        if (cond.op !== 'exists' && cond.value === undefined) {
          issues.push(`节点 ${node.nodeId} 条件 ${cond.fact}(${cond.op}) 缺少 value`);
        }
      }
    }

    // mergeNodes 必须存在
    for (const mergeId of graph.mergeNodes ?? []) {
      if (!nodeIds.has(mergeId)) issues.push(`mergeNode ${mergeId} 不存在于节点列表`);
    }

    // 至少存在一个可达回环/续拍节点（首集之外要有续集钩子）
    const hasMultiPath = graph.nodes.some((n) => n.choices.length >= 2);
    if (!hasMultiPath) issues.push('缺少分支节点（至少一个节点需含 2 个以上选项）');

    if (issues.length) throw new StoryGraphValidationError(issues);
  }

  /** 评估进入条件是否满足（用于到达节点前校验）。 */
  evaluateConditions(conditions: EntryCondition[], facts: StoryState): boolean {
    return conditions.every((cond) => {
      const actual = facts[cond.fact];
      switch (cond.op) {
        case 'eq':
          return actual === cond.value;
        case 'neq':
          return actual !== cond.value;
        case 'exists':
          return actual !== undefined && actual !== null;
        case 'gte':
          return Number(actual) >= Number(cond.value);
        case 'lte':
          return Number(actual) <= Number(cond.value);
        default:
          return false;
      }
    });
  }
}
