/**
 * CI production smoke for https://api.livebeyond.io.
 * Required env when LIVEBEYOND_RUN_PROD_SMOKE=true:
 *   INTERNAL_API_TOKEN, DATABASE_URL
 * Optional:
 *   LIVEBEYOND_API_BASE (default https://api.livebeyond.io)
 *   STORY_GRAPH_PATH (default ../contracts/story-graph.the-gilded-age.json)
 *
 * The script never prints tokens or connection strings.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(here, '..');
const repoRoot = path.resolve(backendDir, '..');
const base = process.env.LIVEBEYOND_API_BASE || 'https://api.livebeyond.io';
const internalToken = process.env.INTERNAL_API_TOKEN;
const databaseUrl = process.env.DATABASE_URL;
const graphPath = process.env.STORY_GRAPH_PATH || path.join(repoRoot, 'contracts', 'story-graph.the-gilded-age.json');

if (!internalToken) throw new Error('INTERNAL_API_TOKEN is required for production smoke');
if (!databaseUrl) throw new Error('DATABASE_URL is required for database assertions');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(label, pathname, options = {}, expectedStatus = 200) {
  let lastError;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    try {
      const res = await fetch(`${base}${pathname}`, {
        ...options,
        headers: {
          // Cloudflare error 1010 blocks default non-browser user agents.
          'user-agent': 'LiveBeyond-GitHub-Actions/1.0 (+https://github.com/0xKnight008/live_beyond)',
          ...(options.body ? { 'content-type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
      });
      const text = await res.text();
      let body;
      try { body = text ? JSON.parse(text) : null; } catch { body = text; }
      if ([408, 429, 500, 502, 503, 522, 523, 524].includes(res.status) && attempt < 5) {
        lastError = new Error(`${label}: transient HTTP ${res.status}`);
        await sleep(attempt * 3000);
        continue;
      }
      assert.equal(res.status, expectedStatus, `${label}: expected ${expectedStatus}, got ${res.status}: ${text.slice(0, 500)}`);
      return body;
    } catch (error) {
      lastError = error;
      if (attempt >= 5) throw error;
      await sleep(attempt * 3000);
    }
  }
  throw lastError;
}

function pgClient() {
  const url = new URL(databaseUrl);
  url.searchParams.delete('sslmode');
  return new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: false } });
}

const summary = {};
const email = `ci-smoke-${Date.now()}@example.com`;
summary.email = email;

const health = await request('health', '/health');
assert.equal(health.status, 'ok');
assert.equal(health.runtime, 'cloudflare-workers');
assert.equal(health.persistence, 'pg');
summary.health = { runtime: health.runtime, persistence: health.persistence };

await request('queue without token', '/queue/drain', { method: 'POST', body: '{}' }, 401);
await request('queue with bad token', '/queue/drain', {
  method: 'POST',
  headers: { 'x-internal-token': 'wrong-token' },
  body: '{}',
}, 401);
summary.auth = '401-without-and-with-wrong-token';

const register = await request('register', '/iam/register', {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
  body: JSON.stringify({ email, displayName: 'CI Smoke' }),
}, 201);
assert.ok(register.userId);
summary.userId = register.userId;

const db = pgClient();
await db.connect();
let token;
try {
  const result = await db.query(
    `select v.token
       from email_verifications v
       join users u on u.user_id = v.user_id
      where u.email = $1
      order by v.created_at desc
      limit 1`,
    [email],
  );
  assert.equal(result.rowCount, 1, 'email verification token should exist');
  token = result.rows[0].token;
} finally {
  await db.end();
}

const verified = await request('verify email', `/iam/verify-email/${token}`, {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
  body: '{}',
}, 200);
assert.equal(verified.emailVerified, true);

const graph = JSON.parse(await fs.readFile(graphPath, 'utf8'));
const graphResponse = await request('publish graph', '/story/graphs', {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
  body: JSON.stringify(graph),
}, 201);
assert.equal(graphResponse.scriptId, 'the-gilded-age');
assert.equal(graphResponse.version, 'v1.0.0');
assert.equal(graphResponse.locked, true);
summary.graph = `${graphResponse.scriptId}@${graphResponse.version}`;

const instance = await request('create instance', '/story/instances', {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
  body: JSON.stringify({
    userId: register.userId,
    scriptId: 'the-gilded-age',
    version: 'v1.0.0',
    entryNodeId: 'laura-hawkins-01',
    characterIds: ['laura-hawkins'],
  }),
}, 201);
assert.ok(instance.instanceId);
summary.instanceId = instance.instanceId;

const choose = await request('choose branch', `/story/instances/${instance.instanceId}/choose`, {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
  body: JSON.stringify({ choiceId: 'laura-hawkins-01-a' }),
});
assert.equal(choose.nodeId, 'laura-hawkins-02');
assert.equal(choose.facts.branch, 'A');
assert.equal(choose.facts.last_choice, 'laura-hawkins-01-a');

const history = await request('history', `/story/instances/${instance.instanceId}/history`, {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
  body: '{}',
});
assert.deepEqual(history.map((item) => item.nodeId), ['laura-hawkins-01', 'laura-hawkins-02']);
summary.story = ['laura-hawkins-01', 'laura-hawkins-02'];

const queue = await request('queue drain', '/queue/drain', {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
  body: '{}',
});
assert.equal(queue.deadLetters, 0);
summary.queue = { jobs: queue.jobs?.length ?? 0, deadLetters: queue.deadLetters };

const cron = await request('cron tick', '/cron/tick', {
  method: 'POST',
  headers: { 'x-internal-token': internalToken },
});
assert.equal(cron.ok, true);
assert.equal(cron.drained, true);
summary.cronDay = cron.day;

const verifyDb = pgClient();
await verifyDb.connect();
try {
  const user = await verifyDb.query('select email_verified from users where user_id=$1', [register.userId]);
  assert.equal(user.rows[0].email_verified, true);

  const current = await verifyDb.query('select current_node from story_instances where instance_id=$1', [instance.instanceId]);
  assert.equal(current.rows[0].current_node, 'laura-hawkins-02');

  const snapshots = await verifyDb.query(
    `select node_id, facts->>'branch' as branch
       from story_snapshots
      where instance_id=$1
      order by created_at`,
    [instance.instanceId],
  );
  assert.deepEqual(snapshots.rows.map((row) => [row.node_id, row.branch]), [
    ['laura-hawkins-01', null],
    ['laura-hawkins-02', 'A'],
  ]);

  const jobs = await verifyDb.query(
    `select name, status, dedupe_key
       from queue_jobs
      where dedupe_key like '%' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD') || '%'`,
  );
  for (const key of ['expiry-reminder-scan', 'reconcile', 'sweep-expired']) {
    assert.ok(
      jobs.rows.some((job) => job.dedupe_key.includes(key) && job.status === 'completed'),
      `missing completed daily job: ${key}`,
    );
  }
  summary.db = {
    emailVerified: true,
    currentNode: 'laura-hawkins-02',
    snapshots: snapshots.rowCount,
    dailyJobs: jobs.rowCount,
  };
} finally {
  await verifyDb.end();
}

console.log(JSON.stringify({ ok: true, base, ...summary }, null, 2));
