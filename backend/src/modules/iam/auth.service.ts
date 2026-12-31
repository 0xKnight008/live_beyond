import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DEFAULT_LOCALE, Locale } from '../../domain/enums';
import {
  EmailTokenRepository,
  UserRecord,
  UserRepository,
} from './iam.service';

export interface AuthSession {
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
}

export interface SessionRepository {
  save(session: AuthSession): Promise<void>;
  find(tokenHash: string): Promise<AuthSession | null>;
  delete(tokenHash: string): Promise<void>;
}

export class InMemorySessionRepository implements SessionRepository {
  private readonly sessions = new Map<string, AuthSession>();
  async save(session: AuthSession) { this.sessions.set(session.tokenHash, session); }
  async find(tokenHash: string) { return this.sessions.get(tokenHash) ?? null; }
  async delete(tokenHash: string) { this.sessions.delete(tokenHash); }
}

export type MagicLinkMailer = (input: {
  email: string;
  url: string;
  locale: Locale;
}) => Promise<void>;

export class AuthError extends Error {}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/** Passwordless account flow. Only session hashes are persisted, never bearer tokens. */
export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly tokens: EmailTokenRepository,
    private readonly sessions: SessionRepository,
    private readonly mailer: MagicLinkMailer,
    private readonly magicLinkBaseUrl: string,
    private readonly sessionTtlMs = 30 * 86400e3,
    private readonly magicLinkTtlMs = 15 * 60e3,
  ) {}

  async requestMagicLink(input: { email: string; locale?: Locale }): Promise<{ verifyToken: string }> {
    const email = input.email.trim().toLowerCase();
    if (!validEmail(email)) throw new AuthError('Enter a valid email address.');
    const locale = input.locale ?? DEFAULT_LOCALE;
    let user = await this.users.findByEmail(email);
    if (!user) {
      user = {
        userId: randomUUID(), email, emailVerified: false, locale,
        createdAt: new Date().toISOString(),
      };
      await this.users.save(user);
    }
    const verifyToken = randomBytes(32).toString('base64url');
    await this.tokens.save({
      token: verifyToken,
      userId: user.userId,
      purpose: 'signup',
      expiresAt: Date.now() + this.magicLinkTtlMs,
    });
    const url = `${this.magicLinkBaseUrl}?token=${encodeURIComponent(verifyToken)}`;
    await this.mailer({ email, url, locale });
    return { verifyToken };
  }

  async verifyMagicLink(token: string): Promise<{ user: UserRecord; sessionToken: string; expiresAt: string }> {
    const record = await this.tokens.find(token);
    if (!record || record.consumedAt || record.expiresAt <= Date.now()) {
      throw new AuthError('This sign-in link is invalid or has expired. Request a new one.');
    }
    const existing = await this.users.findById(record.userId);
    if (!existing) throw new AuthError('Account not found.');
    const user: UserRecord = { ...existing, emailVerified: true };
    const sessionToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.sessionTtlMs).toISOString();
    await this.users.save(user);
    await this.tokens.markConsumed(token, new Date().toISOString());
    await this.sessions.save({
      tokenHash: hashToken(sessionToken), userId: user.userId,
      expiresAt, createdAt: new Date().toISOString(),
    });
    return { user, sessionToken, expiresAt };
  }

  async resolve(sessionToken: string | undefined): Promise<UserRecord | null> {
    if (!sessionToken) return null;
    const tokenHash = hashToken(sessionToken);
    const session = await this.sessions.find(tokenHash);
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      await this.sessions.delete(tokenHash);
      return null;
    }
    return this.users.findById(session.userId);
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (sessionToken) await this.sessions.delete(hashToken(sessionToken));
  }
}
