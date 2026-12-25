export interface PaymentIntentRequest {
  orderId: string;
  amount: number;
  currency: 'SAR';
  idempotencyKey: string;
}

export interface PaymentGateway {
  readonly provider: string;
  createIntent(request: PaymentIntentRequest): Promise<{ providerIntentId: string; checkoutUrl: string }>;
  verifyWebhook(rawBody: string, signature: string): Promise<boolean>;
}

/** Disabled until a real provider account, keys, and webhook secret are configured server-side. */
export function getPaymentGateway(env: Record<string, string | undefined>): PaymentGateway | null {
  if (!env.PAYMENT_PROVIDER || !env.PAYMENT_PROVIDER_SECRET_KEY || !env.PAYMENT_WEBHOOK_SECRET) {
    return null;
  }
  // Provider-specific adapters (mada/Apple Pay via a Saudi PSP) plug in here.
  // Returning null is intentional: never fabricate a checkout or claim activation.
  return null;
}
