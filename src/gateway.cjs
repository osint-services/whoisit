const https = require('node:https');
const fs = require('node:fs/promises');
const { randomBytes } = require('node:crypto');
const { parseEnv } = require('./integrationConfig.cjs');

const keys = ['DESKTOP_API_TOKEN', 'PHONE_SEARCH_API_TOKEN'];

// Both desktop launchers and the development start script use the same Compose settings.
async function prepareGateway(envPath) {
  const file = await fs.open(envPath, 'a+', 0o600);
  try {
    await file.chmod(0o600);
    const values = parseEnv(await file.readFile('utf8'));
    const additions = [];
    for (const key of keys) {
      if (!process.env[key] && !values[key]) {
        values[key] = randomBytes(32).toString('hex');
        additions.push(key + '=' + values[key]);
      }
      values[key] = process.env[key] || values[key];
      if (!/^[A-Za-z0-9._~-]{32,}$/.test(values[key])) throw new Error('Invalid ' + key);
    }
    if (values[keys[0]] === values[keys[1]]) throw new Error('Gateway credentials must be distinct');
    if (additions.length) await file.writeFile('\n' + additions.join('\n') + '\n');
    return values.DESKTOP_API_TOKEN;
  } finally {
    await file.close();
  }
}

// Resolve both values against one container ID so a recreation cannot mix identities.
async function readGatewayPeer(runDocker, composeArgs, cwd) {
  const id = await runDocker([...composeArgs, 'ps', '--status', 'running', '--quiet', 'proxy'], { cwd });
  if (!/^[a-f0-9]{12,64}$/.test(id)) throw new Error('Expected one running Compose proxy');
  const binding = await runDocker(['port', id, '443/tcp']);
  const port = /^127\.0\.0\.1:(\d+)$/.exec(binding)?.[1];
  if (!port || Number(port) < 1 || Number(port) > 65535) throw new Error('Expected a loopback TLS port');
  const ca = await runDocker(['exec', id, 'cat', '/etc/nginx/desktop.crt']);
  if (!ca.startsWith('-----BEGIN CERTIFICATE-----')) throw new Error('Gateway certificate unavailable');
  return { port: Number(port), ca };
}

async function gatewayRequest({ port, ca, token }, path, options = {}) {
  const origin = 'https://127.0.0.1:' + port;
  const url = new URL(path, origin);
  if (!path.startsWith('/') || url.origin !== new URL(origin).origin || url.username || url.password) {
    throw new Error('Expected a local platform API path');
  }
  const headers = { Accept: 'application/json', Authorization: 'Bearer ' + token };
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: options.method || 'GET', headers, ca, rejectUnauthorized: true, agent: false,
    }, resolve);
    req.on('error', reject);
    req.end(options.body);
  });
  response.setEncoding('utf8');
  let body = '';
  for await (const chunk of response) body += chunk;
  let data = null;
  try { data = JSON.parse(body); } catch { /* Empty and non-JSON error responses. */ }
  return { status: response.statusCode, data };
}

module.exports = { prepareGateway, readGatewayPeer, gatewayRequest };
