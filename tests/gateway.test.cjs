const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const https = require('node:https');
const { execFileSync } = require('node:child_process');
const { prepareGateway, readGatewayPeer, gatewayRequest } = require('../src/gateway.cjs');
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

test('gateway discovery takes the TLS binding and certificate from the same running proxy', async () => {
  const id = 'a'.repeat(64);
  const cert = '-----BEGIN CERTIFICATE-----';
  const calls = [];
  const compose = ['compose', '--file', '/platform/docker-compose.yml'];
  const discover = binding => readGatewayPeer(async args => {
    calls.push(args);
    if (args[0] === 'compose') return id;
    if (args[0] === 'port') return binding;
    return cert;
  }, compose, '/platform');
  assert.deepEqual(await discover('127.0.0.1:49152'), { port: 49152, ca: cert });
  assert.deepEqual(calls, [
    [...compose, 'ps', '--status', 'running', '--quiet', 'proxy'],
    ['port', id, '443/tcp'], ['exec', id, 'cat', '/etc/nginx/desktop.crt'],
  ]);
  await assert.rejects(discover('0.0.0.0:49152'), /loopback/);
});

test('a replacement loopback listener receives no HTTP request or credential', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gateway-tls-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  async function certificate(name) {
    const keyPath = path.join(dir, name + '.key');
    const certPath = path.join(dir, name + '.crt');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
      '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1',
      '-keyout', keyPath, '-out', certPath], { stdio: 'ignore' });
    return { key: await fs.readFile(keyPath), cert: await fs.readFile(certPath) };
  }
  const expected = await certificate('proxy');
  const other = await certificate('other');
  const received = [];
  const server = https.createServer(other, (req, res) => {
    received.push(req.headers.authorization);
    res.end('[]');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const gateway = { token: 'test-only', ca: expected.cert, port: server.address().port };
  await assert.rejects(gatewayRequest(gateway, '/datasets'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
  assert.deepEqual(received, []);
  server.setSecureContext(expected);
  for (const url of ['//example.test/path', 'https://example.test/path', '//127.0.0.1:81']) {
    await assert.rejects(gatewayRequest(gateway, url), /local platform/);
  }
  assert.deepEqual(await gatewayRequest(gateway, '/datasets', { headers: { Authorization: 'other' } }),
    { status: 200, data: [] });
  assert.deepEqual(received, ['Bearer test-only']);
});
