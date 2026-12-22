/**
 * 交付 / 通知 / 授权 / 治理 / 指标 / 复核 / 披露 的 PostgreSQL 仓储（M5）。
 * 全部实现各模块既有的内存仓储同名接口，组合根按 profile 注入，业务零改动。
 */
import { PgExecutor, parseJsonb, toIso, toNum } from './pg.database';
import { DeliveryRecord, DeliveryRepository } from '../../modules/delivery/delivery.service';
import {
  EmailMessage,
  EmailMessageRepository,
} from '../../modules/notification/notification.service';
import {
  ConsentRepository,
  PortraitConsent,
} from '../../modules/consent/consent.service';
import { CostEvent, CostLedger } from '../../modules/governance/governance.service';
import {
  MetricEvent,
  MetricsEventStore,
} from '../../modules/metrics/metrics.service';
import { ReviewRecord, ReviewRepository } from '../../modules/admin/admin.service';
import {
  DisclosureRecord,
  DisclosureRepository,
} from '../../modules/compliance/ai-disclosure.service';

// ---------------- 交付 ----------------
export class PgDeliveryRepository implements DeliveryRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(d: DeliveryRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO deliveries_record
        (delivery_id, job_id, user_id, playback_id, storage_uri, default_locale,
         delivered_at, view_expires_at, revoked, revoked_at, deleted_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (job_id) DO UPDATE SET
         playback_id = EXCLUDED.playback_id,
         storage_uri = EXCLUDED.storage_uri,
         view_expires_at = EXCLUDED.view_expires_at,
         revoked = EXCLUDED.revoked,
         revoked_at = EXCLUDED.revoked_at,
         deleted_at = EXCLUDED.deleted_at`,
      [
        d.deliveryId,
        d.jobId,
        d.userId,
        d.playbackId,
        d.storageUri,
        d.defaultLocale,
        d.deliveredAt,
        d.viewExpiresAt,
        d.revoked,
        d.revokedAt ?? null,
        d.deletedAt ?? null,
      ],
    );
  }

  private map(x: Record<string, unknown>): DeliveryRecord {
    return {
      deliveryId: x.delivery_id as string,
      jobId: x.job_id as string,
      userId: x.user_id as string,
      playbackId: x.playback_id as string,
      storageUri: x.storage_uri as string,
      defaultLocale: x.default_locale as DeliveryRecord['defaultLocale'],
      deliveredAt: toIso(x.delivered_at) as string,
      viewExpiresAt: toIso(x.view_expires_at) as string,
      revoked: Boolean(x.revoked),
      revokedAt: toIso(x.revoked_at),
      deletedAt: toIso(x.deleted_at),
    };
  }

  async findByJob(jobId: string): Promise<DeliveryRecord | null> {
    const r = await this.db.query('SELECT * FROM deliveries_record WHERE job_id = $1', [jobId]);
    return r.rowCount ? this.map(r.rows[0]) : null;
  }
  async findActiveByUser(userId: string): Promise<DeliveryRecord[]> {
    const r = await this.db.query(
      'SELECT * FROM deliveries_record WHERE user_id = $1 AND revoked = false',
      [userId],
    );
    return r.rows.map((x) => this.map(x));
  }
  async listAllActive(): Promise<DeliveryRecord[]> {
    const r = await this.db.query('SELECT * FROM deliveries_record WHERE revoked = false');
    return r.rows.map((x) => this.map(x));
  }
}

// ---------------- 邮件 ----------------
export class PgEmailMessageRepository implements EmailMessageRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(m: EmailMessage): Promise<void> {
    await this.db.query(
      `INSERT INTO email_messages
        (message_id, user_id, purpose, subject, play_entry_url, status, attempts,
         locale, dedupe_key, max_attempts, last_error, sent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (message_id) DO UPDATE SET
         status = EXCLUDED.status, attempts = EXCLUDED.attempts,
         last_error = EXCLUDED.last_error, sent_at = EXCLUDED.sent_at`,
      [
        m.messageId,
        m.userId,
        m.purpose,
        m.subject,
        m.playEntryUrl ?? null,
        m.status,
        m.attempts,
        m.locale,
        m.dedupeKey ?? null,
        m.maxAttempts,
        m.lastError ?? null,
        m.sentAt ?? null,
      ],
    );
  }

  private map(x: Record<string, unknown>): EmailMessage {
    return {
      messageId: x.message_id as string,
      userId: x.user_id as string,
      purpose: x.purpose as EmailMessage['purpose'],
      locale: x.locale as EmailMessage['locale'],
      subject: x.subject as string,
      playEntryUrl: (x.play_entry_url as string) ?? undefined,
      dedupeKey: (x.dedupe_key as string) ?? undefined,
      status: x.status as EmailMessage['status'],
      attempts: toNum(x.attempts),
      maxAttempts: toNum(x.max_attempts),
      createdAt: toIso(x.created_at) as string,
      sentAt: toIso(x.sent_at),
      lastError: (x.last_error as string) ?? undefined,
    };
  }

  async findById(messageId: string): Promise<EmailMessage | null> {
    const r = await this.db.query('SELECT * FROM email_messages WHERE message_id = $1', [
      messageId,
    ]);
    return r.rowCount ? this.map(r.rows[0]) : null;
  }
  async listRetriable(): Promise<EmailMessage[]> {
    const r = await this.db.query(
      `SELECT * FROM email_messages
       WHERE status IN ('QUEUED','BOUNCED') AND attempts < max_attempts
       ORDER BY created_at`,
    );
    return r.rows.map((x) => this.map(x));
  }
  async listByUser(userId: string): Promise<EmailMessage[]> {
    const r = await this.db.query(
      'SELECT * FROM email_messages WHERE user_id = $1 ORDER BY created_at',
      [userId],
    );
    return r.rows.map((x) => this.map(x));
  }
  async listAll(): Promise<EmailMessage[]> {
    const r = await this.db.query('SELECT * FROM email_messages ORDER BY created_at');
    return r.rows.map((x) => this.map(x));
  }
}

// ---------------- 肖像授权 ----------------
export class PgConsentRepository implements ConsentRepository {
  constructor(private readonly db: PgExecutor) {}

  async save(c: PortraitConsent): Promise<void> {
    await this.db.query(
      `INSERT INTO portrait_consents
        (consent_id, user_id, character_id, asset_ref, status, scopes, jurisdiction,
         granted_at, expires_at, revoked_at, upstream_delete_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (consent_id) DO UPDATE SET
         asset_ref = EXCLUDED.asset_ref, status = EXCLUDED.status,
         scopes = EXCLUDED.scopes, granted_at = EXCLUDED.granted_at,
         expires_at = EXCLUDED.expires_at, revoked_at = EXCLUDED.revoked_at,
         upstream_delete_at = EXCLUDED.upstream_delete_at`,
      [
        c.consentId,
        c.userId,
        c.characterId,
        c.assetRef ?? null,
        c.status,
        JSON.stringify(c.scopes),
        c.jurisdiction,
        c.grantedAt ?? null,
        c.expiresAt ?? null,
        c.revokedAt ?? null,
        c.upstreamDeleteAt ?? null,
      ],
    );
  }

  private map(x: Record<string, unknown>): PortraitConsent {
    return {
      consentId: x.consent_id as string,
      userId: x.user_id as string,
      characterId: x.character_id as string,
      assetRef: (x.asset_ref as string) ?? undefined,
      status: x.status as PortraitConsent['status'],
      jurisdiction: (x.jurisdiction as PortraitConsent['jurisdiction']) ?? 'US',
      scopes: parseJsonb<string[]>(x.scopes, []),
      grantedAt: toIso(x.granted_at),
      expiresAt: toIso(x.expires_at),
      revokedAt: toIso(x.revoked_at),
      upstreamDeleteAt: toIso(x.upstream_delete_at),
      createdAt: toIso(x.created_at) as string,
    };
  }

  async findById(consentId: string): Promise<PortraitConsent | null> {
    const r = await this.db.query('SELECT * FROM portrait_consents WHERE consent_id = $1', [
      consentId,
    ]);
    return r.rowCount ? this.map(r.rows[0]) : null;
  }
  async findByCharacter(characterId: string): Promise<PortraitConsent | null> {
    const r = await this.db.query(
      'SELECT * FROM portrait_consents WHERE character_id = $1 ORDER BY created_at DESC LIMIT 1',
      [characterId],
    );
    return r.rowCount ? this.map(r.rows[0]) : null;
  }
  async findByAssetRef(assetRef: string): Promise<PortraitConsent | null> {
    const r = await this.db.query(
      'SELECT * FROM portrait_consents WHERE asset_ref = $1 LIMIT 1',
      [assetRef],
    );
    return r.rowCount ? this.map(r.rows[0]) : null;
  }
  async findActiveByUser(userId: string): Promise<PortraitConsent[]> {
    const r = await this.db.query(
      `SELECT * FROM portrait_consents WHERE user_id = $1 AND status = 'ACTIVE' ORDER BY created_at`,
      [userId],
    );
    return r.rows.map((x) => this.map(x));
  }
  async listAll(): Promise<PortraitConsent[]> {
    const r = await this.db.query('SELECT * FROM portrait_consents ORDER BY created_at');
    return r.rows.map((x) => this.map(x));
  }
}

// ---------------- 治理：成本流水 ----------------
export class PgCostLedger implements CostLedger {
  constructor(private readonly db: PgExecutor) {}
  async append(event: CostEvent): Promise<void> {
    await this.db.query(
      `INSERT INTO cost_events (cost_id, user_id, job_id, amount_usd, source, occurred_at, day_utc)
       VALUES ($1,$2,$3,$4,$5,$6,($7::timestamptz AT TIME ZONE 'UTC')::date)`,
      [
        event.costId,
        event.userId,
        event.jobId,
        event.amountUsd,
        event.source,
        event.occurredAt,
        event.occurredAt,
      ],
    );
  }
  async listByDay(dayUtc: string): Promise<CostEvent[]> {
    const r = await this.db.query(
      'SELECT * FROM cost_events WHERE day_utc = $1 ORDER BY occurred_at',
      [dayUtc],
    );
    return r.rows.map((x) => ({
      costId: x.cost_id,
      userId: x.user_id,
      jobId: x.job_id,
      amountUsd: toNum(x.amount_usd),
      source: x.source,
      occurredAt: toIso(x.occurred_at) as string,
    }));
  }
}

// ---------------- 指标事件 ----------------
export class PgMetricsEventStore implements MetricsEventStore {
  constructor(private readonly db: PgExecutor) {}
  async append(event: MetricEvent): Promise<void> {
    await this.db.query(
      `INSERT INTO metric_events (event_id, name, user_id, at, attrs)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (event_id) DO NOTHING`,
      [event.eventId, event.name, event.userId, event.at, JSON.stringify(event.attrs ?? {})],
    );
  }
  async list(name?: string): Promise<MetricEvent[]> {
    const r = name
      ? await this.db.query('SELECT * FROM metric_events WHERE name = $1 ORDER BY at', [name])
      : await this.db.query('SELECT * FROM metric_events ORDER BY at');
    return r.rows.map((x) => ({
      eventId: x.event_id,
      name: x.name,
      userId: x.user_id,
      at: toIso(x.at) as string,
      attrs: parseJsonb<MetricEvent['attrs']>(x.attrs, {}),
    }));
  }
}

// ---------------- 人工复核 ----------------
export class PgReviewRepository implements ReviewRepository {
  constructor(private readonly db: PgExecutor) {}
  async add(record: ReviewRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO manual_reviews (review_id, job_id, reviewer_id, decision, note, reason, at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (review_id) DO NOTHING`,
      [record.reviewId, record.jobId, record.reviewerId, record.decision, record.note, record.note, record.at],
    );
  }
  private map(x: Record<string, unknown>): ReviewRecord {
    return {
      reviewId: x.review_id as string,
      jobId: x.job_id as string,
      reviewerId: (x.reviewer_id as string) ?? 'system',
      decision: x.decision as ReviewRecord['decision'],
      note: (x.note as string) ?? (x.reason as string) ?? '',
      at: toIso(x.at) as string,
    };
  }
  async listByJob(jobId: string): Promise<ReviewRecord[]> {
    const r = await this.db.query(
      'SELECT * FROM manual_reviews WHERE job_id = $1 ORDER BY at',
      [jobId],
    );
    return r.rows.map((x) => this.map(x));
  }
  async listAll(): Promise<ReviewRecord[]> {
    const r = await this.db.query('SELECT * FROM manual_reviews ORDER BY at');
    return r.rows.map((x) => this.map(x));
  }
}

// ---------------- AI 披露 ----------------
export class PgDisclosureRepository implements DisclosureRepository {
  constructor(private readonly db: PgExecutor) {}
  async save(record: DisclosureRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO ai_disclosures
        (disclosure_id, job_id, label, disclosure_key, machine_markers, locales, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (job_id) DO UPDATE SET
         label = EXCLUDED.label, disclosure_key = EXCLUDED.disclosure_key,
         machine_markers = EXCLUDED.machine_markers, locales = EXCLUDED.locales`,
      [
        record.disclosureId,
        record.jobId,
        record.label,
        record.disclosureKey,
        JSON.stringify(record.machineMarkers),
        JSON.stringify(record.locales),
        record.createdAt,
      ],
    );
  }
  private map(x: Record<string, unknown>): DisclosureRecord {
    return {
      disclosureId: x.disclosure_id as string,
      jobId: x.job_id as string,
      label: x.label as DisclosureRecord['label'],
      disclosureKey: x.disclosure_key as string,
      machineMarkers: parseJsonb<DisclosureRecord['machineMarkers']>(x.machine_markers, {
        c2paAiHint: true,
        platformContentLabel: 'ai-generated',
      }),
      locales: parseJsonb<DisclosureRecord['locales']>(x.locales, []),
      createdAt: toIso(x.created_at) as string,
    };
  }
  async findByJob(jobId: string): Promise<DisclosureRecord | null> {
    const r = await this.db.query('SELECT * FROM ai_disclosures WHERE job_id = $1', [jobId]);
    return r.rowCount ? this.map(r.rows[0]) : null;
  }
  async listAll(): Promise<DisclosureRecord[]> {
    const r = await this.db.query('SELECT * FROM ai_disclosures ORDER BY created_at');
    return r.rows.map((x) => this.map(x));
  }
}
