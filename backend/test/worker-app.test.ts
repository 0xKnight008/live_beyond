import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createApp, getContainer, resetContainerCacheForTests } from '../worker/app';
import { runMaintenanceTick } from '../worker/maintenance';
import type { WorkerEnv } from '../worker/app';

const graph = JSON.parse(
  readFileSync(join(__dirname, '../../contracts/story-graph.the-gilded-age.json'), 'utf8'),
);

function memoryEnv(extra: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    PERSISTENCE: 'memory',
    NODE_ENV: 'test',
    DEFAULT_LOCALE: 'en-US',
    INTERNAL_API_TOKEN: 'unit-internal-token',
    ALLOWED_ORIGINS: 'https://livebeyond.io,http://localhost:5173',
    ...extra,
  };
}

test('Worker: health、CORS 与剧本核心链路可在 Hono fetch 中运行', async () => {
  resetContainerCacheForTests();
  const app = createApp();
  const env = memoryEnv();

  const health = await app.request('/health', {}, env);
  assert.equal(health.status, 200);
  const healthBody: any = await health.json();
  assert.equal(healthBody.runtime, 'cloudflare-workers');
  assert.equal(healthBody.persistence, 'memory');

  const preflight = await app.request(
    '/story/graphs',
    { method: 'OPTIONS', headers: { Origin: 'https://livebeyond.io' } },
    env,
  );
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://livebeyond.io');

  const published = await app.request(
    '/story/graphs',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': 'unit-internal-token' },
      body: JSON.stringify(graph),
    },
    env,
  );
  assert.equal(published.status, 201);
  const publishedBody: any = await published.json();
  assert.equal(publishedBody.locked, true);

  const started = await app.request(
    '/story/instances',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': 'unit-internal-token' },
      body: JSON.stringify({
        userId: 'worker-u1',
        scriptId: graph.scriptId,
        version: graph.version,
        entryNodeId: 'laura-hawkins-01',
        characterIds: ['laura-hawkins'],
      }),
    },
    env,
  );
  assert.equal(started.status, 201);
  const instance: any = await started.json();

  const chosen = await app.request(
    `/story/instances/${instance.instanceId}/choose`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': 'unit-internal-token' },
      body: JSON.stringify({ choiceId: 'laura-hawkins-01-a' }),
    },
    env,
  );
  assert.equal(chosen.status, 200);
  const snapshot: any = await chosen.json();
  assert.equal(snapshot.nodeId, 'laura-hawkins-02');
  assert.equal(snapshot.facts.branch, 'A');
  assert.equal(snapshot.facts.last_choice, 'laura-hawkins-01-a');
});

test('Worker: 内部运维端点缺少 token 配置时 fail-closed，错误 token 返回 401', async () => {
  resetContainerCacheForTests();
  const app = createApp();

  const disabled = await app.request(
    '/queue/drain',
    { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-token': 'unit-internal-token' }, body: '{}' },
    memoryEnv({ INTERNAL_API_TOKEN: undefined }),
  );
  assert.equal(disabled.status, 503);

  const unauthorized = await app.request(
    '/queue/drain',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': 'wrong' },
      body: '{}',
    },
    memoryEnv(),
  );
  assert.equal(unauthorized.status, 401);

  const authorized = await app.request(
    '/queue/drain',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-token': 'unit-internal-token' },
      body: '{}',
    },
    memoryEnv(),
  );
  assert.equal(authorized.status, 200);
});

test('Worker Cron: 同一 UTC 日重复 tick 不重复入队日级维护任务', async () => {
  resetContainerCacheForTests();
  const env = memoryEnv();
  const container = await getContainer(env);
  const now = new Date('2026-12-29T10:00:00.000Z');

  await runMaintenanceTick(container, { now });
  await runMaintenanceTick(container, { now: new Date('2026-12-29T10:03:00.000Z') });

  const jobs = await container.services.queue.getJobs();
  const countByName = (name: string) => jobs.filter((j) => j.name === name).length;
  assert.equal(countByName('sweep-expiry'), 1);
  assert.equal(countByName('reconcile'), 1);
  assert.equal(countByName('expiry-reminder'), 1);
});
