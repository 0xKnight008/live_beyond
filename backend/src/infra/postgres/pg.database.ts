/**
 * PostgreSQL 数据访问基座（M5）。
 *
 * 设计原则：
 *  - 只有 infra 层 import 'pg'，领域/模块层继续零运行时依赖、只面向仓储接口；
 *  - 仓储接收 PgExecutor（Pool 或 PoolClient 均可），从而能被 withTx 包进同一事务；
 *  - 连接池由组合根创建一次，应用关停时在生命周期钩子内只 close 一次；
 *  - 不打印连接串/密码；DATABASE_URL 仅从环境变量读取。
 */
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

/** 可执行 SQL 的最小接口：Pool 与 PoolClient 都满足。 */
export interface PgExecutor {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<R>>;
}

export interface PgPoolOptions {
  connectionString?: string;
  /** 测试/多实例可调小；默认沿用 pg 池策略。 */
  max?: number;
  /** 慢查询与连接日志开关，默认关，避免噪声与信息泄露。 */
  applicationName?: string;
}

/** 包装 Pool，统一事务边界与优雅关停。 */
export class PgDatabase {
  readonly pool: Pool;
  private closed = false;

  constructor(options: PgPoolOptions = {}) {
    this.pool = new Pool({
      connectionString: options.connectionString ?? process.env.DATABASE_URL,
      max: options.max,
      application_name: options.applicationName ?? 'interactive-film-backend',
      // 数值列不自动转 string：金额我们在映射层显式 Number()，这里保持 pg 默认即可
    });
    // 连接级错误不能让进程崩溃；记录但不泄露凭据
    this.pool.on('error', (err) => {
      // 生产接 logger；此处落到 stderr，不含连接串
      // eslint-disable-next-line no-console
      console.error('[pg] idle client error:', err.name, err.message);
    });
  }

  /** 直接查询（自动取还连接）。 */
  query<R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
    return this.pool.query<R>(text, params);
  }

  /**
   * 事务模板：BEGIN → 执行回调（注入同一 client）→ COMMIT；异常 ROLLBACK 并抛出。
   * 仓储把 client 作为 PgExecutor 传入即可保证多写操作原子性（如额度两阶段）。
   */
  async withTx<T>(fn: (tx: PgExecutor) => Promise<T>): Promise<T> {
    const client: PoolClient = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /** 健康检查：连接可用性 + 版本。 */
  async ping(): Promise<{ ok: boolean; now: string }> {
    const r = await this.pool.query<{ now: string }>('SELECT now()::text AS now');
    return { ok: true, now: r.rows[0].now };
  }

  /** 优雅关停：只执行一次，等待在途查询结束后关闭连接池。 */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.pool.end();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}

/** 统一把 pg 返回的 numeric/bigint 列安全转 number。 */
export function toNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** jsonb 列安全解析（pg 默认已 parse 为对象，这里兜底字符串情况）。 */
export function parseJsonb<T>(v: unknown, fallback: T): T {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

/** timestamptz → ISO 字符串（对齐内存仓储的时间字段约定）。 */
export function toIso(v: unknown): string | undefined {
  if (!v) return undefined;
  if (v instanceof Date) return v.toISOString();
  return String(v);
}
