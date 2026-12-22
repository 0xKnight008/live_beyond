/**
 * PgQueue 应用层状态机测试（M5）。
 *
 * 沙箱无真实 PostgreSQL：用 MiniPg 精确复现 queue_jobs 的 SQL 语义
 * （SKIP LOCKED 领取排他、租约回收、指数退避 available_at、死信、dedupe 幂等），
 * 验证 PgQueue 的控制流。真实数据库的行锁/并发隔离需在 staging 用真 PG 复核
 * （见 docs/M5-实现说明.md 的环境验证清单）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PgQueue } from '../src/infra/postgres/pg.queue';
import { QueueJob } from '../src/queue/message-queue.interface';

interface MiniRow extends Record<string, unknown> {
  id: string;
  name: string;
  data_json: unknown;
  status: string;
  attempts_made: number;
  max_attempts: number;
  dedupe_key: string | null;
  last_error: string | null;
  claimed_by: string | null;
  lease_expires_at: Date | null;
  available_at: Date;
  created_at: Date;
  updated_at: Date;
}

/** 最小内存 PG：仅实现 PgQueue 实际使用的 SQL 文本模式。 */
class MiniPg {
  rows: MiniRow[] = [];
  constructor(private readonly workerId = 'w1') {}

  async withTx<T>(fn: (tx: this) => Promise<T>): Promise<T> {
    return fn(this); // 单连接测试：事务即顺序执行
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async query(text: string, params: unknown[] = []): Promise<any> {
    // add：INSERT ... ON CONFLICT (name, dedupe_key)
    if (text.includes('ON CONFLICT (name, dedupe_key)')) {
      const [name, dataJson, maxAttempts, dedupeKey] = params as [
        string,
        string,
        number,
        string | null,
      ];
      if (dedupeKey && this.rows.some((r) => r.name === name && r.dedupe_key === dedupeKey)) {
        return { rows: [], rowCount: 0 };
      }
      const row = this.newRow(name, JSON.parse(dataJson), maxAttempts, dedupeKey);
      this.rows.push(row);
      return { rows: [row], rowCount: 1 };
    }
    // add 冲突后 SELECT 既有
    if (text.includes('SELECT * FROM queue_jobs WHERE name = $1 AND dedupe_key = $2')) {
      const [name, key] = params as [string, string];
      const found = this.rows.filter((r) => r.name === name && r.dedupe_key === key);
      return { rows: found, rowCount: found.length };
    }
    // add 兜底 INSERT
    if (text.includes('INSERT INTO queue_jobs (id, name, data_json, max_attempts)')) {
      const [name, dataJson, maxAttempts] = params as [string, string, number];
      const row = this.newRow(name, JSON.parse(dataJson), maxAttempts, null);
      this.rows.push(row);
      return { rows: [row], rowCount: 1 };
    }
    // drain：CTE 领取（SKIP LOCKED 语义：本轮选出的行即被该 worker 独占）
    if (text.includes('WITH picked')) {
      const [name, limit, , leaseMs] = params as [string | null, number, string, number];
      const now = Date.now();
      const picked = this.rows
        .filter(
          (r) =>
            (name === null || r.name === name) &&
            ((['waiting', 'failed'].includes(r.status) && r.available_at.getTime() <= now) ||
              (r.status === 'active' && r.lease_expires_at !== null && r.lease_expires_at.getTime() < now)),
        )
        .sort((a, b) => a.created_at.getTime() - b.created_at.getTime())
        .slice(0, limit);
      for (const r of picked) {
        r.status = 'active';
        r.attempts_made += 1;
        r.claimed_by = this.workerId;
        r.lease_expires_at = new Date(now + leaseMs);
        r.updated_at = new Date(now);
      }
      return { rows: picked.map((r) => ({ ...r })), rowCount: picked.length };
    }
    // markCompleted
    if (text.includes("status='completed'")) {
      const [id] = params as [string];
      const r = this.rows.find((x) => x.id === id);
      if (r) {
        r.status = 'completed';
        r.last_error = null;
        r.claimed_by = null;
        r.lease_expires_at = null;
      }
      return { rows: [], rowCount: 1 };
    }
    // markFailure
    if (text.includes('attempts_made=$2')) {
      const [id, attempts, status, error, backoffMs] = params as [
        string,
        number,
        string,
        string,
        number,
      ];
      const r = this.rows.find((x) => x.id === id);
      if (r) {
        r.attempts_made = attempts;
        r.status = status;
        r.last_error = error;
        r.available_at = new Date(Date.now() + backoffMs);
        r.claimed_by = null;
        r.lease_expires_at = null;
      }
      return { rows: [], rowCount: 1 };
    }
    // getJobs
    if (text.includes('WHERE name=$1')) {
      const [name] = params as [string];
      const rows = this.rows.filter((r) => r.name === name);
      return { rows, rowCount: rows.length };
    }
    // getDeadLetters
    if (text.includes("status='dead'")) {
      const rows = this.rows.filter((r) => r.status === 'dead');
      return { rows, rowCount: rows.length };
    }
    // getJobs all
    const all = [...this.rows];
    return { rows: all, rowCount: all.length };
  }

  private newRow(name: string, data: unknown, maxAttempts: number, dedupeKey: string | null): MiniRow {
    const now = new Date();
    return {
      id: randomUUID(),
      name,
      data_json: data,
      status: 'waiting',
      attempts_made: 0,
      max_attempts: maxAttempts,
      dedupe_key: dedupeKey,
      last_error: null,
      claimed_by: null,
      lease_expires_at: null,
      available_at: now,
      created_at: now,
      updated_at: now,
    };
  }
}

function queue(db: MiniPg, opts = {}) {
  return new PgQueue(db as never, { workerId: 'w1', backoffBaseMs: 1, leaseMs: 60_000, ...opts });
}

test('PgQueue：成功路径 waiting→active→completed', async () => {
  const db = new MiniPg();
  const q = queue(db);
  let ran = 0;
  q.process('demo', async () => {
    ran += 1;
  });
  await q.add('demo', { x: 1 });
  await q.drain('demo');
  assert.equal(ran, 1);
  const jobs = await q.getJobs('demo');
  assert.equal(jobs[0].status, 'completed');
  assert.equal(jobs[0].attemptsMade, 1);
  assert.equal((await q.getDeadLetters()).length, 0);
});

test('PgQueue：失败重试指数退避，超 maxAttempts 进死信', async () => {
  const db = new MiniPg();
  const q = queue(db);
  let attempts = 0;
  q.process('flaky', async () => {
    attempts += 1;
    throw new Error('boom');
  });
  await q.add('flaky', {}, { maxAttempts: 3 });

  await q.drain('flaky'); // 第 1 次失败 → failed，available_at 推后
  let j = (await q.getJobs('flaky'))[0] as QueueJob;
  assert.equal(j.status, 'failed');
  assert.equal(j.attemptsMade, 1);

  // 退避未到不可领取：手动把 available_at 调回以模拟时间流逝
  db.rows[0].available_at = new Date(0);
  await q.drain('flaky'); // 第 2 次
  db.rows[0].available_at = new Date(0);
  await q.drain('flaky'); // 第 3 次 → dead
  j = (await q.getJobs('flaky'))[0] as QueueJob;
  assert.equal(attempts, 3);
  assert.equal(j.status, 'dead');
  assert.equal(j.lastError, 'boom');
  assert.equal((await q.getDeadLetters()).length, 1);
});

test('PgQueue：dedupeKey 幂等入队，不产生第二条作业', async () => {
  const db = new MiniPg();
  const q = queue(db);
  const a = await q.add('email', { id: 1 }, { dedupeKey: 'job-1:t7' });
  const b = await q.add('email', { id: 2 }, { dedupeKey: 'job-1:t7' });
  assert.equal(a.id, b.id);
  assert.equal((await q.getJobs('email')).length, 1);
});

test('PgQueue：租约过期的 active 作业可被回收重领（进程崩溃恢复）', async () => {
  const db = new MiniPg();
  const q = queue(db);
  // 预置一条卡死的 active 作业，租约已过期
  const stale: MiniRow = {
    id: randomUUID(),
    name: 'stuck',
    data_json: {},
    status: 'active',
    attempts_made: 1,
    max_attempts: 3,
    dedupe_key: null,
    last_error: null,
    claimed_by: 'dead-worker',
    lease_expires_at: new Date(Date.now() - 1000),
    available_at: new Date(),
    created_at: new Date(Date.now() - 5000),
    updated_at: new Date(Date.now() - 5000),
  };
  db.rows.push(stale);
  let ranBy: string | undefined;
  q.process('stuck', async () => {
    ranBy = 'w1';
  });
  await q.drain('stuck');
  assert.equal(ranBy, 'w1'); // 被存活 worker 回收执行
  assert.equal((await q.getJobs('stuck'))[0].status, 'completed');
});

test('PgQueue：无处理器的作业保留 active，不误判完成', async () => {
  const db = new MiniPg();
  const q = queue(db);
  await q.add('no-handler', {});
  await q.drain('no-handler');
  const j = (await q.getJobs('no-handler'))[0] as QueueJob;
  assert.equal(j.status, 'active');
});
