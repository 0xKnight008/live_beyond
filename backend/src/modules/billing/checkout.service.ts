import type { UserRecord } from '../iam/iam.service';
import type { UserLoopRepository } from '../user-loop/user-loop.service';

export type PaidPlanCode = 'renew19.99' | 'burst59.99';

export interface StripeCheckoutGateway {
  createCustomer(user: UserRecord): Promise<{ customerId: string }>;
  createCheckoutSession(input: {
    customerId: string;
    userId: string;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ url: string }>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
}

export class CheckoutError extends Error {
  constructor(message: string, public readonly statusCode = 400) {
    super(message);
  }
}

interface StripeResponse {
  id?: string;
  url?: string;
  error?: { message?: string };
}

/** Minimal Stripe REST adapter: hosted Checkout and Portal only; never handles card data. */
export class StripeApiGateway implements StripeCheckoutGateway {
  constructor(
    private readonly secretKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async createCustomer(user: UserRecord): Promise<{ customerId: string }> {
    const result = await this.post('/v1/customers', {
      email: user.email,
      'metadata[userId]': user.userId,
    });
    return { customerId: this.requireId(result) };
  }

  async createCheckoutSession(input: {
    customerId: string;
    userId: string;
    priceId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{ url: string }> {
    const result = await this.post('/v1/checkout/sessions', {
      mode: 'subscription',
      customer: input.customerId,
      client_reference_id: input.userId,
      'line_items[0][price]': input.priceId,
      'line_items[0][quantity]': '1',
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      'metadata[userId]': input.userId,
      'subscription_data[metadata][userId]': input.userId,
    });
    return { url: this.requireUrl(result) };
  }

  async createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    const result = await this.post('/v1/billing_portal/sessions', {
      customer: input.customerId,
      return_url: input.returnUrl,
    });
    return { url: this.requireUrl(result) };
  }

  private async post(path: string, fields: Record<string, string>): Promise<StripeResponse> {
    const response = await this.fetchImpl(`https://api.stripe.com${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(fields).toString(),
    });
    const result = await response.json() as StripeResponse;
    if (!response.ok) throw new CheckoutError(result.error?.message ?? `Stripe request failed (${response.status}).`, 502);
    return result;
  }

  private requireId(result: StripeResponse): string {
    if (!result.id) throw new CheckoutError('Stripe did not return a customer id.', 502);
    return result.id;
  }

  private requireUrl(result: StripeResponse): string {
    if (!result.url || !result.url.startsWith('https://')) {
      throw new CheckoutError('Stripe did not return a hosted URL.', 502);
    }
    return result.url;
  }
}

export class CheckoutService {
  constructor(
    private readonly users: UserLoopRepository,
    private readonly prices: Record<PaidPlanCode, string>,
    private readonly publicWebUrl: string,
    private readonly gateway?: StripeCheckoutGateway,
  ) {}

  async checkout(user: UserRecord, planCode: string): Promise<{ url: string }> {
    if (!this.gateway) throw new CheckoutError('Stripe Checkout is not configured for this environment.', 503);
    if (!['renew19.99', 'burst59.99'].includes(planCode)) {
      throw new CheckoutError('Choose an available subscription plan.');
    }
    const customerId = await this.requireCustomer(user);
    return this.gateway.createCheckoutSession({
      customerId,
      userId: user.userId,
      priceId: this.prices[planCode as PaidPlanCode],
      successUrl: `${this.publicWebUrl}/dashboard/?checkout=success`,
      cancelUrl: `${this.publicWebUrl}/dashboard/?checkout=cancelled`,
    });
  }

  async portal(user: UserRecord): Promise<{ url: string }> {
    if (!this.gateway) throw new CheckoutError('Stripe Customer Portal is not configured for this environment.', 503);
    const customerId = await this.requireCustomer(user);
    return this.gateway.createPortalSession({
      customerId,
      returnUrl: `${this.publicWebUrl}/dashboard/`,
    });
  }

  private async requireCustomer(user: UserRecord): Promise<string> {
    const existing = await this.users.findCustomer(user.userId);
    if (existing) return existing.customerId;
    if (!this.gateway) throw new CheckoutError('Stripe is not configured.', 503);
    const created = await this.gateway.createCustomer(user);
    await this.users.saveCustomer({
      userId: user.userId,
      customerId: created.customerId,
      createdAt: new Date().toISOString(),
    });
    return created.customerId;
  }
}
