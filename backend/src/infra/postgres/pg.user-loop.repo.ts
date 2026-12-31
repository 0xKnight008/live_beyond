import type { PgExecutor } from './pg.database';
import { toIso } from './pg.database';
import type { AuthSession, SessionRepository } from '../../modules/iam/auth.service';
import type {
  BillingCustomer,
  CharacterSelection,
  UserLoopRepository,
} from '../../modules/user-loop/user-loop.service';

interface SessionRow {
  token_hash: string;
  user_id: string;
  expires_at: Date | string;
  created_at: Date | string;
}

interface SelectionRow {
  user_id: string;
  script_id: string;
  character_id: string;
  updated_at: Date | string;
}

export class PgSessionRepository implements SessionRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(session: AuthSession): Promise<void> {
    await this.db.query(
      `INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
      [session.tokenHash, session.userId, session.expiresAt, session.createdAt],
    );
  }

  async find(tokenHash: string): Promise<AuthSession | null> {
    const result = await this.db.query<SessionRow>(
      'SELECT * FROM auth_sessions WHERE token_hash = $1',
      [tokenHash],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0];
    return {
      tokenHash: row.token_hash,
      userId: row.user_id,
      expiresAt: toIso(row.expires_at)!,
      createdAt: toIso(row.created_at)!,
    };
  }

  async delete(tokenHash: string): Promise<void> {
    await this.db.query('DELETE FROM auth_sessions WHERE token_hash = $1', [tokenHash]);
  }
}

export class PgUserLoopRepository implements UserLoopRepository {
  constructor(private readonly db: PgExecutor) {}

  async getSelection(userId: string, scriptId: string): Promise<CharacterSelection | null> {
    const result = await this.db.query<SelectionRow>(
      'SELECT * FROM user_character_selections WHERE user_id = $1 AND script_id = $2',
      [userId, scriptId],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0];
    return {
      userId: row.user_id,
      scriptId: row.script_id,
      characterId: row.character_id as CharacterSelection['characterId'],
      updatedAt: toIso(row.updated_at)!,
    };
  }

  async saveSelection(selection: CharacterSelection): Promise<void> {
    await this.db.query(
      `INSERT INTO user_character_selections (user_id, script_id, character_id, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, script_id) DO UPDATE SET
         character_id = EXCLUDED.character_id,
         updated_at = EXCLUDED.updated_at`,
      [selection.userId, selection.scriptId, selection.characterId, selection.updatedAt],
    );
  }

  async getFreeTrialJob(userId: string): Promise<string | null> {
    const result = await this.db.query<{ job_id: string }>(
      'SELECT job_id FROM user_free_episodes WHERE user_id = $1',
      [userId],
    );
    return result.rowCount ? result.rows[0].job_id : null;
  }

  async reserveFreeTrial(userId: string, jobId: string): Promise<void> {
    await this.db.query(
      `INSERT INTO user_free_episodes (user_id, job_id) VALUES ($1, $2)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId, jobId],
    );
  }

  async findCustomer(userId: string): Promise<BillingCustomer | null> {
    const result = await this.db.query<{ user_id: string; customer_id: string; created_at: Date | string }>(
      'SELECT * FROM billing_customers WHERE user_id = $1',
      [userId],
    );
    if (!result.rowCount) return null;
    const row = result.rows[0];
    return { userId: row.user_id, customerId: row.customer_id, createdAt: toIso(row.created_at)! };
  }

  async saveCustomer(customer: BillingCustomer): Promise<void> {
    await this.db.query(
      `INSERT INTO billing_customers (user_id, customer_id, created_at) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET customer_id = EXCLUDED.customer_id`,
      [customer.userId, customer.customerId, customer.createdAt],
    );
  }
}
