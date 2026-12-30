/**
 * PostgreSQL 数据访问基座（M5）。
 *
 * 设计原则：
 *  - 只有 infra 层 import 'pg'，领域/模块层继续零运行时依赖、只面向仓储接口；
 *  - 仓储接收 PgExecutor（Pool 或 PoolClient 均可），从而能被 withTx 包进同一事务；
 *  - 连接池由组合根创建一次，应用关停时在生命周期钩子内只 close 一次；
 *  - 不打印连接串/密码；DATABASE_URL 仅从环境变量读取。
 */
import { Client, Pool, PoolClient, QueryResult, QueryResultRow, type PoolConfig } from 'pg';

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
  /**
   * pool：Node 长驻进程默认；client：Workers/Hyperdrive isolate 内每次操作短连接。
   * Hyperdrive 已在边缘侧做连接池，Worker 内保留 idle socket 反而容易被代理关闭后挂起。
   */
  connectionMode?: 'pool' | 'client';
}

/** 包装 Pool，统一事务边界与优雅关停。 */
export class PgDatabase {
  readonly pool: Pool | undefined;
  private readonly connectionString?: string;
  private readonly ssl: PoolConfig['ssl'];
  private readonly connectionMode: 'pool' | 'client';
  private readonly applicationName: string;
  private readonly max?: number;
  private closed = false;

  constructor(options: PgPoolOptions = {}) {
    const rawConnectionString = options.connectionString ?? process.env.DATABASE_URL;
    this.ssl = resolvePgSsl(rawConnectionString);
    this.connectionString = normalizePgConnectionString(rawConnectionString, this.ssl);
    this.connectionMode = options.connectionMode ?? 'pool';
    this.applicationName = options.applicationName ?? 'interactive-film-backend';
    this.max = options.max;

    if (this.connectionMode === 'pool') {
      this.pool = new Pool({
        connectionString: this.connectionString,
        max: this.max,
        application_name: this.applicationName,
        ssl: this.ssl,
        // 数值列不自动转 string：金额我们在映射层显式 Number()，这里保持 pg 默认即可
      });
      // 连接级错误不能让进程崩溃；记录但不泄露凭据
      this.pool.on('error', (err) => {
        // 生产接 logger；此处落到 stderr，不含连接串
        // eslint-disable-next-line no-console
        console.error('[pg] idle client error:', err.name, err.message);
      });
    }
  }

  private async connectClient(): Promise<Client> {
    const client = new Client({
      connectionString: this.connectionString,
      application_name: this.applicationName,
      ssl: this.ssl,
    });
    await client.connect();
    return client;
  }

  /** 直接查询（pool 模式自动取还；client 模式用完即关，适配 Workers/Hyperdrive）。 */
  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<R>> {
    if (this.pool) return this.pool.query<R>(text, params);
    const client = await this.connectClient();
    try {
      return await client.query<R>(text, params);
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  /**
   * 事务模板：BEGIN → 执行回调（注入同一 client）→ COMMIT；异常 ROLLBACK 并抛出。
   * 仓储把 client 作为 PgExecutor 传入即可保证多写操作原子性（如额度两阶段）。
   */
  async withTx<T>(fn: (tx: PgExecutor) => Promise<T>): Promise<T> {
    if (this.pool) {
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

    const client = await this.connectClient();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  /** 健康检查：连接可用性 + 版本。 */
  async ping(): Promise<{ ok: boolean; now: string }> {
    const r = await this.query<{ now: string }>('SELECT now()::text AS now');
    return { ok: true, now: r.rows[0].now };
  }

  /** 优雅关停：pool 模式关闭连接池；client 模式无跨请求连接。 */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.pool) await this.pool.end();
  }

  get isClosed(): boolean {
    return this.closed;
  }
}

/**
 * Supabase 直连/Pooler 与 Hyperdrive 连接均显式要求 TLS。
 * 连接串已声明 sslmode=disable 时尊重显式关闭；verify-full 保持证书校验。
 */
function isSupabaseHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host.endsWith('.supabase.co') ||
    host.endsWith('.supabase.com') ||
    host.includes('.pooler.supabase.com')
  );
}

function resolvePgSsl(connectionString?: string): PoolConfig['ssl'] {
  if (!connectionString) return undefined;
  try {
    const url = new URL(connectionString);
    const sslMode = (url.searchParams.get('sslmode') ?? '').toLowerCase();
    if (sslMode === 'disable') return undefined;
    if (sslMode === 'verify-full' || sslMode === 'verify-ca') {
      return { rejectUnauthorized: true };
    }
    if (sslMode === 'require') return { rejectUnauthorized: false };
    if (isSupabaseHost(url.hostname)) return { rejectUnauthorized: false };
    if (process.env.PGSSL === '1') return { rejectUnauthorized: false };
  } catch {
    // 非标准 URI 交给 pg 按默认规则解析。
  }
  return undefined;
}

/**
 * pg 8.23 会把连接串中的 sslmode=require 按更严格证书语义解析，可能覆盖显式 ssl 配置。
 * 当我们已经显式提供 ssl 对象时，移除连接串里的 sslmode，统一以 PoolConfig.ssl 为准。
 */
function normalizePgConnectionString(
  connectionString: string | undefined,
  ssl: PoolConfig['ssl'],
): string | undefined {
  if (!connectionString || !ssl) return connectionString;
  try {
    const url = new URL(connectionString);
    if (url.searchParams.has('sslmode')) {
      url.searchParams.delete('sslmode');
      return url.toString();
    }
  } catch {
    // 保持原始连接串。
  }
  return connectionString;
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
