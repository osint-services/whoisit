const test = require('node:test');
const assert = require('node:assert/strict');
const { advisoriesIn, evaluate, failed, parseDay } = require('../scripts/audit-gate.cjs');

const TODAY = parseDay('2026-12-31');
const advisory = (name, id, severity = 'high') => ({
  source: 1, name, dependency: name, title: `${name} problem`, url: `https://github.com/advisories/${id}`, severity, range: '*',
});
const report = (...advisories) => ({
  auditReportVersion: 2,
  vulnerabilities: Object.fromEntries(advisories.map((a, i) => [`${a.name}-${i}`, { name: a.name, severity: a.severity, via: [a] }])),
});
const entry = (id, expires = '2027-03-31', extra = {}) => ({ id, package: 'pkg', reason: 'build-time only', expires, ...extra });

test('only high and critical advisories are gated, keyed by GHSA id', () => {
  const found = advisoriesIn(report(advisory('a', 'GHSA-aaaa-bbbb-cccc'), advisory('b', 'GHSA-dddd-eeee-ffff', 'moderate'), advisory('c', 'GHSA-gggg-hhhh-iiii', 'critical')));
  assert.deepEqual([...found.keys()].sort(), ['GHSA-aaaa-bbbb-cccc', 'GHSA-gggg-hhhh-iiii']);
});

test('packages that are high only through a dependency carry no advisory of their own', () => {
  const chained = { vulnerabilities: { parent: { name: 'parent', severity: 'high', via: ['child'] } } };
  assert.equal(advisoriesIn(chained).size, 0);
});

test('an allowlisted advisory passes', () => {
  const result = evaluate(report(advisory('a', 'GHSA-aaaa-bbbb-cccc')), [entry('GHSA-aaaa-bbbb-cccc')], TODAY);
  assert.equal(failed(result), false);
  assert.equal(result.allowed.length, 1);
});

test('an advisory that is not allowlisted blocks', () => {
  const result = evaluate(report(advisory('a', 'GHSA-aaaa-bbbb-cccc')), [], TODAY);
  assert.equal(failed(result), true);
  assert.equal(result.blocking[0].id, 'GHSA-aaaa-bbbb-cccc');
});

test('an entry is valid through its expiry date and blocks the day after', () => {
  const r = report(advisory('a', 'GHSA-aaaa-bbbb-cccc'));
  assert.equal(failed(evaluate(r, [entry('GHSA-aaaa-bbbb-cccc', '2026-12-31')], TODAY)), false);
  const result = evaluate(r, [entry('GHSA-aaaa-bbbb-cccc', '2026-12-30')], TODAY);
  assert.equal(failed(result), true);
  assert.equal(result.expired.length, 1);
});

test('an allowlist entry whose advisory is gone is reported as stale but does not fail', () => {
  const result = evaluate(report(), [entry('GHSA-aaaa-bbbb-cccc')], TODAY);
  assert.equal(failed(result), false);
  assert.equal(result.stale.length, 1);
});

test('an entry needs a GHSA id, a reason, a package, a real date and a horizon of at most 180 days', () => {
  const r = report();
  for (const bad of [
    entry('not-an-id'),
    entry('GHSA-aaaa-bbbb-cccc', '2027-03-31', { reason: '  ' }),
    entry('GHSA-aaaa-bbbb-cccc', '2027-03-31', { package: '' }),
    entry('GHSA-aaaa-bbbb-cccc', 'soon'),
    entry('GHSA-aaaa-bbbb-cccc', '2027-12-31'),
  ]) {
    assert.equal(failed(evaluate(r, [bad], TODAY)), true, JSON.stringify(bad));
  }
  assert.equal(failed(evaluate(r, [entry('GHSA-aaaa-bbbb-cccc'), entry('GHSA-aaaa-bbbb-cccc')], TODAY)), true, 'duplicate ids');
  assert.equal(failed(evaluate(r, { not: 'an array' }, TODAY)), true);
});

test('an audit that could not run fails instead of passing', () => {
  for (const broken of [null, {}, { error: { summary: 'getaddrinfo ENOTFOUND registry.npmjs.org' } }]) {
    const result = evaluate(broken, [], TODAY);
    assert.equal(failed(result), true);
    assert.ok(result.error);
  }
});
