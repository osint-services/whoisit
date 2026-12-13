const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  getConfiguredIntegrations,
  getPlatformRootCandidates,
  parseEnv,
  servicesForCredentials,
  updateEnvContent,
  validateCredentialUpdates,
} = require('../src/integrationConfig.cjs');

test('finds candidates deep enough for packaged Electron layouts', () => {
  const appPath = '/code/platform/whoisit/out/whoisit-linux-x64/resources/app.asar';
  assert.ok(getPlatformRootCandidates(appPath, path).includes('/code/platform'));
});

test('detects configured integrations without exposing values', () => {
  const state = getConfiguredIntegrations(
    'TWEEPY_BEARER_TOKEN=real-bearer-token-that-is-long\n'
    + 'TWILIO_ACCOUNT_SID=AC1234567890123456\n'
    + 'TWILIO_AUTH_TOKEN=1234567890123456\n',
  );
  assert.deepEqual(state, { x: true, instagram: false, twilio: true });
  assert.equal('TWEEPY_BEARER_TOKEN' in state, false);
});

test('treats example placeholders as unconfigured', () => {
  assert.deepEqual(
    getConfiguredIntegrations(
      'TWEEPY_BEARER_TOKEN=your_tweepy_bearer_token\n'
      + 'TWILIO_ACCOUNT_SID=your_twilio_account_sid\n',
    ),
    { x: false, instagram: false, twilio: false },
  );
});

test('updates known values while preserving comments and unrelated settings', () => {
  const result = updateEnvContent(
    '# Existing configuration\nOTHER=value\nTWEEPY_BEARER_TOKEN=old-value-that-is-long\n',
    {
      TWEEPY_BEARER_TOKEN: 'new-value-that-is-long-enough',
      TWILIO_ACCOUNT_SID: 'AC1234567890123456',
    },
  );
  const parsed = parseEnv(result.content);
  assert.match(result.content, /# Existing configuration/);
  assert.equal(parsed.OTHER, 'value');
  assert.equal(parsed.TWEEPY_BEARER_TOKEN, 'new-value-that-is-long-enough');
  assert.equal(parsed.TWILIO_ACCOUNT_SID, 'AC1234567890123456');
  assert.deepEqual(result.updatedKeys, [
    'TWEEPY_BEARER_TOKEN',
    'TWILIO_ACCOUNT_SID',
  ]);
});

test('blank values keep existing credentials and malformed values are rejected', () => {
  assert.deepEqual(validateCredentialUpdates({ TWEEPY_BEARER_TOKEN: '' }), {});
  assert.throws(
    () => validateCredentialUpdates({ TWEEPY_BEARER_TOKEN: 'short' }),
    /incomplete/,
  );
  assert.throws(
    () => validateCredentialUpdates({ TWILIO_ACCOUNT_SID: 'SK1234567890123456' }),
    /start with AC/,
  );
  assert.throws(
    () => validateCredentialUpdates({ TWILIO_AUTH_TOKEN: 'valid-token-value\nINJECTED=x' }),
    /invalid characters/,
  );
});

test('instagram credentials are detected, validated and saved', () => {
  assert.equal(getConfiguredIntegrations(
    'INSTAGRAM_ACCESS_TOKEN=instagram-token-that-is-long\nINSTAGRAM_BUSINESS_ACCOUNT_ID=17841400000000000\n',
  ).instagram, true);
  assert.equal(getConfiguredIntegrations('INSTAGRAM_ACCESS_TOKEN=instagram-token-that-is-long\n').instagram, false);

  assert.throws(() => validateCredentialUpdates({ INSTAGRAM_ACCESS_TOKEN: 'short' }), /incomplete/);
  assert.throws(() => validateCredentialUpdates({ INSTAGRAM_BUSINESS_ACCOUNT_ID: 'fixture.studio' }), /numeric ID/);
  assert.throws(
    () => validateCredentialUpdates({ INSTAGRAM_ACCESS_TOKEN: 'instagram-token-that-is-long\nINJECTED=x' }),
    /invalid characters/,
  );

  const result = updateEnvContent('', {
    INSTAGRAM_ACCESS_TOKEN: 'instagram-token-that-is-long',
    INSTAGRAM_BUSINESS_ACCOUNT_ID: ' 17841400000000000 ',
  });
  assert.equal(parseEnv(result.content).INSTAGRAM_BUSINESS_ACCOUNT_ID, '17841400000000000');
  assert.deepEqual(result.updatedKeys, ['INSTAGRAM_ACCESS_TOKEN', 'INSTAGRAM_BUSINESS_ACCOUNT_ID']);
});

test('saving credentials restarts only the services that read them', () => {
  assert.deepEqual(servicesForCredentials(['INSTAGRAM_ACCESS_TOKEN', 'INSTAGRAM_BUSINESS_ACCOUNT_ID']), ['profile_search']);
  assert.deepEqual(servicesForCredentials(['INSTAGRAM_APP_SECRET']), ['profile_search']);
  assert.deepEqual(servicesForCredentials(['TWEEPY_BEARER_TOKEN', 'INSTAGRAM_ACCESS_TOKEN']), ['profile_search', 'social_mapping']);
  assert.deepEqual(servicesForCredentials(['TWILIO_AUTH_TOKEN']), ['phone_search']);
});

test('the optional Meta app secret is validated and saved without changing readiness', () => {
  assert.throws(() => validateCredentialUpdates({ INSTAGRAM_APP_SECRET: 'short' }), /incomplete/);
  assert.throws(
    () => validateCredentialUpdates({ INSTAGRAM_APP_SECRET: '0123456789abcdef0123456789abcdef\nINJECTED=x' }),
    /invalid characters/,
  );
  const result = updateEnvContent(
    'INSTAGRAM_ACCESS_TOKEN=instagram-token-that-is-long\nINSTAGRAM_BUSINESS_ACCOUNT_ID=17841400000000000\n',
    { INSTAGRAM_APP_SECRET: ' 0123456789abcdef0123456789abcdef ' },
  );
  assert.equal(parseEnv(result.content).INSTAGRAM_APP_SECRET, '0123456789abcdef0123456789abcdef');
  assert.deepEqual(result.updatedKeys, ['INSTAGRAM_APP_SECRET']);
  assert.equal(getConfiguredIntegrations(result.content).instagram, true);
  assert.equal(getConfiguredIntegrations('INSTAGRAM_APP_SECRET=0123456789abcdef0123456789abcdef\n').instagram, false);
});
