#!/usr/bin/env node
// Dependency audit gate. Runs `npm audit --include=dev` and fails on any high or
// critical advisory that is not listed in audit-allowlist.json, or whose
// allowlist entry has expired. Moderate and lower findings do not fail, as with
// `npm audit --audit-level=high`.
//
// Each allowlist entry names one advisory (GHSA id), the package, a reason, and
// an expiry date no more than MAX_DAYS ahead, so an exception has to be
// reviewed again instead of staying forever. An entry whose advisory no longer
// appears is reported as stale and should be deleted.
//
// Usage: node scripts/audit-gate.cjs [--allowlist file] [--report npm-audit.json] [--json-out file]
//   --report    read an existing `npm audit --json` report instead of running npm
//   --json-out  also write the raw audit report to this file
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MAX_DAYS = 180;
const FAILING = new Set(['high', 'critical']);
const DAY_MS = 24 * 60 * 60 * 1000;

const parseDay = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN);

// The high and critical advisories in an npm audit report, keyed by GHSA id.
// Packages that are only high because they depend on a vulnerable package
// carry no advisory of their own, so the advisories are the ones to gate on.
function advisoriesIn(report) {
  const found = new Map();
  for (const vulnerability of Object.values(report.vulnerabilities || {})) {
    for (const via of vulnerability.via || []) {
      if (typeof via !== 'object' || !FAILING.has(via.severity)) continue;
      const id = String(via.url || '').split('/').pop() || String(via.source);
      found.set(id, { id, package: via.name, severity: via.severity, title: via.title, url: via.url });
    }
  }
  return found;
}

function validateAllowlist(allowlist, today) {
  const problems = [];
  const seen = new Set();
  for (const [index, entry] of (Array.isArray(allowlist) ? allowlist : []).entries()) {
    const label = `allowlist entry ${index + 1}${entry && entry.id ? ` (${entry.id})` : ''}`;
    if (!entry || !/^GHSA-[\w-]+$/.test(entry.id || '')) problems.push(`${label}: id must be a GHSA id`);
    else if (seen.has(entry.id)) problems.push(`${label}: duplicate id`);
    else seen.add(entry.id);
    if (!entry || !entry.package) problems.push(`${label}: package is required`);
    if (!entry || !String(entry.reason || '').trim()) problems.push(`${label}: reason is required`);
    const expires = parseDay(entry && entry.expires);
    if (Number.isNaN(expires)) problems.push(`${label}: expires must be YYYY-MM-DD`);
    else if (expires > today + MAX_DAYS * DAY_MS) problems.push(`${label}: expires more than ${MAX_DAYS} days ahead`);
  }
  if (!Array.isArray(allowlist)) problems.push('the allowlist must be a JSON array');
  return problems;
}

// today is a UTC midnight timestamp. An entry is valid through its expiry date.
function evaluate(report, allowlist, today) {
  const result = { allowed: [], blocking: [], expired: [], stale: [], invalid: validateAllowlist(allowlist, today), error: null };
  if (!report || report.error || !report.vulnerabilities) {
    result.error = (report && report.error && report.error.summary) || 'the audit report is missing or incomplete';
    return result;
  }
  const entries = new Map((Array.isArray(allowlist) ? allowlist : []).map((entry) => [entry && entry.id, entry]));
  const advisories = advisoriesIn(report);
  for (const advisory of advisories.values()) {
    const entry = entries.get(advisory.id);
    if (!entry) result.blocking.push(advisory);
    else if (parseDay(entry.expires) < today) result.expired.push({ ...advisory, expires: entry.expires });
    else result.allowed.push({ ...advisory, expires: entry.expires, reason: entry.reason });
  }
  for (const entry of entries.values()) {
    if (entry && !advisories.has(entry.id)) result.stale.push(entry);
  }
  return result;
}

const failed = (result) => Boolean(result.error || result.invalid.length || result.blocking.length || result.expired.length);

function report(result) {
  const lines = [];
  if (result.error) lines.push(`Audit could not be evaluated: ${result.error}`);
  for (const problem of result.invalid) lines.push(`Invalid ${problem}`);
  for (const a of result.blocking) lines.push(`BLOCKING ${a.id} ${a.package} (${a.severity}): ${a.title} ${a.url}`);
  for (const a of result.expired) lines.push(`EXPIRED  ${a.id} ${a.package}: allowlisted until ${a.expires}. Fix it or review the exception. ${a.url}`);
  for (const a of result.allowed) lines.push(`allowed  ${a.id} ${a.package} until ${a.expires}: ${a.reason}`);
  for (const e of result.stale) lines.push(`stale    ${e.id} ${e.package} is no longer reported; remove it from the allowlist`);
  lines.push(failed(result)
    ? 'Audit gate failed.'
    : `Audit gate passed: no unlisted high or critical advisories (${result.allowed.length} allowlisted).`);
  return lines.join('\n');
}

function main(argv) {
  const option = (name) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : undefined; };
  const allowlistPath = option('--allowlist') || path.join(__dirname, '..', 'audit-allowlist.json');
  let allowlist;
  try {
    allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf8'));
  } catch (error) {
    console.error(`Cannot read ${allowlistPath}: ${error.message}`);
    return 2;
  }
  let raw;
  if (option('--report')) {
    raw = fs.readFileSync(option('--report'), 'utf8');
  } else {
    // npm exits non-zero when it finds anything, so judge the report, not the status.
    raw = spawnSync('npm', ['audit', '--include=dev', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;
  }
  if (option('--json-out')) fs.writeFileSync(option('--json-out'), raw);
  let parsed = null;
  try { parsed = JSON.parse(raw); } catch { parsed = null; }
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const result = evaluate(parsed, allowlist, today);
  console.log(report(result));
  return failed(result) ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { advisoriesIn, evaluate, failed, parseDay, MAX_DAYS };
