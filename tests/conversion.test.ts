import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CONVERSION_EVENTS,
  buildConversionPayload,
  conversionDedupeKey,
  isConversionEvent,
  normalizeConversionPath,
  shouldTrackConversion,
  trackConversion,
} from '../src/lib/conversion';

test('CONVERSION_EVENTS lists exactly the funnel events', () => {
  assert.deepEqual(CONVERSION_EVENTS, [
    'package_view',
    'order_start',
    'order_complete',
  ]);
  assert.equal(isConversionEvent('package_view'), true);
  assert.equal(isConversionEvent('page_view'), false);
  assert.equal(isConversionEvent(undefined), false);
  assert.equal(isConversionEvent(null), false);
});

test('normalizeConversionPath keeps strict internal paths only', () => {
  assert.equal(normalizeConversionPath('/'), '/');
  assert.equal(normalizeConversionPath('/packages'), '/packages');
  assert.equal(normalizeConversionPath('/packages/'), '/packages');
  assert.equal(normalizeConversionPath('  /packages/abc  '), '/packages/abc');
  // Query/fragment are dropped so tokens or PII in them are never sent.
  assert.equal(
    normalizeConversionPath('/packages/abc?utm=x&token=secret#top'),
    '/packages/abc'
  );
  assert.equal(normalizeConversionPath('https://evil.example/'), null);
  assert.equal(normalizeConversionPath('//evil.example/'), null);
  assert.equal(normalizeConversionPath('packages/abc'), null);
  assert.equal(normalizeConversionPath('/a b'), null);
  assert.equal(normalizeConversionPath('/a\\b'), null);
  assert.equal(normalizeConversionPath('/%2e%2e/admin'), null);
  assert.equal(normalizeConversionPath('/packages/../admin'), null);
  assert.equal(normalizeConversionPath('/packages/%'), null);
  assert.equal(normalizeConversionPath(''), null);
  assert.equal(normalizeConversionPath(undefined), null);
  assert.equal(normalizeConversionPath(null), null);
  assert.equal(normalizeConversionPath(42), null);
  assert.equal(normalizeConversionPath(`/${'a'.repeat(512)}`), null);
});

test('admin and account areas are never tracked', () => {
  for (const path of [
    '/admin',
    '/admin/orders',
    '/account',
    '/account/orders/123',
    '/ADMIN',
    '/%61dmin',
    '/account?next=/packages',
  ]) {
    assert.equal(shouldTrackConversion('package_view', path), false, path);
    assert.equal(buildConversionPayload('order_start', path), null, path);
    assert.equal(conversionDedupeKey('order_complete', path), null, path);
  }
  // Prefix lookalikes outside those areas remain trackable.
  assert.equal(shouldTrackConversion('package_view', '/administrator'), true);
  assert.equal(shouldTrackConversion('order_start', '/checkout'), true);
  assert.equal(shouldTrackConversion('bogus_event', '/packages'), false);
  assert.equal(shouldTrackConversion('package_view'), true);
  assert.equal(shouldTrackConversion('bogus_event'), false);
});

test('payload contains only event and path — no personal data', () => {
  const payload = buildConversionPayload(
    'package_view',
    '/packages/abc?email=a@example.com'
  );
  assert.deepEqual(payload, { event: 'package_view', path: '/packages/abc' });
  assert.deepEqual(Object.keys(payload ?? {}).sort(), ['event', 'path']);
});

test('dedupe keys are per event+path, except order_complete once overall', () => {
  assert.equal(
    conversionDedupeKey('package_view', '/packages/abc/'),
    conversionDedupeKey('package_view', '/packages/abc?utm=x')
  );
  assert.notEqual(
    conversionDedupeKey('package_view', '/packages/abc'),
    conversionDedupeKey('package_view', '/packages/def')
  );
  assert.notEqual(
    conversionDedupeKey('package_view', '/packages/abc'),
    conversionDedupeKey('order_start', '/packages/abc')
  );
  assert.equal(
    conversionDedupeKey('order_complete', '/checkout/success'),
    conversionDedupeKey('order_complete', '/orders/123')
  );

  const seen = new Set<string>([
    conversionDedupeKey('package_view', '/packages/abc') ?? '',
    conversionDedupeKey('order_complete', '/checkout/success') ?? '',
  ]);
  assert.equal(
    shouldTrackConversion('package_view', '/packages/abc', seen),
    false
  );
  assert.equal(
    shouldTrackConversion('package_view', '/packages/def', seen),
    true
  );
  assert.equal(
    shouldTrackConversion('order_complete', '/orders/999', seen),
    false
  );
});

// --- trackConversion with mocked browser globals ---------------------------
// Note: dedupe state is per-session module state, so every successful send
// below uses a unique path (and order_complete succeeds in exactly one test).

interface BeaconCall {
  url: string;
  body: Blob;
}
interface FetchCall {
  url: string;
  init?: RequestInit;
}

function installMocks(options: {
  sendBeacon?: ((url: string, body: Blob) => boolean) | null;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  pathname?: string;
}): {
  beaconCalls: BeaconCall[];
  fetchCalls: FetchCall[];
  restore: () => void;
} {
  const beaconCalls: BeaconCall[] = [];
  const fetchCalls: FetchCall[] = [];
  const keys = ['navigator', 'fetch', 'window'] as const;
  const originals = keys.map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const
  );

  const sendBeacon =
    options.sendBeacon === undefined
      ? (url: string, body: Blob) => {
          beaconCalls.push({ url, body });
          return true;
        }
      : options.sendBeacon;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: sendBeacon ? { sendBeacon } : {},
  });
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    value: (url: string, init?: RequestInit) => {
      fetchCalls.push({ url, init });
      return options.fetchImpl
        ? options.fetchImpl(url, init)
        : Promise.resolve(new Response(null, { status: 204 }));
    },
  });
  if (options.pathname === undefined) {
    Reflect.deleteProperty(globalThis, 'window');
  } else {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { location: { pathname: options.pathname } },
    });
  }

  return {
    beaconCalls,
    fetchCalls,
    restore: () => {
      for (const [key, descriptor] of originals) {
        if (descriptor) {
          Object.defineProperty(globalThis, key, descriptor);
        } else {
          Reflect.deleteProperty(globalThis, key);
        }
      }
    },
  };
}

