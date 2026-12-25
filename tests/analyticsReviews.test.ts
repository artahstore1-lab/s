import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateTopPages,
  buildFeedXml,
  buildSitemapXml,
  createApiApp,
  escapeXml,
  extractReferrerHost,
  isTrackablePageViewPath,
  normalizePageViewPath,
  startOfRiyadhDay,
  validateReviewInput,
} from '../server/apiApp';

test('escapeXml escapes markup and strips invalid XML control characters', () => {
  assert.equal(
    escapeXml(`<a href="x">&'\u0001</a>`),
    '&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;'
  );
});

test('sitemap uses absolute artah.store URLs, dedupes, and emits lastmod', () => {
  const xml = buildSitemapXml([
    { path: '/' },
    { path: '/packages/pkg-1', updatedAt: '2026-12-20T10:00:00Z' },
    { path: '/packages/pkg-1' },
    { path: '//evil.example/x' },
    { path: 'https://evil.example/' },
  ]);
  assert.match(xml, /<loc>https:\/\/artah\.store\/<\/loc>/);
  assert.match(
    xml,
    /<loc>https:\/\/artah\.store\/packages\/pkg-1<\/loc><lastmod>2026-12-20<\/lastmod>/
  );
  assert.equal(xml.match(/pkg-1/g)?.length, 1);
  assert.equal(xml.includes('evil.example'), false);
});

test('feed emits Merchant fields and omits missing price/image', () => {
  const xml = buildFeedXml([
    {
      id: 'package-p1',
      title: 'باقة <الخصوصية>',
      description: 'وصف & تفاصيل',
      link: 'https://artah.store/packages/p1',
      path: '/packages/p1',
      priceSar: 450,
      imageUrl: 'https://artah.store/img.png',
      updatedAt: null,
    },
    {
      id: 'service-s1',
      title: 'خدمة',
      description: 'خدمة',
      link: 'https://artah.store/services/s1',
      path: '/services/s1',
      priceSar: null,
      imageUrl: null,
      updatedAt: null,
    },
  ]);
  assert.match(xml, /<g:id>package-p1<\/g:id>/);
  assert.match(xml, /باقة &lt;الخصوصية&gt;/);
  assert.match(xml, /<g:price>450\.00 SAR<\/g:price>/);
  assert.match(xml, /<g:image_link>https:\/\/artah\.store\/img\.png<\/g:image_link>/);
  assert.equal(xml.match(/<g:price>/g)?.length, 1);
  assert.equal(xml.match(/<g:image_link>/g)?.length, 1);
});

test('page view paths must be internal and query-free', () => {
  assert.equal(normalizePageViewPath('/'), '/');
  assert.equal(normalizePageViewPath('/packages/'), '/packages');
  assert.equal(normalizePageViewPath('/services/abc'), '/services/abc');
  assert.equal(normalizePageViewPath('/packages?x=1'), null);
  assert.equal(normalizePageViewPath('/packages#top'), null);
  assert.equal(normalizePageViewPath('https://evil.example/'), null);
  assert.equal(normalizePageViewPath('//evil.example/'), null);
  assert.equal(normalizePageViewPath('/%2e%2e/admin'), null);
  assert.equal(normalizePageViewPath('/a b'), null);
  assert.equal(normalizePageViewPath(42), null);
  assert.equal(normalizePageViewPath(''), null);
});

test('private areas are not tracked', () => {
  assert.equal(isTrackablePageViewPath('/packages'), true);
  assert.equal(isTrackablePageViewPath('/admin'), false);
  assert.equal(isTrackablePageViewPath('/admin/orders'), false);
  assert.equal(isTrackablePageViewPath('/account/bookings'), false);
  assert.equal(isTrackablePageViewPath('/administrator'), true);
});

test('referrer is reduced to an external host only', () => {
  assert.equal(
    extractReferrerHost('https://www.google.com/search?q=secret'),
    'www.google.com'
  );
  assert.equal(extractReferrerHost('https://artah.store/packages'), null);
  assert.equal(extractReferrerHost('https://127.0.0.1:3000/x'), null);
  assert.equal(extractReferrerHost('not a host'), null);
  assert.equal(extractReferrerHost(undefined), null);
});

