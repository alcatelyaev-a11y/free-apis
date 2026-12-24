#!/usr/bin/env node
// Updates the catalog from the upstream registry:
//   download -> validate -> replace index.raw.json -> translate.js -> record changes -> build.js
// If download/validation fails (or the entry count drops by more than 20%), nothing is touched.
// Translation failures are non-fatal: the update is applied and built with the English text
// for untranslated fields; missing translations are retried on the next run even when the
// registry itself has not changed.
// If another later step fails (e.g. build.js), the previous input files are restored and the site is rebuilt.
//
// Registry URL: https://mvalentsev.github.io/awesome-free-ai-coding/index.json
// (the upstream repo mvalentsev/awesome-free-ai-coding keeps index.json at its root and
// publishes it on GitHub Pages; its README links this JSON as "the JSON registry").
// Override for local testing only: REGISTRY_URL=http://127.0.0.1:PORT/index.json
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const DIR = __dirname;
const REGISTRY_URL = process.env.REGISTRY_URL || 'https://mvalentsev.github.io/awesome-free-ai-coding/index.json';
const P = {
  raw: path.join(DIR, 'index.raw.json'),
  trans: path.join(DIR, 'translations.json'),
  changes: path.join(DIR, 'changes.json'),
  lock: path.join(DIR, 'rufix.lock.json'),
  translate: path.join(DIR, 'translate.js'),
  build: path.join(DIR, 'build.js'),
};
const sha1 = s => crypto.createHash('sha1').update(String(s), 'utf8').digest('hex');
const shortText = (s, n) => {
  s = String(s == null ? '' : s).replace(/\r\n/g, '\n').trim();
  return s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '') + '…';
};

function log(...a) { console.log('[update]', ...a); }
function die(msg) { console.error('[update] ERROR:', msg); process.exit(1); }

function fetchUrl(url, redirects = 0) {
  if (!/^https?:\/\//i.test(url)) {
    // Local path or file:// URL (for testing)
    const file = url.replace(/^file:\/\//i, '');
    return Promise.resolve(fs.readFileSync(file));
  }
  return new Promise((resolve, reject) => {
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': 'FreeAPIs-updater/1.0', Accept: 'application/json' }, timeout: 30000 }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects >= 5) return reject(new Error('too many redirects'));
        const next = new URL(res.headers.location, url).toString();
        return fetchUrl(next, redirects + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode + ' for ' + url));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(new Error('request timeout')); });
    req.on('error', reject);
  });
}

function validateRegistry(obj, oldObj) {
  const errors = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) errors.push('root is not a JSON object');
  if (obj && !Array.isArray(obj.entries)) errors.push('entries is not an array');
  if (obj && (typeof obj.generated !== 'string' || !obj.generated.trim())) errors.push('generated date is missing');
  if (!errors.length) {
    if (!obj.entries.length) errors.push('entries is empty');
    const ids = new Set();
    obj.entries.forEach((e, i) => {
      if (!e || typeof e !== 'object' || Array.isArray(e)) { errors.push('entries[' + i + '] is not an object'); return; }
      if (typeof e.id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(e.id)) errors.push('entries[' + i + '].id is invalid');
      else if (ids.has(e.id)) errors.push('duplicate id: ' + e.id);
      else ids.add(e.id);
      if (typeof e.name !== 'string' || !e.name.trim()) errors.push('entries[' + i + '].name is missing');
      if (e.archived !== undefined && typeof e.archived !== 'boolean') errors.push('entries[' + i + '].archived is not boolean');
      if (e.quotas !== undefined && !Array.isArray(e.quotas)) errors.push('entries[' + i + '].quotas is not an array');
    });
    if (oldObj && Array.isArray(oldObj.entries) && oldObj.entries.length > 0) {
      const oldCount = oldObj.entries.length, newCount = obj.entries.length;
      if (newCount < oldCount * 0.8) {
        errors.push('entry count dropped by more than 20%: ' + oldCount + ' -> ' + newCount);
      }
    }
  }
  if (errors.length) throw new Error('registry validation failed:\n  - ' + errors.slice(0, 12).join('\n  - ') + (errors.length > 12 ? '\n  - …' : ''));
}

