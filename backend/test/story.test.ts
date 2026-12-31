import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StoryEngine } from '../src/modules/story/story.engine';
import { StoryGraphValidator, StoryGraphValidationError } from '../src/modules/story/story-graph.validator';
import {
  InMemoryScriptRepository,
  InMemorySnapshotRepository,
  InMemoryStoryInstanceRepository,
} from '../src/modules/story/story.repositories';
import { StoryGraph } from '../src/modules/story/story-graph.types';

function newEngine() {
  return new StoryEngine(
    new InMemoryScriptRepository(),
    new InMemoryStoryInstanceRepository(),
    new InMemorySnapshotRepository(),
  );
}

const graph: StoryGraph = JSON.parse(
  readFileSync(join(__dirname, '../../contracts/story-graph.the-gilded-age.json'), 'utf8'),
);

test('Story: 发布锁定剧本图，重复发布同内容幂等', async () => {
  const engine = newEngine();
  const g1 = await engine.publishGraph(graph);
  assert.equal(g1.locked, true);
  const g2 = await engine.publishGraph(graph); // 幂等
  assert.equal(g2.version, g1.version);
});

test('Story: 拒绝修改已锁定的同版本剧本', async () => {
  const engine = newEngine();
  await engine.publishGraph(graph);
  const tampered = JSON.parse(JSON.stringify(graph));
  tampered.nodes[0].sceneGoal = '被篡改';
  await assert.rejects(() => engine.publishGraph(tampered), /已锁定/);
});

test('Story: A/B 分支在同一后续节点产生不同 Snapshot（M1 核心验收）', async () => {
  const engine = newEngine();
  await engine.publishGraph(graph);

  // 路径 A：Laura 随 Hawkins 夫妇回家。
  const a = await engine.startInstance({
    userId: 'u-a', scriptId: graph.scriptId, version: graph.version,
    entryNodeId: 'laura-hawkins-01', characterIds: ['laura-hawkins'],
  });
  const snapA = await engine.choose(a.instanceId, 'laura-hawkins-01-a');

  // 路径 B：Laura 留下等待亲生父母。
  const b = await engine.startInstance({
    userId: 'u-b', scriptId: graph.scriptId, version: graph.version,
    entryNodeId: 'laura-hawkins-01', characterIds: ['laura-hawkins'],
  });
  const snapB = await engine.choose(b.instanceId, 'laura-hawkins-01-b');

  // 汇合到同一节点，但分支事实与选择历史不同。
  assert.equal(snapA.nodeId, 'laura-hawkins-02');
  assert.equal(snapB.nodeId, 'laura-hawkins-02');
  assert.equal(snapA.facts.branch, 'A');
  assert.equal(snapA.facts.last_choice, 'laura-hawkins-01-a');
  assert.equal(snapA.facts.path, 'laura-hawkins:1:A');
  assert.equal(snapB.facts.branch, 'B');
  assert.equal(snapB.facts.last_choice, 'laura-hawkins-01-b');
  assert.equal(snapB.facts.path, 'laura-hawkins:1:B');
  assert.notDeepEqual(snapA.facts, snapB.facts);

  // 历史快照：起始 + 一次选择 = 2
  const history = await engine.history(a.instanceId);
  assert.equal(history.length, 2);
});

test('Story: 非法选项与不满足进入条件被拒绝', async () => {
  const engine = newEngine();
  await engine.publishGraph(graph);
  const inst = await engine.startInstance({
    userId: 'u', scriptId: graph.scriptId, version: graph.version,
    entryNodeId: 'laura-hawkins-01', characterIds: ['laura-hawkins'],
  });
  await assert.rejects(() => engine.choose(inst.instanceId, 'not_a_choice'), /不属于当前节点/);
  await assert.rejects(() => engine.startInstance({
    userId: 'u', scriptId: graph.scriptId, version: graph.version,
    entryNodeId: 'ghost_node', characterIds: [],
  }), /入口节点/);
});

test('Story: 校验器拦截悬空引用与结构错误', () => {
  const validator = new StoryGraphValidator();
  const bad = JSON.parse(JSON.stringify(graph));
  bad.nodes[0].choices[0].to = 'n_missing';
  assert.throws(() => validator.validate(bad), StoryGraphValidationError);
});
