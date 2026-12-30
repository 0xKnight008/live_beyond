/**
 * IAM 与 Story 的 PostgreSQL 仓储（P1/P2 持久化补全）。
 *
 * 说明：
 *  - users.email 是 citext，参数按文本传入后由 PG 隐式转换；
 *  - story_instances 表只持久化实例索引字段，facts/relations/character_ids
 *    已设计在不可变 story_snapshots 中，读取实例时从最新快照重建；
 *  - 不修改原始 SQL；所有写入均使用参数化查询。
 */
import type { PgExecutor } from './pg.database';
import type {
  EmailTokenRecord,
  EmailTokenRepository,
  UserRecord,
  UserRepository,
} from '../../modules/iam/iam.service';
import type {
  ScriptRepository,
  SnapshotRepository,
  StoryInstanceRecord,
  StoryInstanceRepository,
} from '../../modules/story/story.repositories';
import type { StoryGraph, StorySnapshotData } from '../../modules/story/story-graph.types';

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return new Date(value).toISOString();
  return new Date().toISOString();
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

interface UserRow {
  user_id: string;
  email: string;
  email_verified: boolean;
  display_name: string | null;
  locale: UserRecord['locale'];
  created_at: Date | string;
}

interface EmailTokenRow {
  token: string;
  user_id: string;
  purpose: EmailTokenRecord['purpose'];
  expires_at: Date | string;
  consumed_at: Date | string | null;
}

interface ScriptRow {
  script_id: string;
  version: string;
  graph_json: StoryGraph;
}

interface InstanceRow {
  instance_id: string;
  user_id: string;
  script_id: string;
  version: string;
  current_node: string;
  facts: Record<string, unknown> | null;
  relations: Record<string, unknown> | null;
  character_ids: string[] | null;
}

interface SnapshotRow {
  snapshot_id: string;
  instance_id: string;
  node_id: string;
  facts: Record<string, unknown>;
  relations: Record<string, unknown>;
  character_ids: string[];
  script_version: string;
  created_at: Date | string;
}

export class PgUserRepository implements UserRepository {
  constructor(private readonly db: PgExecutor) {}

  private map(row: UserRow): UserRecord {
    return {
      userId: row.user_id,
      email: String(row.email).toLowerCase(),
      emailVerified: row.email_verified,
      displayName: row.display_name ?? undefined,
      locale: row.locale,
      createdAt: toIso(row.created_at),
    };
  }

  async findByEmail(email: string): Promise<UserRecord | null> {
    const result = await this.db.query<UserRow>(
      'SELECT * FROM users WHERE email = $1 LIMIT 1',
      [email.toLowerCase()],
    );
    return result.rowCount ? this.map(result.rows[0]) : null;
  }

  async findById(userId: string): Promise<UserRecord | null> {
    const result = await this.db.query<UserRow>('SELECT * FROM users WHERE user_id = $1', [userId]);
    return result.rowCount ? this.map(result.rows[0]) : null;
  }

  async save(user: UserRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO users
        (user_id, email, email_verified, display_name, locale, created_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         email = EXCLUDED.email,
         email_verified = EXCLUDED.email_verified,
         display_name = EXCLUDED.display_name,
         locale = EXCLUDED.locale`,
      [
        user.userId,
        user.email.toLowerCase(),
        user.emailVerified,
        user.displayName ?? null,
        user.locale,
        user.createdAt,
      ],
    );
  }
}

export class PgEmailTokenRepository implements EmailTokenRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(token: EmailTokenRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO email_verifications (token, user_id, purpose, expires_at)
       VALUES ($1, $2, $3, to_timestamp($4 / 1000.0))
       ON CONFLICT (token) DO NOTHING`,
      [token.token, token.userId, token.purpose, token.expiresAt],
    );
  }

  async find(token: string): Promise<EmailTokenRecord | null> {
    const result = await this.db.query<EmailTokenRow>(
      'SELECT * FROM email_verifications WHERE token = $1',
      [token],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0];
    return {
      token: row.token,
      userId: row.user_id,
      purpose: row.purpose,
      expiresAt: new Date(row.expires_at).getTime(),
      consumedAt: row.consumed_at ? toIso(row.consumed_at) : undefined,
    };
  }

