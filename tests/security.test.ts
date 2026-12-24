import test from 'node:test';
import assert from 'node:assert/strict';
import {
  apiSecurityHeaders,
  isAllowedRequestOrigin,
  pageSecurityHeaders,
  safePublicError,
} from '../server/security';

test('request origins must match the site or configured APP_URL', () => {
  assert.equal(
    isAllowedRequestOrigin({
      origin: 'https://ertah.example',
      requestUrl: 'https://ertah.example/api/orders',
    }),
    true
  );
  assert.equal(
    isAllowedRequestOrigin({
      origin: 'https://evil.example',
      requestUrl: 'https://ertah.example/api/orders',
      appUrl: 'https://ertah.example',
    }),
    false
  );
  assert.equal(
    isAllowedRequestOrigin({
      origin: 'http://localhost:5173',
      requestUrl: 'http://localhost:3000/api/orders',
    }),
    true
  );
  assert.equal(
    isAllowedRequestOrigin({
      origin: undefined,
      requestUrl: 'https://ertah.example/api/orders',
    }),
    true
  );
});

test('public errors hide database and provider internals', () => {
  assert.equal(
    safePublicError(
      new Error('duplicate key violates unique constraint package_orders_pkey'),
      'تعذر حفظ الطلب.'
    ),
    'تعذر حفظ الطلب.'
  );
  assert.equal(
    safePublicError(new Error('الحجز غير موجود أو غير مملوك لهذا الحساب.'), 'خطأ'),
    'الحجز غير موجود أو غير مملوك لهذا الحساب.'
  );
});

test('security headers deny framing and object embedding', () => {
  assert.match(apiSecurityHeaders()['Content-Security-Policy'], /frame-ancestors 'none'/);
  assert.match(pageSecurityHeaders()['Content-Security-Policy'], /object-src 'none'/);
  assert.equal(pageSecurityHeaders()['X-Content-Type-Options'], 'nosniff');
});
