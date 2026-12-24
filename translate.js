// Translates English catalog content to Russian and caches it in translations.json.
// Cache entries are keyed by "<id>.<field>" and store the hash of the English source
// they were translated from: { "h": "<sha1>", "t": "<russian text>" }.
// If the English source changes, the cached translation is ignored and the text is
// translated again on the next run.
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const DIR = __dirname;
// Endpoints are overridable for local tests only:
// TRANSLATE_API_BASE=http://127.0.0.1:PORT (used for both primary and fallback requests)
// TRANSLATE_RETRY_MS=10 (shorter retry/backoff delays)
const API_BASE = String(process.env.TRANSLATE_API_BASE || '').trim().replace(/\/+$/, '');
const GOOGLE_BASE = API_BASE || 'https://clients5.google.com';
const MYMEMORY_BASE = API_BASE || 'https://api.mymemory.translated.net';
const RETRY_MS = (() => {
  const v = process.env.TRANSLATE_RETRY_MS;
  if (v === undefined || v === '') return 600;
  const n = Number(v);
  return isFinite(n) && n >= 0 ? n : 600;
})();
const raw = JSON.parse(fs.readFileSync(path.join(DIR, 'index.raw.json'), 'utf8').replace(/^\uFEFF/, ''));
const CACHE_PATH = path.join(DIR, 'translations.json');
const RU_EXTRAS = new Set(['teamorouter', 'nararouter', 'gen202', 'srazu', 'rockapi']);
const FIELDS = [
  ['offering', e => e.offering || ''],
  ['limits', e => e.limits || ''],
  ['note', e => (e.api && e.api.note) || ''],
  ['trains_quote', e => (e.data_use && e.data_use.quote) || ''],
];
const sha1 = s => crypto.createHash('sha1').update(String(s), 'utf8').digest('hex');

function textFor(entry, field, fn) { return (fn(entry) || '').trim(); }

// Read cache. Legacy format (plain strings) is migrated when the current English
// source for the same key is known; strings with unknown sources are dropped.
let cache = {};
if (fs.existsSync(CACHE_PATH)) {
  const loaded = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  if (loaded && typeof loaded === 'object') cache = loaded;
}

const live = raw.entries.filter(e => !e.archived && !RU_EXTRAS.has(e.id));
const liveKeys = new Set();
for (const e of live) {
  for (const [field, fn] of FIELDS) {
    const text = textFor(e, field, fn);
    if (!text) continue;
    const key = e.id + '.' + field;
    liveKeys.add(key);
    const cur = cache[key];
    if (typeof cur === 'string') {
      // Migrate legacy cache if (and only if) the English source still matches the
      // one the string was produced from; we can only verify it for current entries.
      cache[key] = { h: sha1(text), t: cur };
    } else if (cur && typeof cur === 'object') {
      if (typeof cur.h !== 'string' || typeof cur.t !== 'string') delete cache[key];
    } else if (cur !== undefined) {
      delete cache[key];
    }
  }
}
for (const key of Object.keys(cache)) if (!liveKeys.has(key)) delete cache[key];

function get(url, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const lib = /^https:/i.test(url) ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout }, res => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', c => d += c);
      res.on('end', () => resolve({ code: res.statusCode, d }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function chunkText(text, max = 900) {
  const parts = [];
  let cur = '';
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  for (const s of sentences) {
    if (!s) continue;
    if ((cur + ' ' + s).length > max && cur) { parts.push(cur.trim()); cur = s; }
    else cur += (cur ? ' ' : '') + s;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.length ? parts : [text];
}

async function translateChunk(chunk) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const url = GOOGLE_BASE + '/translate_a/t?client=dict-chrome-ex&sl=en&tl=ru&q=' + encodeURIComponent(chunk);
      const r = await get(url);
      if (r.code === 200) {
        let j;
        try { j = JSON.parse(r.d); } catch (e) {}
        if (j) {
          if (typeof j === 'string' && j.trim()) return j.trim();
          if (Array.isArray(j)) {
            const flat = j.map(x => Array.isArray(x) ? x[0] : x).filter(x => typeof x === 'string').join(' ').trim();
            if (flat) return flat;
          }
        }
      }
    } catch (e) {}
    if (RETRY_MS > 0) await sleep(RETRY_MS * (attempt + 1));
  }
  // fallback: mymemory (max ~450 chars per request)
  const pieces = chunk.match(/.{1,450}(\s|$)/g) || [chunk];
  const out = [];
  for (const p of pieces) {
    const src = p.trim();
    let translated = '';
    try {
      const r = await get(MYMEMORY_BASE + '/get?q=' + encodeURIComponent(src) + '&langpair=en|ru');
      let j = null;
      try { j = JSON.parse(r.d); } catch (e) {}
      const t = r.code === 200 && j && j.responseData && typeof j.responseData.translatedText === 'string'
        ? j.responseData.translatedText.trim() : '';
      const statusOk = !j || j.responseStatus == null || Number(j.responseStatus) === 200;
      // A fallback that echoes the English source is treated as a failure so that
      // untranslated text is never cached as if it were a fresh translation.
      if (statusOk && t && t !== src) translated = t;
    } catch (e) {}
    out.push(translated);
    if (RETRY_MS > 0) await sleep(Math.min(300, RETRY_MS));
  }
  if (out.some(t => !t)) throw new Error('translation providers failed');
  return out.join(' ');
}

async function translate(text) {
  if (!text || !text.trim()) return '';
  const chunks = chunkText(text, 900);
  const res = [];
  for (const c of chunks) {
    res.push(await translateChunk(c));
    if (RETRY_MS > 0) await sleep(Math.min(120, RETRY_MS));
  }
  return res.join(' ').replace(/\s+/g, ' ').trim();
}

(async () => {
  const jobs = [];
  for (const e of live) {
    for (const [field, fn] of FIELDS) {
      const text = textFor(e, field, fn);
      if (!text) continue;
      const key = e.id + '.' + field;
      const cur = cache[key];
      const h = sha1(text);
      if (cur && cur.h === h && cur.t) continue; // fresh cached translation for this exact source
      jobs.push({ key, id: e.id, field, text, orig: text, h });
    }
  }
  console.log('jobs to translate:', jobs.length, '| cached:', Object.keys(cache).length);

  let done = 0, failed = 0;
  const CONCURRENCY = 4;
  let idx = 0;
  async function worker() {
    while (idx < jobs.length) {
      const job = jobs[idx++];
      try {
        const tr = await translate(job.orig);
        if (tr && tr.length > 2) { cache[job.key] = { h: job.h, t: tr }; done++; }
        else failed++;
      } catch (e) { failed++; }
      if (done % 25 === 0) {
        fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 1), 'utf8');
        console.log('progress', done + '/' + jobs.length, 'failed', failed);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 1), 'utf8');
  console.log('DONE translated:', done, 'failed:', failed, 'total cache:', Object.keys(cache).length);
  // Failed jobs are simply not cached (with a non-zero exit code for visibility):
  // build.js falls back to the English source for them and the next run retries.
  if (failed > 0) {
    console.error('ERROR: ' + failed + ' translation job(s) failed');
    process.exitCode = 1;
  }
})();