  async markConsumed(token: string, at: string): Promise<void> {
    await this.db.query('UPDATE email_verifications SET consumed_at = $2 WHERE token = $1', [
      token,
      at,
    ]);
  }
}

export class PgScriptRepository implements ScriptRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(graph: StoryGraph): Promise<void> {
    await this.db.query(
      `INSERT INTO script_versions (script_id, version, graph_json, locked)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (script_id, version) DO NOTHING`,
      [graph.scriptId, graph.version, JSON.stringify(graph), graph.locked],
    );
  }

  async get(scriptId: string, version: string): Promise<StoryGraph | null> {
    const result = await this.db.query<ScriptRow>(
      'SELECT script_id, version, graph_json FROM script_versions WHERE script_id = $1 AND version = $2',
      [scriptId, version],
    );
    return result.rowCount ? parseJson<StoryGraph>(result.rows[0].graph_json, null as never) : null;
  }

  async listAll(): Promise<StoryGraph[]> {
    const result = await this.db.query<ScriptRow>('SELECT graph_json FROM script_versions ORDER BY created_at');
    return result.rows.map((row) => parseJson<StoryGraph>(row.graph_json, null as never));
  }
}

export class PgStoryInstanceRepository implements StoryInstanceRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(instance: StoryInstanceRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO story_instances (instance_id, user_id, script_id, version, current_node)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (instance_id) DO UPDATE SET current_node = EXCLUDED.current_node`,
      [
        instance.instanceId,
        instance.userId,
        instance.scriptId,
        instance.version,
        instance.currentNode,
      ],
    );
  }

  async get(instanceId: string): Promise<StoryInstanceRecord | null> {
    const result = await this.db.query<InstanceRow>(
      `SELECT
         i.instance_id, i.user_id, i.script_id, i.version, i.current_node,
         s.facts, s.relations, s.character_ids
       FROM story_instances i
       LEFT JOIN LATERAL (
         SELECT facts, relations, character_ids
         FROM story_snapshots
         WHERE instance_id = i.instance_id
         ORDER BY created_at DESC
         LIMIT 1
       ) s ON TRUE
       WHERE i.instance_id = $1`,
      [instanceId],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0];
    return {
      instanceId: row.instance_id,
      userId: row.user_id,
      scriptId: row.script_id,
      version: row.version,
      currentNode: row.current_node,
      facts: parseJson(row.facts, {}),
      relations: parseJson(row.relations, {}),
      characterIds: parseJson(row.character_ids, []),
    };
  }
}

export class PgSnapshotRepository implements SnapshotRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(snapshot: StorySnapshotData): Promise<void> {
    await this.db.query(
      `INSERT INTO story_snapshots
        (snapshot_id, instance_id, node_id, facts, relations, character_ids, script_version, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (snapshot_id) DO NOTHING`,
      [
        snapshot.snapshotId,
        snapshot.instanceId,
        snapshot.nodeId,
        JSON.stringify(snapshot.facts),
        JSON.stringify(snapshot.relations),
        JSON.stringify(snapshot.characterIds),
        snapshot.scriptVersion,
        snapshot.createdAt,
      ],
    );
  }

  async listByInstance(instanceId: string): Promise<StorySnapshotData[]> {
    const result = await this.db.query<SnapshotRow>(
      `SELECT * FROM story_snapshots WHERE instance_id = $1 ORDER BY created_at ASC`,
      [instanceId],
    );
    return result.rows.map((row) => ({
      snapshotId: row.snapshot_id,
      instanceId: row.instance_id,
      nodeId: row.node_id,
      facts: parseJson(row.facts, {}),
      relations: parseJson(row.relations, {}),
      characterIds: parseJson(row.character_ids, []),
      scriptVersion: row.script_version,
      createdAt: toIso(row.created_at),
    }));
  }
}