function fieldFromRaw(e, field) {
  if (!e) return '';
  if (field === 'offering') return (e.offering || '').trim();
  if (field === 'limits') return (e.limits || '').trim();
  if (field === 'note') return ((e.api && e.api.note) || '').trim();
  if (field === 'trains_quote') return ((e.data_use && e.data_use.quote) || '').trim();
  return '';
}
const modelIdsOf = e => (e && e.api && Array.isArray(e.api.model_ids) ? e.api.model_ids.map(String) : []);
const familiesOf = e => (e && Array.isArray(e.models) ? e.models.map(m => m && m.family).filter(Boolean).map(String) : []);
const listDiff = (oldArr, newArr) => {
  const o = new Set(oldArr), n = new Set(newArr);
  return { added: newArr.filter(x => !o.has(x)), removed: oldArr.filter(x => !n.has(x)) };
};

function diffRegistries(oldObj, newObj, lock) {
  const oldLive = (oldObj.entries || []).filter(e => e && !e.archived);
  const newLive = (newObj.entries || []).filter(e => e && !e.archived);
  const oldMap = Object.fromEntries(oldLive.map(e => [e.id, e]));
  const newMap = Object.fromEntries(newLive.map(e => [e.id, e]));

  const added = newLive.filter(e => !oldMap[e.id]).map(e => ({ id: e.id, name: e.name, category: e.category || '' }));
  const removed = oldLive.filter(e => !newMap[e.id]).map(e => ({ id: e.id, name: e.name, category: e.category || '' }));

  const limits = [];
  const models = [];
  for (const ne of newLive) {
    const oe = oldMap[ne.id];
    if (!oe) continue;
    const oldLimits = String(oe.limits == null ? '' : oe.limits).trim();
    const newLimits = String(ne.limits == null ? '' : ne.limits).trim();
    if (oldLimits !== newLimits) {
      limits.push({ id: ne.id, name: ne.name, old: shortText(oldLimits, 1500), new: shortText(newLimits, 1500) });
    }
    const idsDiff = listDiff(modelIdsOf(oe), modelIdsOf(ne));
    const famDiff = listDiff(familiesOf(oe), familiesOf(ne));
    if (idsDiff.added.length || idsDiff.removed.length || famDiff.added.length || famDiff.removed.length) {
      models.push({
        id: ne.id, name: ne.name,
        added: idsDiff.added, removed: idsDiff.removed,
        familiesAdded: famDiff.added, familiesRemoved: famDiff.removed,
      });
    }
  }

  // Manual RU fixes whose English source changed since the fix was written
  const staleFixes = [];
  if (lock && typeof lock === 'object') {
    for (const id of Object.keys(lock)) {
      const ne = newMap[id];
      if (!ne) continue;
      for (const field of Object.keys(lock[id] || {})) {
        const src = fieldFromRaw(ne, field);
        if (!src || sha1(src) !== lock[id][field]) staleFixes.push({ id, field });
      }
    }
  }

  return { added, removed, limits, models, staleFixes };
}

function runNode(script, label, opts) {
  const optional = !!(opts && opts.optional);
  const r = spawnSync(process.execPath, [script], { cwd: DIR, stdio: 'inherit', env: process.env });
  if (r.error) {
    if (optional) { console.error('[update] warning: ' + label + ' failed to start: ' + r.error.message); return -1; }
    throw new Error(label + ' failed to start: ' + r.error.message);
  }
  if (r.status !== 0) {
    const code = r.status == null ? -1 : r.status;
    if (optional) { console.error('[update] warning: ' + label + ' exited with code ' + code); return code; }
    throw new Error(label + ' exited with code ' + code);
  }
  return 0;
}

// Translation is best-effort: a failed job is left uncached, so build.js shows the
// English source for that field and the next update run tries again.
function runTranslate() {
  const status = runNode(P.translate, 'translate.js', { optional: true });
  if (status !== 0) {
    console.error('[update] translation step incomplete — continuing with English text for untranslated fields; they will be retried on the next run');
  }
  return status;
}

