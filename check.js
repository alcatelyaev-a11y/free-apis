#!/usr/bin/env node
'use strict';
// Availability checks for providers from health.config.json.
//
// Rules:
// - API keys come ONLY from environment variables named in config (key_env).
//   Providers without a key in env are skipped and never recorded as unavailable.
// - A minimal POST <base_url>/chat/completions with max_tokens=1 is sent.
// - Result classification: ok | rate_limited (429) | auth_error (our key/request
//   problem: 400/401/403/404/422) | server_error (5xx) | timeout.
// - rate_limited and auth_error are recorded but NOT counted as provider downtime:
//   they are excluded from the uptime denominator.
// - Retries once on timeout or 5xx (2 attempts total).
// - Raw history is kept for 30 days in HEALTH_HISTORY_DIR/history.json (default
//   health/history.json, outside the main branch; see .github/workflows/health.yml).
// - Fewer than 24 counted measurements in 30 days -> "мало данных" (no percentage).
// - Median latency is computed from ok measurements only.
// - The API key is never written to files, stdout/stderr or history.
// - Response bodies are never stored or logged (untrusted external data).
//
// Env overrides (used by tests and the workflow):
//   HEALTH_CONFIG       path to health.config.json
//   HEALTH_HISTORY_DIR  directory for raw history.json (default: ./health)
//   HEALTH_SUMMARY      path to output summary JSON (default: ./health.summary.json)
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const CONFIG_PATH = process.env.HEALTH_CONFIG || path.join(__dirname, 'health.config.json');
const HISTORY_DIR = process.env.HEALTH_HISTORY_DIR || path.join(__dirname, 'health');
const HISTORY_PATH = path.join(HISTORY_DIR, 'history.json');
const SUMMARY_PATH = process.env.HEALTH_SUMMARY || path.join(__dirname, 'health.summary.json');
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_MEASUREMENTS = 24;
const SOURCE_NOTE = 'замер из одной точки';

function log(...args) { console.log('[check]', ...args); }

function loadConfig() {
  const raw = fs.readFileSync(CONFIG_PATH, 'utf8').replace(/^\uFEFF/, '');
  const cfg = JSON.parse(raw);
  if (!cfg || !Array.isArray(cfg.providers)) throw new Error('health.config.json: providers array is missing');
  return cfg.providers.filter(p => p && typeof p === 'object' && /^[a-z0-9][a-z0-9_-]*$/.test(String(p.id || '')) && typeof p.base_url === 'string' && /^https?:\/\//i.test(p.base_url));
}

function loadHistory() {
  try {
    if (!fs.existsSync(HISTORY_PATH)) return [];
    const arr = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8').replace(/^\uFEFF/, ''));
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    console.error('[check] history file unreadable, starting empty:', e.message);
    return [];
  }
}

function pruneHistory(records, nowMs) {
  const cutoff = nowMs - RETENTION_MS;
  return records.filter(r => r && typeof r.ts === 'string' && Date.parse(r.ts) >= cutoff);
}

function median(nums) {
  if (!nums.length) return null;
  const s = nums.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

// One HTTP attempt. Never logs or returns headers/body beyond the status code.
function attempt(urlStr, key, model, timeoutMs) {
  return new Promise(resolve => {
    let parsed;
    try { parsed = new URL(urlStr); } catch (e) { return resolve({ status: null, latencyMs: 0, error: 'bad_url' }); }
    const lib = parsed.protocol === 'https:' ? https : http;
    const payload = JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
    });
    const started = process.hrtime.bigint();
    let done = false;
    const finish = (status, error) => {
      if (done) return;
      done = true;
      const latencyMs = Math.round(Number(process.hrtime.bigint() - started) / 1e6);
      resolve({ status, latencyMs, error: error || '' });
    };
    let req;
    try {
      req = lib.request({
        method: 'POST',
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: parsed.pathname + parsed.search,
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': 'Bearer ' + key,
          'Content-Length': Buffer.byteLength(payload),
          'User-Agent': 'FreeAPIs-health/1.0',
        },
      }, res => {
        // Drain and discard the body: it is untrusted and must not be stored/logged.
        res.on('data', () => {});
        res.on('end', () => finish(res.statusCode, ''));
        res.on('error', () => finish(null, 'network'));
      });
    } catch (e) {
      return finish(null, 'network');
    }
    req.setTimeout(timeoutMs, () => { req.destroy(new Error('timeout')); });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', err => {
      const msg = err && err.message ? err.message : '';
      finish(null, /timeout/i.test(msg) ? 'timeout' : 'network');
    });
    req.end(payload);
  });
}

function classify(a) {
  if (a.error === 'timeout') return 'timeout';
  if (a.error) return 'server_error';
  if (a.status === 429) return 'rate_limited';
  if (a.status >= 200 && a.status < 300) return 'ok';
  if (a.status === 401 || a.status === 403) return 'auth_error'; // our key / access problem
  if (a.status >= 500) return 'server_error';
  if (a.status >= 400) return 'request_error'; // 400/404/422 etc: our model/request problem, must stay visible
  return 'server_error';
}

const RESULT_TYPES = ['ok', 'rate_limited', 'auth_error', 'request_error', 'server_error', 'timeout'];

