import { randomUUID } from 'node:crypto';
import { Locale } from '../../domain/enums';
import { UserRepository } from '../iam/iam.service';
import { ConsentRepository } from '../consent/consent.service';
import { JobRepository, ProductionJob } from '../production/production.repositories';
import { DeliveryRepository, DeliveryRecord } from '../delivery/delivery.service';
import { SubscriptionRepository } from '../billing/stripe.types';
import { EntitlementRepository } from '../billing/quota.service';
import { StoryEngine } from '../story/story.engine';
import { ProductionOrchestrator } from '../production/production.orchestrator';
import { MessageQueue } from '../../queue/message-queue.interface';
import { QUEUE } from '../../queue/queue.names';
import {
  CORE_CHARACTERS,
  GILDED_AGE_SCRIPT_ID,
  GILDED_AGE_VERSION,
  findCoreCharacter,
  type CoreCharacterId,
} from '../story/gilded-age.characters';

export { CORE_CHARACTERS };
export type { CoreCharacterId };

export interface CharacterSelection {
  userId: string;
  scriptId: string;
  characterId: CoreCharacterId;
  updatedAt: string;
}

export interface BillingCustomer {
  userId: string;
  customerId: string;
  createdAt: string;
}

export interface UserLoopRepository {
  getSelection(userId: string, scriptId: string): Promise<CharacterSelection | null>;
  saveSelection(selection: CharacterSelection): Promise<void>;
  getFreeTrialJob(userId: string): Promise<string | null>;
  reserveFreeTrial(userId: string, jobId: string): Promise<void>;
  findCustomer(userId: string): Promise<BillingCustomer | null>;
  saveCustomer(customer: BillingCustomer): Promise<void>;
}

export class InMemoryUserLoopRepository implements UserLoopRepository {
  private readonly selections = new Map<string, CharacterSelection>();
  private readonly freeTrials = new Map<string, string>();
  private readonly customers = new Map<string, BillingCustomer>();
  async getSelection(userId: string, scriptId: string) { return this.selections.get(`${userId}:${scriptId}`) ?? null; }
  async saveSelection(selection: CharacterSelection) { this.selections.set(`${selection.userId}:${selection.scriptId}`, selection); }
  async getFreeTrialJob(userId: string) { return this.freeTrials.get(userId) ?? null; }
  async reserveFreeTrial(userId: string, jobId: string) { this.freeTrials.set(userId, jobId); }
  async findCustomer(userId: string) { return this.customers.get(userId) ?? null; }
  async saveCustomer(customer: BillingCustomer) { this.customers.set(customer.userId, customer); }
}

export class UserLoopError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
  }
}

const utcCycle = () => new Date().toISOString().slice(0, 7);

/** User-scoped queries and commands. Every command receives identity from the session. */
export class UserLoopService {
  constructor(
    private readonly users: UserRepository,
    private readonly loop: UserLoopRepository,
    private readonly consents: ConsentRepository,
    private readonly jobs: JobRepository,
    private readonly deliveries: DeliveryRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly entitlements: EntitlementRepository,
    private readonly story: StoryEngine,
    private readonly orchestrator: ProductionOrchestrator,
    private readonly queue: MessageQueue,
    private readonly publicWebUrl: string,
    private readonly productionEnabled: boolean,
    private readonly autoDrain = false,
  ) {}

  characters() { return CORE_CHARACTERS; }

  async selectCharacter(userId: string, characterId: string) {
    const character = findCoreCharacter(characterId);
    if (!character) throw new UserLoopError('Choose one of the 26 available The Gilded Age characters.');
    const selection: CharacterSelection = {
      userId, scriptId: GILDED_AGE_SCRIPT_ID, characterId: character.characterId,
      updatedAt: new Date().toISOString(),
    };
    await this.loop.saveSelection(selection);
    return selection;
  }

  async dashboard(userId: string) {
    const [user, selection, subscription, entitlement, jobs, deliveries, consents, freeTrialJob] = await Promise.all([
      this.users.findById(userId),
      this.loop.getSelection(userId, GILDED_AGE_SCRIPT_ID),
      this.subscriptions.findByUser(userId),
      this.entitlements.getForCycle(userId, utcCycle()),
      this.jobs.listByUser(userId),
      this.deliveries.findActiveByUser(userId),
      this.consents.findActiveByUser(userId),
      this.loop.getFreeTrialJob(userId),
    ]);
    if (!user) throw new UserLoopError('Account not found.');
    const deliveryByJob = new Map(deliveries.map((item) => [item.jobId, item]));
    return {
      user: { userId, email: user.email, emailVerified: user.emailVerified, locale: user.locale },
      selection,
      characters: CORE_CHARACTERS,
      subscription: subscription ?? null,
      quota: entitlement ? {
        cycle: entitlement.cycle,
        total: entitlement.totalEpisodes,
        held: entitlement.held,
        used: entitlement.debited,
        available: Math.max(0, entitlement.totalEpisodes - entitlement.held - entitlement.debited),
        expiresAt: entitlement.expiresAt,
      } : null,
      freeEpisodeAvailable: !freeTrialJob,
      consents: consents.map((item) => ({
        consentId: item.consentId, characterId: item.characterId,
        status: item.status, expiresAt: item.expiresAt,
      })),
      episodes: jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((job) =>
        this.episodeView(job, deliveryByJob.get(job.jobId)),
      ),
    };
  }

