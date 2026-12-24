import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { type WorkerEnv } from '../worker';
import {
  parseDataUrl,
  sha256Hex,
  uint8ArrayToBase64,
} from '../server/runtimeEnv';
import { verifyResendWebhookSignature } from '../server/emailService';

const dummyCtx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
  props: {},
};

function makeWorkerEnv(overrides: Record<string, unknown> = {}): WorkerEnv {
  return {
    ASSETS: {
      async fetch(input) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        return new Response(`SPA_ASSET:${new URL(url).pathname}`, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
    SUPABASE_URL: 'https://demo-project.supabase.co',
    SUPABASE_ANON_KEY: 'anon-public-key',
    SUPABASE_SERVICE_ROLE_KEY: 'super-secret-service-role-key',
    RESEND_API_KEY: 're_secret_test_key',
    RESEND_WEBHOOK_SECRET: '',
    ...overrides,
  };
}

test('Cloudflare Worker serves /api/health and /api/public-config using per-request Worker bindings without leaking secrets', async () => {
  const env = makeWorkerEnv();

  const healthRes = await worker.fetch(new Request('https://ertah.example/api/health'), env, dummyCtx);
  assert.equal(healthRes.status, 200);
  const healthJson = (await healthRes.json()) as Record<string, unknown>;
  assert.deepEqual(healthJson, { ok: true });
  assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');

  const cfgRes = await worker.fetch(new Request('https://ertah.example/api/public-config'), env, dummyCtx);
  assert.equal(cfgRes.status, 200);
  const cfgText = await cfgRes.text();
  const cfgJson = JSON.parse(cfgText) as Record<string, unknown>;
  assert.equal(cfgJson.configured, true);
  assert.equal(cfgJson.supabaseUrl, 'https://demo-project.supabase.co');
  assert.equal(cfgJson.supabaseAnonKey, 'anon-public-key');
  assert.equal(cfgText.includes('super-secret-service-role-key'), false);
  assert.equal(cfgText.includes('re_secret_test_key'), false);
});

test('Cloudflare Worker forwards non-/api routes to ASSETS SPA binding and returns JSON 404 for unknown /api routes', async () => {
  const env = makeWorkerEnv();

  const spaRes = await worker.fetch(new Request('https://ertah.example/packages'), env, dummyCtx);
  assert.equal(spaRes.status, 200);
  assert.match(spaRes.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
  assert.equal(await spaRes.text(), 'SPA_ASSET:/packages');

  const notFoundApi = await worker.fetch(
    new Request('https://ertah.example/api/non-existent-route'),
    env,
    dummyCtx
  );
  assert.equal(notFoundApi.status, 404);
  const errJson = (await notFoundApi.json()) as { error?: string };
  assert.ok(errJson.error);
});

test('Cloudflare Worker enforces validation and auth guards on /api/orders, /api/orders/my, and /api/admin/orders', async () => {
  const env = makeWorkerEnv();

  const spamRes = await worker.fetch(
    new Request('https://ertah.example/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ companyWebsite: 'https://spam.example' }),
    }),
    env,
    dummyCtx
  );
  assert.equal(spamRes.status, 400);

  const badCityRes = await worker.fetch(
    new Request('https://ertah.example/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        customerName: 'أحمد العتيبي',
        customerPhone: '0551234567',
        city: 'riyadh',
        paymentMethod: 'cash',
        packageId: 'pkg-1',
      }),
    }),
    env,
    dummyCtx
  );
  assert.equal(badCityRes.status, 400);

  const myOrdersRes = await worker.fetch(new Request('https://ertah.example/api/orders/my'), env, dummyCtx);
  assert.equal(myOrdersRes.status, 401);

  const adminOrdersRes = await worker.fetch(
    new Request('https://ertah.example/api/admin/orders'),
    env,
    dummyCtx
  );
  assert.equal(adminOrdersRes.status, 403);
});

test('Web Crypto Svix HMAC verification and Resend webhook endpoint reject invalid and accept valid signatures', async () => {
  const rawSecretBytes = new TextEncoder().encode('ertah-webhook-test-key-32-bytes!');
  const whsecSecret = `whsec_${uint8ArrayToBase64(rawSecretBytes)}`;
  const rawBody = JSON.stringify({
    type: 'email.delivered',
    data: { email_id: 're_msg_123' },
  });
  const svixId = 'msg_test_001';
  const svixTimestamp = String(Math.floor(Date.now() / 1000));

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawSecretBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(`${svixId}.${svixTimestamp}.${rawBody}`)
  );
  const validSigHeader = `v1,${uint8ArrayToBase64(new Uint8Array(sigBuf))}`;

  assert.equal(
    await verifyResendWebhookSignature({
      rawBody,
      svixId,
      svixTimestamp,
      svixSignature: validSigHeader,
      secret: whsecSecret,
    }),
    true
  );

  assert.equal(
    await verifyResendWebhookSignature({
      rawBody,
      svixId,
      svixTimestamp,
      svixSignature: 'v1,invalidSignatureBase64==',
      secret: whsecSecret,
    }),
    false
  );

  // Test full HTTP route without live DB calls (email_id empty bypasses DB write after signature check)
  const env = makeWorkerEnv({
    SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
    RESEND_WEBHOOK_SECRET: whsecSecret,
  });

  const invalidHttpRes = await worker.fetch(
    new Request('https://ertah.example/api/webhooks/resend', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'svix-id': svixId,
        'svix-timestamp': svixTimestamp,
        'svix-signature': 'v1,wrong==',
      },
      body: JSON.stringify({ type: 'email.delivered', data: {} }),
    }),
    env,
    dummyCtx
  );
  assert.equal(invalidHttpRes.status, 401);

  const validBodyNoDb = JSON.stringify({ type: 'email.delivered', data: {} });
  const validSigBuf2 = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(`${svixId}.${svixTimestamp}.${validBodyNoDb}`)
  );
  const validHttpRes = await worker.fetch(
    new Request('https://ertah.example/api/webhooks/resend', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'svix-id': svixId,
        'svix-timestamp': svixTimestamp,
        'svix-signature': `v1,${uint8ArrayToBase64(new Uint8Array(validSigBuf2))}`,
      },
      body: validBodyNoDb,
    }),
    env,
    dummyCtx
  );
  assert.equal(validHttpRes.status, 200);
  const validJson = (await validHttpRes.json()) as { received?: boolean };
  assert.equal(validJson.received, true);
});

test('Web Crypto sha256Hex and parseDataUrl magic-byte checks work identically without Node Buffer', async () => {
  const hash = await sha256Hex('ertah-test');
  assert.equal(hash.length, 64);

  // Minimal 12-byte PNG header
  const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]);
  const validPngUrl = `data:image/png;base64,${uint8ArrayToBase64(pngHeader)}`;
  const parsed = parseDataUrl(validPngUrl);
  assert.equal(parsed.mime, 'image/png');
  assert.equal(parsed.bytes.length, 12);

  // Spoofed JPEG header claiming to be PNG
  const fakePngUrl = `data:image/png;base64,${uint8ArrayToBase64(new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]))}`;
  assert.throws(() => parseDataUrl(fakePngUrl), /لا يطابق صورة صالحة/);
});
