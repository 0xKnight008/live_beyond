import { randomUUID } from 'node:crypto';
import { Locale, DEFAULT_LOCALE } from '../../domain/enums';

export interface UserRecord {
  userId: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
  locale: Locale;
  createdAt: string;
}

export interface EmailTokenRecord {
  token: string;
  userId: string;
  purpose: 'signup' | 'notification' | 'marketing';
  expiresAt: number;
  consumedAt?: string;
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(userId: string): Promise<UserRecord | null>;
  save(user: UserRecord): Promise<void>;
}
export interface EmailTokenRepository {
  save(token: EmailTokenRecord): Promise<void>;
  find(token: string): Promise<EmailTokenRecord | null>;
  markConsumed(token: string, at: string): Promise<void>;
}

export class InMemoryUserRepository implements UserRepository {
  private byEmail = new Map<string, UserRecord>();
  private byId = new Map<string, UserRecord>();
  async findByEmail(email: string) {
    return this.byEmail.get(email.toLowerCase()) ?? null;
  }
  async findById(userId: string) {
    return this.byId.get(userId) ?? null;
  }
  async save(u: UserRecord) {
    this.byEmail.set(u.email.toLowerCase(), u);
    this.byId.set(u.userId, u);
  }
}
export class InMemoryEmailTokenRepository implements EmailTokenRepository {
  private store = new Map<string, EmailTokenRecord>();
  async save(t: EmailTokenRecord) {
    this.store.set(t.token, t);
  }
  async find(token: string) {
    return this.store.get(token) ?? null;
  }
  async markConsumed(token: string, at: string) {
    const rec = this.store.get(token);
    if (rec) this.store.set(token, { ...rec, consumedAt: at });
  }
}

export class IamError extends Error {}

/**
 * IAM：注册即发验证 token；邮箱验证是领取免费首集与接收成片的前置条件。
 * M1 用内存仓储 + 可注入的邮件发送函数；M3 替换为 PG + 事务邮件服务。
 */
export class IamService {
  constructor(
    private readonly users: UserRepository,
    private readonly tokens: EmailTokenRepository,
    private readonly mailer: (to: string, token: string, locale: Locale) => Promise<void>,
    private readonly tokenTtlMs = 24 * 3600 * 1000,
  ) {}

  async register(input: {
    email: string;
    displayName?: string;
    locale?: Locale;
  }): Promise<{ user: UserRecord; verifyToken: string }> {
    const email = input.email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new IamError('邮箱格式无效');

    const existing = await this.users.findByEmail(email);
    if (existing) throw new IamError('邮箱已注册');

    const user: UserRecord = {
      userId: randomUUID(),
      email,
      emailVerified: false,
      displayName: input.displayName,
      locale: input.locale ?? DEFAULT_LOCALE,
      createdAt: new Date().toISOString(),
    };
    await this.users.save(user);

    const token = randomUUID();
    await this.tokens.save({
      token,
      userId: user.userId,
      purpose: 'signup',
      expiresAt: Date.now() + this.tokenTtlMs,
    });
    await this.mailer(email, token, user.locale);
    return { user, verifyToken: token };
  }

  async verifyEmail(token: string): Promise<UserRecord> {
    const rec = await this.tokens.find(token);
    if (!rec) throw new IamError('验证令牌无效');
    if (rec.consumedAt) throw new IamError('验证令牌已使用');
    if (rec.expiresAt < Date.now()) throw new IamError('验证令牌已过期');

    const user = await this.users.findById(rec.userId);
    if (!user) throw new IamError('用户不存在');

    const verified: UserRecord = { ...user, emailVerified: true };
    await this.users.save(verified);
    await this.tokens.markConsumed(token, new Date().toISOString());
    return verified;
  }
}