(async () => {
  const claim = {};
  try {
    const text = b => Buffer.isBuffer(b) ? b.toString('utf8').replace(/^\uFEFF/, '') : String(b);
    // Backups (in memory) of every input file that the pipeline may modify
    const oldRawText = fs.readFileSync(P.raw, 'utf8');
    const oldTrans = fs.existsSync(P.trans) ? fs.readFileSync(P.trans, 'utf8') : null;
    const oldChanges = fs.existsSync(P.changes) ? fs.readFileSync(P.changes, 'utf8') : null;
    const oldLock = fs.existsSync(P.lock) ? fs.readFileSync(P.lock, 'utf8') : null;
    Object.assign(claim, { raw: oldRawText, trans: oldTrans, changes: oldChanges, lock: oldLock });

    const oldObj = JSON.parse(oldRawText.replace(/^\uFEFF/, ''));
    log('downloading', REGISTRY_URL);
    const buf = await fetchUrl(REGISTRY_URL);
    let newObj;
    try { newObj = JSON.parse(text(buf)); }
    catch (e) { throw new Error('downloaded file is not valid JSON: ' + e.message); }
    validateRegistry(newObj, oldObj);
    log('validated: ' + newObj.entries.length + ' entries, generated ' + newObj.generated);

    // Nothing changed upstream: normally keep the working tree untouched (no noisy commits).
    // The only reason to do any work is a previous translation failure — run translate.js
    // (it only handles missing/stale jobs) and rebuild only if the translation cache changed.
    const normRaw = s => s.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    if (normRaw(oldRawText) === normRaw(text(buf))) {
      log('registry unchanged — checking pending translations');
      runTranslate();
      const newTrans = fs.existsSync(P.trans) ? fs.readFileSync(P.trans, 'utf8') : null;
      if (newTrans !== oldTrans) {
        log('translations updated — rebuilding');
        runNode(P.build, 'build.js');
      } else {
        log('nothing to do');
      }
      return;
    }

    const lock = oldLock ? JSON.parse(oldLock) : null;
    const diff = diffRegistries(oldObj, newObj, lock);
    const changedCount = diff.added.length + diff.removed.length + diff.limits.length + diff.models.length + diff.staleFixes.length;
    log('diff: +' + diff.added.length + ' / -' + diff.removed.length + ' services, limits: ' + diff.limits.length + ', models: ' + diff.models.length + ', stale RU fixes: ' + diff.staleFixes.length);

    // Write new registry atomically
    const tmpRaw = P.raw + '.tmp';
    fs.writeFileSync(tmpRaw, text(buf), 'utf8');
    fs.renameSync(tmpRaw, P.raw);

    log('translating');
    runTranslate();

    if (changedCount > 0) {
      let history = [];
      try { history = oldChanges ? JSON.parse(oldChanges) : []; } catch (e) { history = []; }
      if (!Array.isArray(history)) history = [];
      const now = new Date().toISOString();
      const record = {
        date: now, dateKey: now.slice(0, 10), generated: newObj.generated || '',
        added: diff.added, removed: diff.removed, limits: diff.limits, models: diff.models, staleFixes: diff.staleFixes,
      };
      history.push(record);
      fs.writeFileSync(P.changes, JSON.stringify(history, null, 1) + '\n', 'utf8');
      log('changes.json: appended record with ' + changedCount + ' change(s)');
    } else {
      log('no content changes (only verification dates or translations) — changes.json not modified');
    }

    log('building');
    runNode(P.build, 'build.js');
    log('done');
  } catch (err) {
    console.error('[update] FAILED:', err.message || err);
    // Restore inputs and rebuild so generated files stay consistent with the old registry
    let restored = false;
    try {
      if (claim.raw !== undefined) fs.writeFileSync(P.raw, claim.raw, 'utf8');
      if (claim.trans !== undefined) { if (claim.trans === null) { try { fs.unlinkSync(P.trans); } catch (e) {} } else fs.writeFileSync(P.trans, claim.trans, 'utf8'); }
      if (claim.changes !== undefined) { if (claim.changes === null) { try { fs.unlinkSync(P.changes); } catch (e) {} } else fs.writeFileSync(P.changes, claim.changes, 'utf8'); }
      if (claim.lock !== undefined) { if (claim.lock === null) { try { fs.unlinkSync(P.lock); } catch (e) {} } else fs.writeFileSync(P.lock, claim.lock, 'utf8'); }
      if (claim.raw !== undefined) {
        log('restoring generated files from the previous registry');
        spawnSync(process.execPath, [P.build], { cwd: DIR, stdio: 'inherit', env: process.env });
      }
      restored = true;
    } catch (e) {
      console.error('[update] restore error:', e.message || e);
    }
    if (!restored) console.error('[update] could not restore all files');
    process.exit(1);
  }
})();
