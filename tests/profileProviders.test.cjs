const test = require('node:test');
const assert = require('node:assert/strict');

const {
  datasetProfileSearchPath,
  inspectionState,
  parseProviderStatus,
  platformDisplayName,
  profilePlatformId,
  profilePlatformLabel,
  providerForUrl,
  providerIntegrations,
  scanMatchesPlatform,
} = require('../src/profileProviders.cjs');

const READY = {
  status: 'ready',
  providers: {
    x: { display_name: 'X', configured: true, issue: null, hosts: ['x.com', 'twitter.com'] },
    instagram: {
      display_name: 'Instagram',
      configured: false,
      issue: 'INSTAGRAM_ACCESS_TOKEN is missing.',
      hosts: ['instagram.com', 'www.instagram.com'],
    },
  },
};

test('provider status is read from profile readiness', () => {
  const { reachable, providers } = parseProviderStatus(200, READY);
  assert.equal(reachable, true);
  assert.deepEqual(Object.keys(providers), ['x', 'instagram']);
  assert.equal(providers.x.displayName, 'X');
  assert.equal(providers.instagram.configured, false);
  assert.equal(providers.instagram.issue, 'INSTAGRAM_ACCESS_TOKEN is missing.');
});

test('a 503 with no configured provider still lists the providers', () => {
  const body = {
    detail: 'Profile inspection is not configured: TWEEPY_BEARER_TOKEN is missing.',
    providers: { x: { display_name: 'X', configured: false, issue: 'TWEEPY_BEARER_TOKEN is missing.', hosts: ['x.com'] } },
  };
  const { reachable, providers } = parseProviderStatus(503, body);
  assert.equal(reachable, true);
  assert.equal(providers.x.configured, false);
  assert.equal(providers.x.issue, 'TWEEPY_BEARER_TOKEN is missing.');
});

test('older backends without provider status are treated as X only', () => {
  const ready = parseProviderStatus(200, { status: 'ready' }).providers;
  assert.deepEqual(Object.keys(ready), ['x']);
  assert.equal(ready.x.configured, true);
  assert.ok(ready.x.hosts.includes('twitter.com'));

  const missing = parseProviderStatus(503, { detail: 'Profile inspection is not configured: TWEEPY_BEARER_TOKEN is missing.' });
  assert.equal(missing.providers.x.configured, false);
  assert.match(missing.providers.x.issue, /TWEEPY_BEARER_TOKEN/);

  const down = parseProviderStatus(0, null);
  assert.equal(down.reachable, false);
  assert.equal(down.providers.x.configured, false);
});

test('profile URLs are matched to the provider that owns their host', () => {
  const { providers } = parseProviderStatus(200, READY);
  assert.equal(providerForUrl('https://X.com/example', providers).id, 'x');
  assert.equal(providerForUrl('https://www.instagram.com/example/', providers).id, 'instagram');
  assert.equal(providerForUrl('https://github.com/example', providers), null);
  assert.equal(providerForUrl('not a url', providers), null);
});

test('inspection is offered only for configured providers', () => {
  const { providers } = parseProviderStatus(200, READY);
  assert.deepEqual(inspectionState('https://x.com/example', providers), {
    available: true, provider: providers.x, reason: null,
  });
  const instagram = inspectionState('https://instagram.com/example', providers);
  assert.equal(instagram.available, false);
  assert.equal(instagram.provider.id, 'instagram');
  assert.match(instagram.reason, /^Instagram profile lookups are not configured: INSTAGRAM_ACCESS_TOKEN/);
  assert.deepEqual(inspectionState('https://github.com/example', providers), {
    available: false, provider: null, reason: null,
  });
});

test('live and imported records show their own platform', () => {
  const { providers } = parseProviderStatus(200, READY);
  const live = { source_type: 'live', platform: 'instagram' };
  assert.equal(profilePlatformId(live), 'instagram');
  assert.equal(profilePlatformLabel(live, providers), 'Instagram');
  assert.equal(profilePlatformLabel({ source_type: 'live', platform: 'x' }, providers), 'X');
  assert.equal(profilePlatformLabel({ source_type: 'live' }, providers), 'Profile');

  const imported = { source_type: 'dataset', platform: 'Twitter', platform_id: 'x' };
  assert.equal(profilePlatformId(imported), 'x');
  assert.equal(profilePlatformLabel(imported, providers), 'Twitter');
  assert.equal(profilePlatformLabel({ source_type: 'dataset' }, providers), 'Imported');
  // An imported row whose platform came only from its URL has an id but no label.
  assert.equal(profilePlatformLabel({ source_type: 'dataset', platform: null, platform_id: 'instagram' }, providers), 'Instagram');
  assert.equal(profilePlatformLabel({ source_type: 'dataset', platform: '', platform_id: 'github' }, providers), 'GitHub');
  // The dataset service stores "Imported" when a row has no platform label.
  assert.equal(profilePlatformLabel({ source_type: 'dataset', platform: 'Imported', platform_id: 'instagram' }, providers), 'Instagram');
  assert.equal(profilePlatformLabel({ source_type: 'dataset', platform: 'Imported', platform_id: null }, providers), 'Imported');
});

test('platform names fall back to a readable form of the id', () => {
  assert.equal(platformDisplayName('tiktok'), 'TikTok');
  assert.equal(platformDisplayName('example-network'), 'Example Network');
  assert.equal(platformDisplayName(null), null);
});

test('the platform filter applies to live scans and dataset searches', () => {
  const { providers } = parseProviderStatus(200, READY);
  const scan = { title: 'X', profile_uri: 'https://x.com/example' };
  assert.equal(scanMatchesPlatform(scan, 'all', providers), true);
  assert.equal(scanMatchesPlatform(scan, 'x', providers), true);
  assert.equal(scanMatchesPlatform(scan, 'instagram', providers), false);
  assert.equal(scanMatchesPlatform({ title: 'GitHub', profile_uri: 'https://github.com/example' }, 'github', providers), true);

  assert.equal(datasetProfileSearchPath('ada lovelace'), '/datasets/search/profiles?query=ada+lovelace&fuzzy=true');
  assert.equal(
    datasetProfileSearchPath('ada', 'instagram'),
    '/datasets/search/profiles?query=ada&fuzzy=true&platform=instagram',
  );
});

test('integration cards keep X behavior and mark other providers optional', () => {
  const cards = providerIntegrations(parseProviderStatus(200, READY), 200, { x: true });
  assert.deepEqual(cards.map((card) => [card.id, card.configured, card.reachable, card.optional]), [
    ['x', true, true, false],
    ['instagram', false, true, true],
  ]);
  assert.equal(cards[1].issue, 'INSTAGRAM_ACCESS_TOKEN is missing.');

  const missing = providerIntegrations(parseProviderStatus(503, { detail: 'not configured' }), 503, { x: false });
  assert.deepEqual(missing.map((card) => [card.id, card.configured, card.reachable]), [['x', false, false]]);
});
