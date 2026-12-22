import { EngineRouter } from '../src/media/engine-router';
import { EngineProvider } from '../src/domain/enums';
import { VideoModelAdapter } from '../src/media/model-adapter.interface';
import { buildDefaultAdapters } from '../src/media/fake-video.adapter';
import { FakePortraitAssetAdapter } from '../src/media/fake-portrait.adapter';
import { ConsentService, InMemoryConsentRepository } from '../src/modules/consent/consent.service';
import {
  QuotaService,
  InMemoryEntitlementRepository,
  InMemoryLedgerRepository,
} from '../src/modules/billing/quota.service';
import {
  InMemoryJobRepository,
  InMemoryShotRepository,
} from '../src/modules/production/production.repositories';
import {
  FakeStoryboardPlanner,
  FakeVideoComposer,
} from '../src/modules/production/storyboard.planner';
import { ProductionOrchestrator } from '../src/modules/production/production.orchestrator';

export interface Harness {
  orchestrator: ProductionOrchestrator;
  consent: ConsentService;
  quota: QuotaService;
  jobs: InMemoryJobRepository;
  shots: InMemoryShotRepository;
  entitlements: InMemoryEntitlementRepository;
  ledger: InMemoryLedgerRepository;
  consentRepo: InMemoryConsentRepository;
  portrait: FakePortraitAssetAdapter;
}

export function buildHarness(
  adapters: Record<EngineProvider, VideoModelAdapter> = buildDefaultAdapters(),
): Harness {
  const jobs = new InMemoryJobRepository();
  const shots = new InMemoryShotRepository();
  const entitlements = new InMemoryEntitlementRepository();
  const ledger = new InMemoryLedgerRepository();
  const consentRepo = new InMemoryConsentRepository();
  const portrait = new FakePortraitAssetAdapter();
  const consent = new ConsentService(consentRepo, portrait);
  const quota = new QuotaService(entitlements, ledger);
  const router = new EngineRouter({ adapters });
  const orchestrator = new ProductionOrchestrator(
    jobs,
    shots,
    quota,
    consent,
    router,
    new FakeStoryboardPlanner(),
    new FakeVideoComposer(),
  );
  return { orchestrator, consent, quota, jobs, shots, entitlements, ledger, consentRepo, portrait };
}
