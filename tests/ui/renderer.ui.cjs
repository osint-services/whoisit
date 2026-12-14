// Drives the built renderer in headless Chromium against recorded service
// responses. It checks what unit tests cannot: that the pages render without
// errors, that panel grids line up, and that provider state, platform labels
// and the X credits note show correctly with only X configured and with
// X and Instagram configured.
//
// Run with `npm run test:ui`. Locally, point CHROMIUM_PATH at a Chromium
// binary if Playwright's own browser is not installed; CI runs
// `npx playwright install --with-deps chromium` first.
//
// tests/ui/fixtures/{x,both}.json hold the profile_search /readyz answer and
// the profile_search and dataset_service responses the app requests, captured
// from the real services with synthetic accounts and Instagram Graph API
// fixtures. Re-capture them when those response shapes change.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');

const ROOT = path.join(__dirname, '../..');
const { parseProviderStatus, providerIntegrations } = require(path.join(ROOT, 'src/profileProviders.cjs'));
const { getConfiguredIntegrations } = require(path.join(ROOT, 'src/integrationConfig.cjs'));

const MODES = {
  x: {
    name: 'only X configured',
    env: 'TWEEPY_BEARER_TOKEN=fixture-x-bearer-token\n',
  },
  both: {
    name: 'X and Instagram configured',
    env: 'TWEEPY_BEARER_TOKEN=fixture-x-bearer-token\nINSTAGRAM_ACCESS_TOKEN=fixture-instagram-token\n'
      + 'INSTAGRAM_BUSINESS_ACCOUNT_ID=17841400000000000\nINSTAGRAM_APP_SECRET=fixture-app-secret\n',
  },
};

const profile = (title, uri) => ({ title, profile_uri: uri, validation_uri: uri, is_valid_profile: true });
const SCAN = [
  profile('X', 'https://x.com/fixture_studio'),
  profile('Instagram', 'https://www.instagram.com/fixture.studio/'),
  profile('GitHub', 'https://github.com/fixture_studio'),
];
const X_CREDITS_NOTE = 'has no credits';

const loadFixture = (mode) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `${mode}.json`), 'utf8'));

function buildRenderer(outDir) {
  const config = require(path.join(ROOT, 'webpack.renderer.config.js'));
  return new Promise((resolve, reject) => {
    webpack({
      ...config,
      mode: 'development',
      devtool: false,
      context: ROOT,
      entry: path.join(ROOT, 'src/renderer.js'),
      output: { path: outDir, filename: 'renderer.js', publicPath: '/' },
      resolve: { extensions: ['.js', '.jsx', '.cjs', '.json'] },
      plugins: [new HtmlWebpackPlugin({ template: path.join(ROOT, 'src/index.html') })],
    }, (error, stats) => {
      if (error) return reject(error);
      if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })));
      return resolve();
    });
  });
}

function serve(dir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const file = path.join(dir, decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
      const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dir, 'index.html');
      res.setHeader('content-type', target.endsWith('.js') ? 'text/javascript' : 'text/html');
      fs.createReadStream(target).pipe(res);
    }).listen(0, '127.0.0.1', () => resolve(server));
  });
}

// Answers the calls the renderer makes through window.electronAPI. Status and
// integration answers come from Whoisit's own main-process helpers, fed by the
// recorded /readyz; other requests replay the recorded responses.
function bridgeFor(mode) {
  const fixture = loadFixture(mode);
  const providers = () => ({ status: fixture.readyz.status, ...parseProviderStatus(fixture.readyz.status, fixture.readyz.data) });
  return async (kind, arg, options) => {
    if (kind === 'ensure') return { ready: true, message: 'Platform services are ready.' };
    if (kind === 'providers') return providers();
    if (kind === 'integrations') {
      const p = providers();
      return {
        platformRootAvailable: true,
        integrations: [
          ...providerIntegrations(p, p.status || null, getConfiguredIntegrations(MODES[mode].env)),
          { id: 'twilio', name: 'Twilio Lookup', client: 'Twilio SDK', configured: false, reachable: true, statusCode: 200 },
          { id: 'datasets', name: 'Local datasets', client: 'SQLite', configured: true, reachable: true, statusCode: 200 },
          { id: 'mapping', name: 'Social Mapping', client: 'GeoJSON / Leaflet', configured: true, reachable: true, statusCode: 200 },
        ],
      };
    }
    if (kind === 'request') {
      if (arg.startsWith('/scan/')) return { status: 200, data: SCAN };
      if (arg.startsWith('/focus/readyz')) return fixture.readyz;
      const recorded = fixture.responses[`${(options && options.method) || 'GET'} ${arg}`];
      return recorded || { status: 404, data: { detail: `No recorded response for ${arg}` } };
    }
    throw new Error(`Unknown bridge call ${kind}`);
  };
}

// A legacy Grid container pulls back by its items' padding with a negative
// margin. Reports the containers where something overrode that margin.
const misplacedGrids = (page) => page.evaluate(() => [...document.querySelectorAll('.MuiGrid-container')].flatMap((grid) => {
  const item = [...grid.children].find((child) => child.classList.contains('MuiGrid-item'));
  if (!item) return [];
  const grid_ = getComputedStyle(grid);
  const item_ = getComputedStyle(item);
  const near = (a, b) => Math.abs(a - b) < 0.5;
  if (near(parseFloat(grid_.marginLeft), -parseFloat(item_.paddingLeft))
    && near(parseFloat(grid_.marginTop), -parseFloat(item_.paddingTop))) return [];
  return [`grid starting "${(grid.innerText || '').trim().split('\n')[0].slice(0, 40)}" has margin ${grid_.marginLeft}/${grid_.marginTop}`];
}));

let browser;
let server;
let outDir;

