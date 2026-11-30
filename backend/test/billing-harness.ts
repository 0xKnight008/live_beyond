import { FakeStripeVerifier } from '../src/modules/billing/fake-stripe.verifier';
import {
  InMemorySubscriptionRepository,
  InMemoryProcessedEventRepository,
  NormalizedStripeEvent,
} from '../src/modules/billing/stripe.types';
import {
  QuotaService,
  InMemoryEntitlementRepository,
  InMemoryLedgerRepository,
} from '../src/modules/billing/quota.service';
import { BillingService } from '../src/modules/billing/billing.service';
import { ReconciliationService } from '../src/modules/billing/reconciliation.service';

export const STRIPE_SECRET = 'whsec_test';

export function buildBillingHarness() {
  const verifier = new FakeStripeVerifier(STRIPE_SECRET);
  const subscriptions = new InMemorySubscriptionRepository();
  const processedEvents = new InMemoryProcessedEventRepository();
  const entitlements = new InMemoryEntitlementRepository();
  const ledger = new InMemoryLedgerRepository();
  const quota = new QuotaService(entitlements, ledger);
  const billing = new BillingService(
    verifier,
    STRIPE_SECRET,
    subscriptions,
    processedEvents,
    quota,
    ledger,
  );
  const reconciliation = new ReconciliationService(subscriptions, entitlements, ledger);
  return { verifier, subscriptions, processedEvents, entitlements, ledger, quota, billing, reconciliation };
}

export function stripeEvent(over: Partial<NormalizedStripeEvent>): NormalizedStripeEvent {
  return {
    eventId: over.eventId ?? `evt_${Math.random().toString(36).slice(2)}`,
    type: over.type ?? 'invoice.paid',
    customerId: over.customerId ?? 'cus_1',
    userId: over.userId ?? 'u1',
    subscriptionId: over.subscriptionId ?? 'sub_1',
    invoiceId: over.invoiceId ?? 'in_1',
    amountUsd: over.amountUsd ?? 19.99,
    currency: 'usd',
    planCode: over.planCode ?? 'renew19.99',
    status: over.status ?? 'active',
    occurredAt: over.occurredAt ?? '2026-12-05T00:00:00.000Z',
  };
}

/** Fake 验签器约定：signature = 't=' + eventId。 */
export function sigFor(ev: NormalizedStripeEvent): string {
  return `t=${ev.eventId}`;
}