  async startEpisode(userId: string, idempotencyKey: string) {
    if (!this.productionEnabled) {
      throw new UserLoopError('Film production is unavailable until the real generation providers are configured.', 503);
    }
    if (idempotencyKey.length < 12 || idempotencyKey.length > 128) {
      throw new UserLoopError('A valid client idempotency key is required.');
    }
    const scopedIdempotencyKey = `${userId}:${idempotencyKey}`;
    const existing = await this.jobs.findByIdempotencyKey(scopedIdempotencyKey);
    if (existing) {
      if (existing.userId !== userId) throw new UserLoopError('Episode not found.', 404);
      return existing;
    }
    const selection = await this.loop.getSelection(userId, GILDED_AGE_SCRIPT_ID);
    if (!selection) throw new UserLoopError('Choose a story character before production.');
    const character = findCoreCharacter(selection.characterId);
    if (!character) throw new UserLoopError('The selected character is not part of The Gilded Age.');
    const consent = (await this.consents.findActiveByUser(userId))
      .find((item) => item.characterId === selection.characterId && item.assetRef);
    if (!consent?.assetRef) throw new UserLoopError('Complete portrait authorization for the selected character.');
    const freeTrialJob = await this.loop.getFreeTrialJob(userId);
    const isFreeTrial = !freeTrialJob;
    if (!isFreeTrial) {
      const subscription = await this.subscriptions.findByUser(userId);
      if (!subscription || !['ACTIVE', 'TRIAL', 'PAST_DUE'].includes(subscription.status)) {
        throw new UserLoopError('Your free episode has been used. Choose a subscription to continue.');
      }
    }
    const instance = await this.story.startInstance({
      userId, scriptId: GILDED_AGE_SCRIPT_ID, version: GILDED_AGE_VERSION,
      entryNodeId: character.entryNodeId, characterIds: [selection.characterId],
    });
    const graph = await this.story.getGraph(GILDED_AGE_SCRIPT_ID, GILDED_AGE_VERSION);
    const node = graph?.nodes.find((item) => item.nodeId === instance.currentNode);
    const job = await this.orchestrator.createJob({
      userId, instanceId: instance.instanceId, nodeId: instance.currentNode,
      sceneGoal: node?.sceneGoal ?? `${character.name} faces the first decision in The Gilded Age.`,
      availableCharacters: [consent.assetRef], characterId: character.characterId, idempotencyKey: scopedIdempotencyKey,
      cycle: utcCycle(), resolution: isFreeTrial ? 'r720p' : 'r1080p',
      shotBudgetSec: node?.shotBudgetSec ?? 120, isFreeTrial,
    });
    if (isFreeTrial) await this.loop.reserveFreeTrial(userId, job.jobId);
    await this.queue.add(QUEUE.PRODUCTION, {
      jobId: job.jobId,
      playEntryUrl: `${this.publicWebUrl}/watch/?job=${encodeURIComponent(job.jobId)}`,
    }, { dedupeKey: `production:${job.jobId}` });
    if (this.autoDrain) {
      await this.queue.drain();
      await this.queue.drain();
      await this.queue.drain();
    }
    return job;
  }

  async requireJob(userId: string, jobId: string) {
    const job = await this.jobs.findById(jobId);
    if (!job || job.userId !== userId) throw new UserLoopError('Episode not found.', 404);
    return job;
  }

  async requireDelivery(userId: string, jobId: string): Promise<DeliveryRecord> {
    await this.requireJob(userId, jobId);
    const delivery = await this.deliveries.findByJob(jobId);
    if (!delivery || delivery.userId !== userId) throw new UserLoopError('Delivery not found.', 404);
    return delivery;
  }

  async consentForCharacter(userId: string, characterId: string) {
    return (await this.consents.findActiveByUser(userId))
      .find((item) => item.characterId === characterId) ?? null;
  }

  async requireConsent(userId: string, consentId: string) {
    const consent = await this.consents.findById(consentId);
    if (!consent || consent.userId !== userId) throw new UserLoopError('Portrait authorization not found.', 404);
    return consent;
  }

  async devActivateSubscription(userId: string, planCode: 'renew19.99' | 'burst59.99') {
    const now = new Date();
    const end = new Date(now.getTime() + 30 * 86400e3);
    const sub = {
      subId: randomUUID(), userId, externalSubId: `dev_${userId}`,
      customerId: `dev_customer_${userId}`, planCode, status: 'ACTIVE' as const,
      autoRenew: true, cycleStart: now.toISOString(), cycleEnd: end.toISOString(),
      updatedAt: now.toISOString(),
    };
    await this.subscriptions.save(sub);
    return sub;
  }

  private episodeView(job: ProductionJob, delivery?: DeliveryRecord) {
    const character = job.characterId ? findCoreCharacter(job.characterId) : undefined;
    const title = `The Gilded Age · ${character?.name ?? 'Core character'}`;
    return {
      jobId: job.jobId, title,
      characterId: job.characterId ?? null,
      characterName: character?.name ?? null,
      stillUrl: character?.stillUrl ?? null,
      status: job.status, isFreeTrial: job.isFreeTrial, resolution: job.resolution,
      createdAt: job.createdAt, updatedAt: job.updatedAt,
      playbackReady: Boolean(delivery && !delivery.revoked && !delivery.deletedAt),
      deliveryId: delivery?.deliveryId ?? null,
      viewExpiresAt: delivery?.viewExpiresAt ?? null,
      watchUrl: delivery ? `/watch/?job=${encodeURIComponent(job.jobId)}` : null,
    };
  }
}