test.before(async () => {
  outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whoisit-ui-'));
  await buildRenderer(outDir);
  server = await serve(outDir);
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
});

test.after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
  if (outDir) fs.rmSync(outDir, { recursive: true, force: true });
});

async function openApp(mode) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Nothing outside the local page is needed, and CI should not depend on it.
  await page.route((url) => !['127.0.0.1', 'localhost'].includes(url.hostname), (route) => route.abort());
  await page.exposeFunction('__bridge', bridgeFor(mode));
  await page.addInitScript(() => {
    // Electron Forge provides __dirname to the renderer bundle; a browser does not.
    window.__dirname = '/';
    window.electronAPI = {
      request: (p, o) => window.__bridge('request', p, o),
      checkPlatform: () => window.__bridge('ensure'),
      ensurePlatform: () => window.__bridge('ensure'),
      getIntegrations: () => window.__bridge('integrations'),
      getProfileProviders: () => window.__bridge('providers'),
      saveIntegrations: () => Promise.reject(new Error('Saving is disabled in this test.')),
    };
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.getByText('Services online').waitFor();
  return { page, errors };
}

async function search(page) {
  await page.getByRole('tab', { name: 'Search' }).click();
  await page.getByLabel('Username or phone number').fill('fixture_studio');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByText('https://github.com/fixture_studio').first().waitFor();
}

const inspectButton = (page, uri) => page
  .locator('div', { hasText: uri })
  .filter({ has: page.getByRole('button', { name: 'Inspect profile' }) })
  .last()
  .getByRole('button', { name: 'Inspect profile' });

const platformOptions = async (page) => {
  await page.getByRole('combobox', { name: /^Platform/ }).click();
  const options = await page.getByRole('option').allInnerTexts();
  await page.keyboard.press('Escape');
  return options;
};

for (const [mode, { name }] of Object.entries(MODES)) {
  test.describe(name, () => {
    let page;
    let errors;
    test.before(async () => ({ page, errors } = await openApp(mode)));
    test.after(async () => { if (page) await page.close(); });

    test('every tab renders with aligned grids and no page errors', async () => {
      const tabs = page.getByRole('tablist').first().getByRole('tab');
      assert.ok(await tabs.count() >= 5, 'expected the main tabs');
      for (let index = 0; index < await tabs.count(); index += 1) {
        const label = (await tabs.nth(index).textContent()).trim();
        await tabs.nth(index).click();
        await page.waitForTimeout(400);
        assert.deepEqual(await misplacedGrids(page), [], `misplaced grids on the ${label} tab`);
      }
      assert.deepEqual(errors, []);
    });

    test('Integrations reports Instagram according to its configuration', async () => {
      await page.getByRole('tab', { name: 'Integrations' }).click();
      await page.getByText('Instagram', { exact: true }).first().waitFor();
      if (mode === 'x') {
        await page.getByText('Optional · not configured').waitFor();
        assert.equal(await page.getByText('Connected', { exact: true }).count() > 0, true, 'X should be connected');
      } else {
        assert.equal(await page.getByText('Optional · not configured').count(), 0);
        assert.equal(await page.getByText('Connected', { exact: true }).count() >= 2, true, 'X and Instagram should both be connected');
      }
      assert.deepEqual(await misplacedGrids(page), []);
    });

    test('search results offer inspection only where a provider is configured', async () => {
      await search(page);
      assert.deepEqual(await misplacedGrids(page), []);
      assert.equal(await inspectButton(page, 'https://x.com/fixture_studio').isEnabled(), true);
      assert.equal(await inspectButton(page, 'https://www.instagram.com/fixture.studio/').isEnabled(), mode === 'both');
      assert.equal(await page.getByText('https://github.com/fixture_studio').first().isVisible(), true);
    });

    test('the X credits note appears only on the X result', async () => {
      assert.equal(await page.getByText(X_CREDITS_NOTE).count(), 1);
    });

    test('the platform filter lists every supported platform', async () => {
      assert.deepEqual(await platformOptions(page), ['All platforms', 'X', 'Instagram']);
    });

    test('imported profiles are named after their platform, not "Imported"', async () => {
      const text = await page.locator('body').innerText();
      assert.match(text, /Instagram · @fixture\.studio/);
      assert.match(text, /Twitter · @fixture_studio/, 'a label the dataset provides is kept');
      assert.doesNotMatch(text, /Imported · @/, 'the "Imported" placeholder should be replaced by the platform name');
    });

    if (mode === 'both') {
      test('inspecting an Instagram result shows Instagram details and no X note', async () => {
        await inspectButton(page, 'https://www.instagram.com/fixture.studio/').click();
        await page.getByText('Synthetic business account used in tests.').first().waitFor();
        await page.getByText('Live Instagram lookup').waitFor();
        await page.getByText('followers count', { exact: false }).first().waitFor();
        assert.equal(await page.getByText(X_CREDITS_NOTE).count(), 1, 'the note belongs to the X result only');
        assert.deepEqual(await misplacedGrids(page), []);
        assert.deepEqual(errors, []);
      });

      test('filtering by Instagram narrows the results to Instagram', async () => {
        await page.getByRole('combobox', { name: /^Platform/ }).click();
        await page.getByRole('option', { name: 'Instagram', exact: true }).click();
        await page.getByRole('button', { name: 'Search', exact: true }).click();
        await page.getByText('Instagram · @fixture.studio').waitFor();
        assert.equal(await page.getByText('Twitter · @fixture_studio').count(), 0);
        assert.equal(await page.getByText('https://x.com/fixture_studio').count(), 0);
        assert.equal(await page.getByText('https://github.com/fixture_studio').count(), 0);
        assert.deepEqual(errors, []);
      });
    }
  });
}
