const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { prepareGateway, gatewayRequest } = require('../src/gateway.cjs');
const { parseEnv } = require('../src/integrationConfig.cjs');

test('upgrade provisions separate private credentials and retains settings on restart', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gateway-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, '.env');
  await fs.writeFile(file, 'CERTIFICATE_INVENTORY_DOMAINS=example.test');
  const token = await prepareGateway(file);
  assert.equal(await prepareGateway(file), token);
  const settings = parseEnv(await fs.readFile(file, 'utf8'));
  assert.equal(settings.CERTIFICATE_INVENTORY_DOMAINS, 'example.test');
  assert.equal(settings.DESKTOP_API_TOKEN || process.env.DESKTOP_API_TOKEN, token);
  assert.notEqual(settings.PHONE_SEARCH_API_TOKEN || process.env.PHONE_SEARCH_API_TOKEN, token);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test('desktop main process owns the destination, credentials and redirect policy', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  for (const url of ['//example.test/path', 'https://example.test/path', '//127.0.0.1:81']) {
    await assert.rejects(gatewayRequest('desktop-secret', url));
  }
  assert.equal(fetch.mock.callCount(), 0);
  await gatewayRequest('desktop-secret', '/datasets?limit=1', { headers: { Authorization: 'other' } });
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url.href, 'http://127.0.0.1/datasets?limit=1');
  assert.equal(init.headers.Authorization, 'Bearer desktop-secret');
  assert.equal(init.redirect, 'error');
});