test('review validation is strict and accepts camelCase or snake_case', () => {
  const ok = validateReviewInput({
    customerName: '  سارة   العتيبي ',
    city: 'jeddah',
    eventType: 'زواج',
    rating: 5,
    comment: 'خدمة ممتازة وتنظيم رائع.',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.customerName, 'سارة العتيبي');
    assert.equal(ok.value.city, 'jeddah');
  }
  const snake = validateReviewInput({
    customer_name: 'محمد',
    city: 'makkah',
    event_type: 'ملكة',
    rating: '4',
    comment: 'تجربة جميلة جداً.',
  });
  assert.equal(snake.ok, true);

  const base = {
    customerName: 'سارة',
    city: 'jeddah',
    eventType: 'زواج',
    rating: 5,
    comment: 'خدمة ممتازة.',
  };
  assert.equal(validateReviewInput({ ...base, city: 'riyadh' }).ok, false);
  assert.equal(validateReviewInput({ ...base, rating: 0 }).ok, false);
  assert.equal(validateReviewInput({ ...base, rating: 6 }).ok, false);
  assert.equal(validateReviewInput({ ...base, rating: 4.5 }).ok, false);
  assert.equal(validateReviewInput({ ...base, rating: true }).ok, false);
  assert.equal(validateReviewInput({ ...base, customerName: 'x' }).ok, false);
  assert.equal(validateReviewInput({ ...base, comment: 'زوروا https://spam.example' }).ok, false);
  assert.equal(validateReviewInput({ ...base, comment: 'قصير'.slice(0, 2) }).ok, false);
  assert.equal(
    validateReviewInput({ ...base, companyWebsite: 'https://spam.example' }).ok,
    false
  );
});

test('Riyadh day boundaries and top-page aggregation', () => {
  const now = new Date('2026-12-25T22:00:00Z'); // 2026-12-26 01:00 in Riyadh
  assert.equal(startOfRiyadhDay(now).toISOString(), '2026-12-25T21:00:00.000Z');
  assert.equal(
    startOfRiyadhDay(now, 6).toISOString(),
    '2026-12-19T21:00:00.000Z'
  );
  assert.deepEqual(
    aggregateTopPages([
      { path: '/packages' },
      { path: '/' },
      { path: '/packages' },
      { path: null },
    ]),
    [
      { path: '/packages', views: 2 },
      { path: '/', views: 1 },
    ]
  );
});

test('sitemap/feed fall back to static XML without a database', async () => {
  const app = createApiApp();
  const sitemap = await app.fetch(
    new Request('https://artah.store/sitemap.xml'),
    {}
  );
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.headers.get('content-type') || '', /application\/xml/);
  assert.match(sitemap.headers.get('cache-control') || '', /max-age=300/);
  const sitemapText = await sitemap.text();
  assert.match(sitemapText, /<loc>https:\/\/artah\.store\/packages<\/loc>/);
  assert.match(sitemapText, /<loc>https:\/\/artah\.store\/services<\/loc>/);

  const feed = await app.fetch(new Request('https://artah.store/feed.xml'), {});
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get('content-type') || '', /rss\+xml/);
  assert.match(await feed.text(), /<rss version="2\.0"/);
});

test('pageview/review/admin endpoints validate and guard without a database', async () => {
  const app = createApiApp();
  const post = (path: string, body: unknown) =>
    app.fetch(
      new Request(`https://artah.store${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      {}
    );

  assert.equal((await post('/api/analytics/pageview', { path: '/x?y=1' })).status, 400);
  assert.equal(
    (await post('/api/analytics/pageview', { path: 'https://evil.example/' })).status,
    400
  );
  // Private areas: accepted silently, never stored.
  assert.equal((await post('/api/analytics/pageview', { path: '/admin/orders' })).status, 204);
  // Valid public path but no DB configured: fail closed, do not fake success.
  assert.equal((await post('/api/analytics/pageview', { path: '/packages' })).status, 503);

  assert.equal(
    (
      await post('/api/reviews', {
        customerName: 'سارة',
        city: 'riyadh',
        eventType: 'زواج',
        rating: 5,
        comment: 'خدمة ممتازة.',
      })
    ).status,
    400
  );
  assert.equal(
    (
      await post('/api/reviews', {
        customerName: 'سارة',
        city: 'jeddah',
        eventType: 'زواج',
        rating: 5,
        comment: 'خدمة ممتازة.',
      })
    ).status,
    503
  );

  const analytics = await app.fetch(
    new Request('https://artah.store/api/admin/analytics'),
    {}
  );
  assert.equal(analytics.status, 403);
});