async function checkProvider(prov) {
  const keyEnv = typeof prov.key_env === 'string' ? prov.key_env : '';
  const key = keyEnv ? process.env[keyEnv] : '';
  if (!key) return { skipped: true, reason: 'no_key' };
  const timeoutMs = Number.isFinite(Number(prov.timeout_ms)) && Number(prov.timeout_ms) > 0 ? Number(prov.timeout_ms) : 15000;
  const model = typeof prov.model === 'string' && prov.model ? prov.model : 'unknown';
  const url = String(prov.base_url).replace(/\/+$/, '') + '/chat/completions';
  let a = await attempt(url, key, model, timeoutMs);
  let result = classify(a);
  let retried = false;
  // Retry once on timeout or 5xx. A successful retry is marked retried=true.
  if (result === 'timeout' || result === 'server_error') {
    const b = await attempt(url, key, model, timeoutMs);
    result = classify(b);
    retried = result === 'ok';
    a = b;
  }
  return { skipped: false, result, status: a.status, latencyMs: a.latencyMs, retried };
}

function emptyResultCounts() {
  const o = {};
  for (const t of RESULT_TYPES) o[t] = 0;
  return o;
}

function summarize(records, providerId) {
  const recs = providerId ? records.filter(r => r.providerId === providerId) : records;
  const counted = recs.filter(r => r.result === 'ok' || r.result === 'server_error' || r.result === 'timeout');
  const ok = counted.filter(r => r.result === 'ok');
  const firstTryOk = ok.filter(r => !r.retried);
  const enough = counted.length >= MIN_MEASUREMENTS;
  const latencies = ok.map(r => r.latencyMs).filter(n => typeof n === 'number' && isFinite(n));
  const resultCounts = emptyResultCounts();
  let lastTs = '', lastResult = '';
  for (const r of recs) {
    if (r && Object.prototype.hasOwnProperty.call(resultCounts, r.result)) resultCounts[r.result]++;
    if (r && (r.ts >= lastTs)) { lastTs = r.ts || ''; lastResult = r.result || ''; }
  }
  return {
    totalChecks: recs.length,
    measurementCount: counted.length,
    uptimePercent: enough && counted.length ? Math.round((ok.length / counted.length) * 1000) / 10 : null,
    firstTrySuccessPercent: counted.length ? Math.round((firstTryOk.length / counted.length) * 1000) / 10 : null,
    medianLatencyMs: latencies.length ? median(latencies) : null,
    resultCounts,
    lastResult,
    lastCheck: lastTs ? lastTs.slice(0, 10) : '',
    note: enough ? '' : 'мало данных',
  };
}

async function main() {
  const providers = loadConfig();
  const now = new Date();
  const nowIso = now.toISOString();
  const nowMs = now.getTime();

  let history = pruneHistory(loadHistory(), nowMs);
  const prunedCount = loadHistory().length - history.length;

  const providerSummaries = {};
  const skipped = [];

  const skipStats = () => ({
    totalChecks: 0, measurementCount: 0, uptimePercent: null, firstTrySuccessPercent: null,
    medianLatencyMs: null, resultCounts: emptyResultCounts(), lastResult: '', lastCheck: '', note: 'мало данных',
  });
  for (const prov of providers) {
    if (prov.enabled !== true) {
      skipped.push(prov.id);
      providerSummaries[prov.id] = Object.assign(skipStats(), { skipped: true, note: 'выключен: правила не подтверждают автоматические проверки' });
      log(prov.id, 'disabled (rules not confirmed)');
      continue;
    }
    const r = await checkProvider(prov);
    if (r.skipped) {
      skipped.push(prov.id);
      providerSummaries[prov.id] = Object.assign(skipStats(), { skipped: true, note: 'пропущен: ключ не задан' });
      log(prov.id, 'skipped (no key)');
      continue;
    }
    history.push({ ts: nowIso, providerId: prov.id, result: r.result, status: r.status, latencyMs: r.latencyMs, retried: !!r.retried });
    log(prov.id, r.result + (r.retried ? ' (retried)' : ''), r.status === null ? '-' : r.status, r.latencyMs + 'ms');
  }

  // Prune again in case of clock oddities, then save raw history (no keys, no bodies).
  history = pruneHistory(history, nowMs);
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 1) + '\n', 'utf8');

  const overall = summarize(history);
  for (const prov of providers) {
    if (skipped.includes(prov.id)) continue; // keep skip reason instead of "мало данных"
    const s = summarize(history, prov.id);
    providerSummaries[prov.id] = Object.assign({ skipped: false }, s);
  }

  const summary = {
    generatedAt: nowIso,
    lastCheck: nowIso.slice(0, 10),
    sourceNote: SOURCE_NOTE,
    totalChecks: overall.totalChecks,
    measurementCount: overall.measurementCount,
    uptimePercent: overall.uptimePercent,
    firstTrySuccessPercent: overall.firstTrySuccessPercent,
    medianLatencyMs: overall.medianLatencyMs,
    resultCounts: overall.resultCounts,
    lastResult: overall.lastResult,
    note: overall.note,
    providers: providerSummaries,
  };
  fs.writeFileSync(SUMMARY_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
  log('done: measurements=' + overall.measurementCount + ' pruned=' + prunedCount + ' skipped=' + skipped.length);
}

main().catch(e => {
  // Do not print request details or env values.
  console.error('[check] FAILED:', e && e.message ? e.message : e);
  process.exit(1);
});
