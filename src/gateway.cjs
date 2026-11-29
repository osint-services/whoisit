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

async function gatewayRequest(token, path, options = {}) {
  const origin = 'http://127.0.0.1';
  const url = new URL(path, origin);
  if (!path.startsWith('/') || url.origin !== origin || url.username || url.password) {
    throw new Error('Expected a local platform API path');
  }
  const headers = { Accept: 'application/json', Authorization: 'Bearer ' + token };
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(url, {
    method: options.method || 'GET', body: options.body, headers, redirect: 'error',
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

module.exports = { prepareGateway, gatewayRequest };