test('trackConversion sends {event,path} via sendBeacon and dedupes', async () => {
  const mocks = installMocks({});
  try {
    assert.equal(
      trackConversion('package_view', '/packages/beacon-1?token=secret'),
      true
    );
    // Same event+path within the session: no second send.
    assert.equal(trackConversion('package_view', '/packages/beacon-1'), false);
    assert.equal(trackConversion('package_view', '/packages/beacon-1/'), false);
    // A different path is a different conversion.
    assert.equal(trackConversion('package_view', '/packages/beacon-2'), true);

    assert.equal(mocks.beaconCalls.length, 2);
    assert.equal(mocks.fetchCalls.length, 0);
    assert.equal(mocks.beaconCalls[0].url, '/api/analytics/event');
    // Bun appends `;charset=utf-8` to the Blob type; browsers keep it as-is.
    assert.match(mocks.beaconCalls[0].body.type, /^application\/json\b/);
    assert.deepEqual(JSON.parse(await mocks.beaconCalls[0].body.text()), {
      event: 'package_view',
      path: '/packages/beacon-1',
    });
  } finally {
    mocks.restore();
  }
});

test('trackConversion ignores admin/account and invalid events', () => {
  const mocks = installMocks({});
  try {
    assert.equal(trackConversion('package_view', '/admin'), false);
    assert.equal(trackConversion('order_start', '/account/checkout'), false);
    assert.equal(
      // Runtime-invalid event must be ignored, not throw.
      trackConversion('page_view' as never, '/packages/ignored-1'),
      false
    );
    assert.equal(mocks.beaconCalls.length, 0);
    assert.equal(mocks.fetchCalls.length, 0);
  } finally {
    mocks.restore();
  }
});

test('trackConversion falls back to fetch keepalive without sendBeacon', () => {
  const mocks = installMocks({ sendBeacon: null });
  try {
    assert.equal(trackConversion('order_start', '/checkout/fetch-1'), true);
    assert.equal(mocks.fetchCalls.length, 1);
    assert.equal(mocks.fetchCalls[0].url, '/api/analytics/event');
    assert.equal(mocks.fetchCalls[0].init?.method, 'POST');
    assert.equal(mocks.fetchCalls[0].init?.keepalive, true);
    assert.deepEqual(mocks.fetchCalls[0].init?.headers, {
      'Content-Type': 'application/json',
    });
    assert.deepEqual(JSON.parse(String(mocks.fetchCalls[0].init?.body)), {
      event: 'order_start',
      path: '/checkout/fetch-1',
    });
  } finally {
    mocks.restore();
  }
});

test('trackConversion falls back to fetch when sendBeacon declines/throws', () => {
  const declined = installMocks({ sendBeacon: () => false });
  try {
    assert.equal(trackConversion('order_start', '/checkout/fetch-2'), true);
    assert.equal(declined.fetchCalls.length, 1);
  } finally {
    declined.restore();
  }

  const throwing = installMocks({
    sendBeacon: () => {
      throw new Error('beacon blocked');
    },
  });
  try {
    assert.equal(trackConversion('order_start', '/checkout/fetch-3'), true);
    assert.equal(throwing.fetchCalls.length, 1);
  } finally {
    throwing.restore();
  }
});

test('order_complete fires only once per session, whatever the path', () => {
  const mocks = installMocks({});
  try {
    assert.equal(trackConversion('order_complete', '/checkout/success'), true);
    assert.equal(trackConversion('order_complete', '/orders/123'), false);
    assert.equal(trackConversion('order_complete', '/checkout/success'), false);
    assert.equal(mocks.beaconCalls.length, 1);
  } finally {
    mocks.restore();
  }
});

test('trackConversion defaults to the current pathname', () => {
  const mocks = installMocks({ pathname: '/packages/default-path' });
  try {
    assert.equal(trackConversion('package_view'), true);
    assert.equal(mocks.beaconCalls.length, 1);
  } finally {
    mocks.restore();
  }

  const adminMocks = installMocks({ pathname: '/admin/dashboard' });
  try {
    assert.equal(trackConversion('package_view'), false);
    assert.equal(adminMocks.beaconCalls.length, 0);
    assert.equal(adminMocks.fetchCalls.length, 0);
  } finally {
    adminMocks.restore();
  }
});

test('trackConversion never throws when sending fails', () => {
  const mocks = installMocks({
    sendBeacon: () => {
      throw new Error('beacon blocked');
    },
    fetchImpl: () => {
      throw new Error('network down');
    },
  });
  try {
    assert.doesNotThrow(() =>
      trackConversion('order_start', '/checkout/failing-1')
    );
    assert.equal(trackConversion('order_start', '/checkout/failing-2'), false);
  } finally {
    mocks.restore();
  }

  // No window and no explicit path: quietly does nothing.
  const noWindow = installMocks({});
  try {
    assert.equal(trackConversion('package_view'), false);
    assert.equal(noWindow.beaconCalls.length, 0);
  } finally {
    noWindow.restore();
  }
});
