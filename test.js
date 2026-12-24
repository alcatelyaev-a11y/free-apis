#!/usr/bin/env node
'use strict';
// Automated checks for security, reliability and layout requirements:
//   1. Registry data is untrusted: JSON-LD / inline scripts escape "<" as \u003c,
//      every href is limited to http(s) or relative paths of this site.
//   2. A stale RU_FIX (English source changed) is never shown.
//   3. A translation failure does not cancel an update; retry works on unchanged registry.
//   4. Local fonts only, service worker precache; health checks; digest; dist/; page widths.
// Run: node test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const ROOT = __dirname;
const TMP_BASE = path.join(os.tmpdir(), 'freeapis-tests');
fs.mkdirSync(TMP_BASE, { recursive: true });

const sha1 = s => crypto.createHash('sha1').update(String(s), 'utf8').digest('hex');
const SOURCE_FILES = ['build.js', 'build-dist.js', 'urlsafe.js', 'translate.js', 'update.js', 'index.html', 'sw.js', 'page.css', 'fonts.css'];

let tmpDirs = [];
function makeTmp(name) {
  const dir = path.join(TMP_BASE, name + '-' + process.pid + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7));
  fs.mkdirSync(dir, { recursive: true });
  tmpDirs.push(dir);
  return dir;
}
function copySources(dir) {
  for (const f of SOURCE_FILES) {
    const src = path.join(ROOT, f);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, f));
  }
  const fontsSrc = path.join(ROOT, 'fonts');
  if (fs.existsSync(fontsSrc)) {
    fs.mkdirSync(path.join(dir, 'fonts'), { recursive: true });
    for (const f of fs.readdirSync(fontsSrc)) {
      const p = path.join(fontsSrc, f);
      if (fs.statSync(p).isFile()) fs.copyFileSync(p, path.join(dir, 'fonts', f));
    }
  }
}
function writeJson(dir, name, obj) {
  fs.writeFileSync(path.join(dir, name), JSON.stringify(obj, null, 1), 'utf8');
}
function readJsonFile(p) { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); }

function runNode(cwd, script, extraEnv) {
  const env = { ...process.env };
  delete env.REGISTRY_URL;
  delete env.TRANSLATE_API_BASE;
  delete env.TRANSLATE_RETRY_MS;
  for (const k of Object.keys(env)) if (/^FREEAPI_/.test(k)) delete env[k];
  if (extraEnv) for (const k of Object.keys(extraEnv)) env[k] = extraEnv[k];
  return spawnSync(process.execPath, [script], { cwd, env, encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
}
// Async variant (does not block this process, so in-process mock HTTP servers keep serving).
function runNodeAsync(cwd, script, extraEnv) {
  const { spawn } = require('child_process');
  const env = { ...process.env };
  delete env.REGISTRY_URL;
  delete env.TRANSLATE_API_BASE;
  delete env.TRANSLATE_RETRY_MS;
  for (const k of Object.keys(env)) if (/^FREEAPI_/.test(k)) delete env[k];
  if (extraEnv) for (const k of Object.keys(extraEnv)) env[k] = extraEnv[k];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script], { cwd, env });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d.toString('utf8'); });
    child.stderr.on('data', d => { stderr += d.toString('utf8'); });
    const timer = setTimeout(() => { try { child.kill(); } catch (e) {} reject(new Error(script + ' timed out')); }, 180000);
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => { clearTimeout(timer); resolve({ status: code, stdout, stderr }); });
  });
}
function output(r) { return [r.stdout || '', r.stderr || ''].join('\n'); }

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.isFile()) out.push(p);
  }
  return out;
}
function readDataJs(dir) {
  const raw = fs.readFileSync(path.join(dir, 'data.js'), 'utf8');
  const m = raw.match(/^window\.FREE_APIS = ([\s\S]*);\s*$/);
  assert(m, 'data.js has expected shape');
  return { raw, data: JSON.parse(m[1]) };
}
function decodeEntities(s) {
  return s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}
function isAllowedHref(h) {
  if (!h) return false;
  if (h.startsWith('#')) return true;
  if (/^https?:\/\//i.test(h)) {
    try { const u = new URL(h); return !!u.hostname; } catch (e) { return false; }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return false; // javascript:, data:, vbscript:, mailto:, file:, ...
  if (h.startsWith('//') || h.includes('\\')) return false;
  return true; // relative path of this site
}
function checkAllHrefs(file, html) {
  const re = /\bhref\s*=\s*"([^"]*)"/gi;
  let m;
  while ((m = re.exec(html))) {
    const h = decodeEntities(m[1]).trim();
    // Static <link rel="preconnect"> etc. are https; favicon/manifest are relative.
    assert(isAllowedHref(h), 'unsafe href in ' + path.relative(ROOT, file) + ': ' + JSON.stringify(h));
  }
  const bad = html.match(/\bhref\s*=\s*"(?:javascript|data|vbscript|mailto|blob|file):/i);
  assert(!bad, 'unsafe scheme href in ' + file + ': ' + (bad && bad[0]));
}

/* ---------------- test 1: untrusted registry data ---------------- */
const XSS_NAME = 'Evil </script><script>window.__pwned=1;document.title="PWNED";document.documentElement.setAttribute("data-pwned","1")</script>';
const XSS_OFFERING = 'Offering </script><script>window.__pwned=4;document.title="PWNED"</script> & "quotes"';
function xssRegistry() {
  const evil = {
    id: 'evil-xss', name: XSS_NAME, category: 'api-free-tier',
    url: 'javascript:window.__pwned=2;document.title="PWNED"',
    page: 'data:text/html,<script>window.__pwned=3</script>',
    offering: XSS_OFFERING,
    limits: 'Limits </script><script>window.__pwned=5</script>',
    data_use: { trains: 'yes', quote: 'Quote </script><script>window.__pwned=6</script>', url: 'javascript:window.__pwned=7' },
    api: {
      base_url: 'https://evil.example/v1',
      key_url: '  JaVaScRiPt:window.__pwned=8',
      note: 'Note </script><script>window.__pwned=9</script>',
      anthropic_base_url: '</script><script>window.__pwned=10</script>',
      openai_compatible: true,
      model_ids: ['m1</script><script>window.__pwned=13</script>'],
    },
    models: [{ family: 'Evil</script><script>window.__pwned=12</script>Model' }],
    last_verified: '2026-12-24',
  };
  const partner = {
    id: 'evil-partner', name: 'Evil Partner', category: 'aggregator',
    url: 'javascript:window.__pwned=21', page: 'vbscript:msgbox(1)',
    offering: 'Partner offering', limits: 'Partner limits',
    api: { base_url: 'https://evil-partner.example/v1', key_url: 'data:text/html,<script>window.__pwned=22</script>' },
    last_verified: '2026-12-24',
  };
  const good = {
    id: 'good-one', name: 'Good <b>One</b>', category: 'api-free-tier',
    url: 'https://good.example/', page: '//evil.example/protocol-relative',
    offering: 'Good offering', limits: 'Good limits',
    data_use: { trains: 'no', url: '//evil.example/x' },
    api: { base_url: 'https://good.example/v1', key_url: 'vbscript:msgbox(1)', model_ids: ['g1'] },
    last_verified: '2026-12-24',
  };
  return { generated: '2026-12-24', entries: [evil, partner, good] };
}

function findBrowser() {
  const cands = [
    process.env.BROWSER_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  return cands.find(p => fs.existsSync(p)) || '';
}
function dumpDom(browser, file, extraArgs) {
  const profile = makeTmp('browser-profile');
  const r = spawnSync(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--user-data-dir=' + profile, '--virtual-time-budget=6000',
    ...(extraArgs || []),
    '--dump-dom', pathToFileURL(file).href,
  ], { encoding: 'utf8', timeout: 90000, maxBuffer: 128 * 1024 * 1024 });
  return (r.stdout || '');
}

async function testUntrustedRegistry() {
  // --- urlsafe.js unit checks: only http(s) and same-site relative paths ---
  const SAFE = require(path.join(ROOT, 'urlsafe.js'));
  for (const ok of ['https://example.com/a?b=1', 'http://example.com', 'p/dl-new.html', './x', '/x/y', '#catalog', 'recipes.html']) {
    assert.strictEqual(SAFE.isSafeHref(ok), true, 'safe href accepted: ' + ok);
    assert.strictEqual(SAFE.safeHref(ok, '') === ok.trim(), true, 'safeHref returns safe value: ' + ok);
  }
  for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'data:text/html,x', 'vbscript:msgbox(1)', 'mailto:a@b.c', 'blob:https://x/1', 'file:///C:/x', '//evil.example/x', '\\\\evil.example\\share', 'https:evil.example', 'http://', 'http://exa mple.com', 'https://example.com/\nx', '', '   ', 'java\u0000script:x', 'p/../\\evil']) {
    assert.strictEqual(SAFE.isSafeHref(bad), false, 'unsafe href rejected: ' + JSON.stringify(bad));
    assert.strictEqual(SAFE.safeHref(bad), '#', 'unsafe href replaced with #: ' + JSON.stringify(bad));
  }
  for (const notStr of [null, undefined, 42, {}, ['https://example.com']]) {
    assert.strictEqual(SAFE.isSafeHref(notStr), false, 'non-string href rejected');
  }
  assert.strictEqual(SAFE.safeHref('javascript:x', ''), '', 'custom fallback honored');
  assert.strictEqual(SAFE.jsonForScript({ x: '</script><script>alert(1)</script>', y: 'a\u2028b\u2029c' }), '{"x":"\\u003c/script>\\u003cscript>alert(1)\\u003c/script>","y":"a\\u2028b\\u2029c"}', 'jsonForScript escapes <, U+2028, U+2029');
  assert.strictEqual(SAFE.outUrl({ id: 'evil', key_url: 'javascript:x', url: 'https://ok.example/' }), 'https://ok.example/', 'outUrl skips unsafe key_url');
  assert.strictEqual(SAFE.outUrl({ id: 'evil', key_url: 'javascript:x', url: 'data:text/html,x' }), '#', 'outUrl returns # when all links unsafe');
  const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const posSafe = idxHtml.indexOf('<script src="urlsafe.js"></script>');
  const posData = idxHtml.indexOf('<script src="data.js"></script>');
  assert(posSafe > 0 && posData > 0 && posSafe < posData, 'index.html loads urlsafe.js before data.js');

  const dir = makeTmp('untrusted');
  copySources(dir);
  writeJson(dir, 'index.raw.json', xssRegistry());
  fs.writeFileSync(path.join(dir, 'translations.json'), '{}', 'utf8');
  writeJson(dir, 'rufix.lock.json', {});
  fs.writeFileSync(path.join(dir, 'changes.json'), '[]\n', 'utf8');

  const r = runNode(dir, 'build.js');
  assert.strictEqual(r.status, 0, 'build.js should succeed on hostile registry data:\n' + output(r));

  // --- data.js: registry fields are sanitized / escaped ---
  const { raw: dataRaw, data } = readDataJs(dir);
  assert(!/<\/script/i.test(dataRaw), 'data.js must not contain a raw </script sequence');
  assert(!/<!--/.test(dataRaw), 'data.js must not contain an HTML comment opener');
  assert(dataRaw.includes('\\u003c/script>'), 'data.js escapes "<" as \\u003c');
  assert(dataRaw.includes('\\u003cscript>'), 'data.js escapes "<script>" as \\u003cscript>');
  const byId = Object.fromEntries(data.entries.map(e => [e.id, e]));
  const evil = byId['evil-xss'];
  assert(evil, 'evil entry kept');
  assert.strictEqual(evil.url, '', 'javascript: url removed');
  assert.strictEqual(evil.page, '', 'data: page removed');
  assert.strictEqual(evil.key_url, '', 'mixed-case Javascript: key_url removed');
  assert.strictEqual(evil.trains_url, '', 'javascript: trains_url removed');
  assert.strictEqual(evil.offering, XSS_OFFERING, 'offering text is kept as data (escaped at render)');
  const good = byId['good-one'];
  assert.strictEqual(good.url, 'https://good.example/', 'valid https url is kept');
  assert.strictEqual(good.page, '', 'protocol-relative page rejected');
  assert.strictEqual(good.key_url, '', 'vbscript: key_url rejected');
  assert.strictEqual(good.trains_url, '', 'protocol-relative trains_url rejected');
  assert.strictEqual(byId['evil-partner'].url, '', 'javascript: entry url removed');
  assert.strictEqual(byId['evil-partner'].page, '', 'vbscript: entry page removed');
  assert.strictEqual(byId['evil-partner'].key_url, '', 'data: entry key_url removed');
  assert.deepStrictEqual(Object.keys(data).sort(), ['builtAt', 'checkedRange', 'entries', 'generated', 'generatedAt', 'health', 'source'], 'data.js has only catalog/health fields');

  // --- every generated HTML page: safe hrefs, safe JSON-LD, safe inline scripts ---
  const htmlFiles = walk(dir).filter(f => f.endsWith('.html'));
  assert(htmlFiles.length >= 5, 'generated HTML pages exist: ' + htmlFiles.length);
  let ldChecked = 0;
  for (const f of htmlFiles) {
    const html = fs.readFileSync(f, 'utf8');
    checkAllHrefs(f, html);
    assert(!/<\/script><script/i.test(html), 'no script breakout in ' + path.relative(dir, f));
    assert(!/<script>\s*window\.__pwned/i.test(html), 'no injected script block in ' + path.relative(dir, f));

    const ldRe = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;
    let m;
    while ((m = ldRe.exec(html))) {
      const body = m[1];
      ldChecked++;
      assert(!/<\/script/i.test(body), 'JSON-LD must not contain raw </script in ' + path.relative(dir, f));
      assert(!/</.test(body), 'JSON-LD escapes every "<" as \\u003c in ' + path.relative(dir, f) + ': ' + body.slice(0, 200));
      let parsed;
      try { parsed = JSON.parse(body); } catch (e) { assert.fail('JSON-LD parses in ' + path.relative(dir, f) + ': ' + e.message); }
      assert(parsed && typeof parsed === 'object', 'JSON-LD is an object');
    }
    // Every inline script: "<" never appears raw around script tags.
    const scRe = /<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g;
    while ((m = scRe.exec(html))) {
      const attrs = m[1] || '';
      const body = m[2] || '';
      if (/application\/ld\+json/i.test(attrs)) continue;
      assert(!/<\/?script/i.test(body), 'inline script must not contain raw </script or <script in ' + path.relative(dir, f));
      assert(!/[\u2028\u2029]/.test(body), 'inline script must not contain raw line separators in ' + path.relative(dir, f));
    }
  }
  assert(ldChecked > 0, 'JSON-LD blocks were checked');

  const evilPage = fs.readFileSync(path.join(dir, 'p', 'evil-xss.html'), 'utf8');
  assert(evilPage.includes('\\u003c/script>'), 'provider JSON-LD escapes the malicious name');
  assert(evilPage.includes('&lt;/script&gt;'), 'provider HTML escapes the malicious name as text');
  const evilLd = JSON.parse(evilPage.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.strictEqual(evilLd.name, XSS_NAME, 'JSON-LD still carries the original name as escaped JSON');
  assert.strictEqual(evilLd.description, XSS_OFFERING.slice(0, 160), 'JSON-LD description escaped and intact');
  assert(fs.existsSync(path.join(dir, 'm')), 'model pages directory exists');
  const mPages = fs.readdirSync(path.join(dir, 'm'));
  assert(mPages.length >= 1, 'model page for the malicious family was generated');

  assert(!fs.existsSync(path.join(dir, 'go')), 'no redirect directory is generated');

  // --- real browser: nothing executes, no javascript: hrefs in the live DOM ---
  const browser = findBrowser();
  if (!browser) {
    console.log('  (browser check skipped: Edge/Chrome not found)');
    return;
  }
  const modelPages = fs.readdirSync(path.join(dir, 'm')).filter(f => f.endsWith('.html')).map(f => path.join(dir, 'm', f));
  const browserPages = [path.join(dir, 'index.html'), path.join(dir, 'p', 'evil-xss.html'), path.join(dir, 'recipes.html'), path.join(dir, 'rating.html'), path.join(dir, 'changes.html'), path.join(dir, 'legal.html'), ...modelPages.slice(0, 2)];
  for (const page of browserPages) {
    const dom = dumpDom(browser, page);
    assert(dom.length > 200, 'browser rendered ' + path.basename(page));
    assert(!/<html[^>]*\sdata-pwned=/i.test(dom), 'no injected script executed on ' + path.basename(page));
    assert(!/<title>\s*PWNED/i.test(dom), 'document.title was not overwritten on ' + path.basename(page));
    assert(!/\bhref="(?:javascript|data|vbscript):/i.test(dom), 'no unsafe href in DOM of ' + path.basename(page));
    if (page.endsWith('index.html')) {
      assert(dom.includes('data-id="evil-xss"'), 'catalog rendered the hostile entry');
      assert(dom.includes('Evil') && dom.includes('PWNED'), 'hostile name shown as inert escaped text');
    }
    if (page.endsWith('evil-xss.html')) {
      assert(dom.includes('Evil') && dom.includes('Offering'), 'provider page rendered escaped content');
    }
  }
}

// Real 375px viewport probe via DevTools protocol (headless --window-size has a min width ~500).
function cdpGetJson(url, method) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method: method || 'GET' }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(new Error('bad json: ' + d.slice(0, 120))); } });
    });
    req.on('error', reject);
    req.end();
  });
}
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
async function probeViewport(browser, file, width, height, actionExpr, options) {
  const opts = options || {};
  const net = require('net');
  const { spawn } = require('child_process');
  const port = await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
  const profile = makeTmp('cdp-profile');
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });
  let ws = null;
  try {
    let ver = null;
    for (let i = 0; i < 80 && !ver; i++) {
      try { ver = await cdpGetJson('http://127.0.0.1:' + port + '/json/version'); } catch (e) { await sleepMs(150); }
    }
    if (!ver) throw new Error('DevTools endpoint did not start');
    const target = await cdpGetJson('http://127.0.0.1:' + port + '/json/new?about:blank', 'PUT');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let nextId = 1;
    const pending = new Map();
    const requests = [];
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      } else if (msg.method === 'Network.requestWillBeSent' && msg.params && msg.params.request) {
        requests.push(msg.params.request.url);
      }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = nextId++;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    if (Array.isArray(opts.blockUrls) && opts.blockUrls.length) {
      try { await send('Network.setBlockedURLs', { urls: opts.blockUrls }); } catch (e) {}
    }
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await send('Page.navigate', { url: pathToFileURL(file).href });
    for (let i = 0; i < 60; i++) {
      const r = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
      if (r.result && r.result.value === 'complete') break;
      await sleepMs(100);
    }
    await sleepMs(600);
    const base = await send('Runtime.evaluate', {
      expression: '({ iw: window.innerWidth, sw: document.documentElement.scrollWidth })',
      returnByValue: true,
    });
    let action = null;
    if (actionExpr) {
      const a = await send('Runtime.evaluate', { expression: actionExpr, returnByValue: true });
      action = a.result && a.result.value;
    }
    let post = null;
    if (opts.waitAfterActionMs) await sleepMs(opts.waitAfterActionMs);
    if (opts.postExpr) {
      const p = await send('Runtime.evaluate', { expression: opts.postExpr, returnByValue: true });
      post = p.result && p.result.value;
    }
    return { innerWidth: base.result.value.iw, scrollWidth: base.result.value.sw, action, post, requests };
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
    await sleepMs(200);
  }
}

/* ---------------- test 2: stale RU_FIX ---------------- */
async function testStaleRuFix() {
  const dir = makeTmp('rufix');
  copySources(dir);
  // Read RU_FIX values from build.js source indirectly: expected fresh ones come from our mocks.
  const freshOffering = 'Fresh English offering for DL.';
  const staleTokenOffering = 'Fresh English offering for Token Harbor.';
  const groqOffering = 'Groq English source unchanged.';
  const entries = [
    {
      id: 'dl-new', name: 'DL New', category: 'api-free-tier', url: 'https://dl.example/', offering: freshOffering,
      limits: 'DL limits', api: { base_url: 'https://dl.example/v1', model_ids: ['dl-m'] }, last_verified: '2026-12-24',
    },
    {
      id: 'token-harbor', name: 'Token Harbor', category: 'aggregator', url: 'https://token.example/', offering: staleTokenOffering,
      limits: 'Token limits', api: { base_url: 'https://token.example/v1', model_ids: ['th-m'] }, last_verified: '2026-12-24',
    },
    {
      id: 'groq-free', name: 'Groq', category: 'api-free-tier', url: 'https://groq.example/', offering: groqOffering,
      limits: 'Groq limits', api: { base_url: 'https://groq.example/v1', model_ids: ['gq-m'] }, last_verified: '2026-12-24',
    },
    {
      id: 'tr-mismatch', name: 'Translation Mismatch', category: 'api-free-tier', url: 'https://tr.example/',
      offering: 'Changed English source.', limits: 'TR limits', api: { base_url: 'https://tr.example/v1', model_ids: ['tr-m'] }, last_verified: '2026-12-24',
    },
    {
      id: 'tr-fresh', name: 'Translation Fresh', category: 'api-free-tier', url: 'https://tr2.example/',
      offering: 'Fresh English source.', limits: 'TR2 limits', api: { base_url: 'https://tr2.example/v1', model_ids: ['tr2-m'] }, last_verified: '2026-12-24',
    },
  ];
  writeJson(dir, 'index.raw.json', { generated: '2026-12-24', entries });
  // Lock: dl-new & token-harbor lock hashes are for OLD English sources (stale);
  // groq-free matches its current source (fix is still valid).
  writeJson(dir, 'rufix.lock.json', {
    'dl-new': { offering: sha1('Old English offering for DL.') },
    'token-harbor': { offering: sha1('Old English offering for Token Harbor.') },
    'groq-free': { offering: sha1(groqOffering) },
  });
  writeJson(dir, 'translations.json', {
    // Fresh, hash-verified translation for the changed dl-new source.
    'dl-new.offering': { h: sha1(freshOffering), t: 'Свежий перевод DL.' },
    // Stale translation for token-harbor (old source hash) and nothing fresh:
    // must NOT be used -> English fallback.
    'token-harbor.offering': { h: sha1('Old English offering for Token Harbor.'), t: 'Устаревший перевод Token Harbor.' },
    // Hash mismatch for tr-mismatch -> ignored -> English.
    'tr-mismatch.offering': { h: sha1('Older English source.'), t: 'Старый перевод.' },
    // Matching hash for tr-fresh -> used.
    'tr-fresh.offering': { h: sha1('Fresh English source.'), t: 'Свежий перевод TR.' },
    // Even with a fresh translation, a non-stale manual RU_FIX wins.
    'groq-free.offering': { h: sha1(groqOffering), t: 'Автоперевод Groq.' },
  });

  const r = runNode(dir, 'build.js');
  assert.strictEqual(r.status, 0, 'build.js should succeed:\n' + output(r));
  const { data } = readDataJs(dir);
  const byId = Object.fromEntries(data.entries.map(e => [e.id, e]));

  // dl-new: stale RU_FIX skipped, fresh translation used.
  assert.strictEqual(byId['dl-new'].offering_ru, 'Свежий перевод DL.', 'stale fix replaced by fresh translation');
  assert.deepStrictEqual(byId['dl-new'].stale_fixes, ['offering'], 'dl-new marked stale');
  assert(!data.entries.some(e => /Один API-ключ|OpenAI- и Anthropic-совместимый шлюз с бесплатным тарифом/.test(e.offering_ru || '')), 'stale RU_FIX for dl-new/token-harbor is not present in data.js');

  // token-harbor: stale RU_FIX skipped, old translation ignored, English shown.
  assert.strictEqual(byId['token-harbor'].offering_ru, staleTokenOffering, 'stale fix falls back to English when no fresh translation');
  assert.deepStrictEqual(byId['token-harbor'].stale_fixes, ['offering'], 'token-harbor marked stale');

  // groq-free: fix is fresh (lock matches), manual fix is applied over auto translation.
  assert.strictEqual(byId['groq-free'].offering_ru, 'Быстрый инференс по бесплатному тарифу Groq с опубликованной таблицей лимитов по каждой модели.', 'non-stale RU_FIX is still applied');
  assert(!byId['groq-free'].stale_fixes, 'groq-free is not marked stale');

  // general translation hash checks
  assert.strictEqual(byId['tr-mismatch'].offering_ru || byId['tr-mismatch'].offering, 'Changed English source.', 'stale auto-translation ignored -> English shown');
  assert.strictEqual(byId['tr-mismatch'].offering_ru, '', 'hash-mismatched translation is not copied into offering_ru');
  assert.strictEqual(byId['tr-fresh'].offering_ru, 'Свежий перевод TR.', 'fresh auto-translation used');
  const trMismatchPage = fs.readFileSync(path.join(dir, 'p', 'tr-mismatch.html'), 'utf8');
  assert(trMismatchPage.includes('Changed English source.') && !trMismatchPage.includes('Старый перевод.'), 'provider page falls back to English for hash-mismatched translation');

  const dataRaw = fs.readFileSync(path.join(dir, 'data.js'), 'utf8');
  assert(!dataRaw.includes('Устаревший перевод Token Harbor.'), 'stale translation text absent from data.js');
  assert(!dataRaw.includes('Старый перевод.'), 'hash-mismatched translation absent from data.js');

  const dlPage = fs.readFileSync(path.join(dir, 'p', 'dl-new.html'), 'utf8');
  const tokenPage = fs.readFileSync(path.join(dir, 'p', 'token-harbor.html'), 'utf8');
  const groqPage = fs.readFileSync(path.join(dir, 'p', 'groq-free.html'), 'utf8');
  assert(dlPage.includes('Свежий перевод DL.'), 'provider page shows fresh translation');
  assert(!dlPage.includes('шлюз с бесплатным тарифом'), 'provider page does not show stale RU_FIX');
  assert(tokenPage.includes(staleTokenOffering), 'provider page shows English fallback');
  assert(!tokenPage.includes('Устаревший перевод Token Harbor.'), 'provider page hides stale translation');
  assert(!tokenPage.includes('OpenAI- и Anthropic-совместимый шлюз с бесплатным тарифом'), 'provider page hides stale RU_FIX');
  assert(groqPage.includes('Быстрый инференс по бесплатному тарифу Groq'), 'provider page shows fresh RU_FIX');
  assert(dlPage.includes('устарела') || dlPage.includes('устарев'), 'provider page mentions stale manual fix');
}

/* ---------------- test 3: translation failure is non-fatal + retry ---------------- */
function startMockServer(state) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname === '/index.json') {
        state.registryRequests++;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(Buffer.from('\uFEFF' + JSON.stringify(state.registry), 'utf8'));
        return;
      }
      if (u.pathname === '/translate_a/t') {
        const q = u.searchParams.get('q') || '';
        state.translateRequests.push(q);
        if (state.blockFail && q.includes('FAIL')) {
          res.writeHead(503, { 'Content-Type': 'text/plain' });
          res.end('service unavailable');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify('ПЕРЕВОД: ' + q));
        return;
      }
      if (u.pathname === '/get') {
        const q = u.searchParams.get('q') || '';
        state.fallbackRequests.push(q);
        // Fallback echoes the English source: translate.js must treat that as failure.
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ responseStatus: 200, responseData: { translatedText: q } }));
        return;
      }
      res.writeHead(404); res.end('not found');
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}

function baseEntry(id, name, offering, limits) {
  return {
    id, name, category: 'api-free-tier', url: 'https://' + id + '.example/',
    offering, limits,
    api: { base_url: 'https://' + id + '.example/v1', key_url: 'https://' + id + '.example/keys', model_ids: [id + '-m'] },
    data_use: { trains: 'no' },
    last_verified: '2026-12-20',
  };
}

async function testTranslationFailure() {
  const dir = makeTmp('translate-fail');
  copySources(dir);
  const v1 = {
    generated: '2026-12-20',
    entries: [
      baseEntry('alpha', 'Alpha', 'Alpha old offering.', 'Alpha old limits.'),
      baseEntry('beta', 'Beta', 'Beta old offering.', 'Beta limits unchanged.'),
    ],
  };
  const v2 = {
    generated: '2026-12-24',
    entries: [
      baseEntry('alpha', 'Alpha', 'Alpha new offering OK.', 'Alpha new limits OK.'),
      baseEntry('beta', 'Beta', 'Beta new offering FAIL.', 'Beta limits unchanged.'),
    ],
  };
  writeJson(dir, 'index.raw.json', v1);
  writeJson(dir, 'translations.json', {
    'alpha.offering': { h: sha1('Alpha old offering.'), t: 'Старое предложение Alpha.' },
    'alpha.limits': { h: sha1('Alpha old limits.'), t: 'Старые лимиты Alpha.' },
    'beta.offering': { h: sha1('Beta old offering.'), t: 'Старое предложение Beta.' },
    'beta.limits': { h: sha1('Beta limits unchanged.'), t: 'Лимиты Beta.' },
  });
  writeJson(dir, 'rufix.lock.json', {});
  fs.writeFileSync(path.join(dir, 'changes.json'), '[]\n', 'utf8');

  const state = { registry: v2, blockFail: true, translateRequests: [], fallbackRequests: [], registryRequests: 0 };
  const { srv, port } = await startMockServer(state);
  try {
    const env = {
      REGISTRY_URL: 'http://127.0.0.1:' + port + '/index.json',
      TRANSLATE_API_BASE: 'http://127.0.0.1:' + port,
      TRANSLATE_RETRY_MS: '1',
      SITE_URL: '',
    };

    // --- run 1: registry changed, alpha translates OK, beta translation fails ---
    const r1 = await runNodeAsync(dir, 'update.js', env);
    const o1 = output(r1);
    assert.strictEqual(r1.status, 0, 'update.js must exit 0 when translation fails:\n' + o1);
    assert(/translation step incomplete/i.test(o1), 'update logs the translation warning:\n' + o1);
    assert(readJsonFile(path.join(dir, 'index.raw.json')).generated === '2026-12-24', 'registry was updated despite translation failure');
    const { data: d1 } = readDataJs(dir);
    const m1 = Object.fromEntries(d1.entries.map(e => [e.id, e]));
    assert(/ПЕРЕВОД: Alpha new offering OK\./.test(m1.alpha.offering_ru || ''), 'translated field gets Russian text: ' + JSON.stringify(m1.alpha.offering_ru) + '\n' + o1);
    assert(/ПЕРЕВОД: Alpha new limits OK\./.test(m1.alpha.limits_ru || ''), 'second translated field gets Russian text');
    assert.strictEqual(m1.beta.offering_ru, '', 'failed translation is not filled into *_ru');
    assert.strictEqual(m1.beta.offering, 'Beta new offering FAIL.', 'English source text is kept in data.js');
    assert(/ПЕРЕВОД: /.test(m1.beta.limits_ru || '') === false && m1.beta.limits_ru === 'Лимиты Beta.', 'cached fresh translation reused for unchanged field');
    const t1 = readJsonFile(path.join(dir, 'translations.json'));
    assert.strictEqual(t1['alpha.offering'].h, sha1('Alpha new offering OK.'), 'successful translation cached with new hash');
    assert(/ПЕРЕВОД: Alpha new offering OK\./.test(t1['alpha.offering'].t), 'successful translation text cached');
    assert(!t1['beta.offering'] || t1['beta.offering'].h !== sha1('Beta new offering FAIL.'), 'failed translation is NOT cached for the new source');
    const changes1 = readJsonFile(path.join(dir, 'changes.json'));
    assert.strictEqual(changes1.length, 1, 'one change record appended for the real registry change');
    const betaPage1 = fs.readFileSync(path.join(dir, 'p', 'beta.html'), 'utf8');
    assert(betaPage1.includes('Beta new offering FAIL.') && !betaPage1.includes('Старое предложение Beta.'), 'beta page shows English fallback');
    const transBefore = fs.readFileSync(path.join(dir, 'translations.json'), 'utf8');

    // --- run 2: registry unchanged, translation service heals, retry fills beta ---
    state.blockFail = false;
    state.translateRequests.length = 0;
    const r2 = await runNodeAsync(dir, 'update.js', env);
    const o2 = output(r2);
    assert.strictEqual(r2.status, 0, 'update.js retry exits 0:\n' + o2);
    assert(/registry unchanged/i.test(o2), 'second run detects unchanged registry:\n' + o2);
    assert(/translations updated — rebuilding/i.test(o2), 'second run rebuilds after filling translations:\n' + o2);
    assert(state.translateRequests.some(q => q.includes('Beta new offering FAIL.')), 'beta translation was retried on the unchanged registry');
    const t2 = readJsonFile(path.join(dir, 'translations.json'));
    assert.strictEqual(t2['beta.offering'].h, sha1('Beta new offering FAIL.'), 'retried translation cached with new hash');
    assert(/ПЕРЕВОД: Beta new offering FAIL\./.test(t2['beta.offering'].t), 'retried translation text cached');
    const { data: d2 } = readDataJs(dir);
    const m2 = Object.fromEntries(d2.entries.map(e => [e.id, e]));
    assert(/ПЕРЕВОД: Beta new offering FAIL\./.test(m2.beta.offering_ru || ''), 'beta offering translated after retry');
    const changes2 = readJsonFile(path.join(dir, 'changes.json'));
    assert.strictEqual(changes2.length, 1, 'no duplicate change record on translation-only retry');
    const betaPage2 = fs.readFileSync(path.join(dir, 'p', 'beta.html'), 'utf8');
    assert(/ПЕРЕВОД: Beta new offering FAIL\./.test(betaPage2), 'beta page rebuilt with fresh translation');

    // --- run 3: registry still unchanged, nothing missing -> no rebuild, no translation requests ---
    state.translateRequests.length = 0;
    const trans3Before = fs.readFileSync(path.join(dir, 'translations.json'), 'utf8');
    const r3 = await runNodeAsync(dir, 'update.js', env);
    const o3 = output(r3);
    assert.strictEqual(r3.status, 0, 'third run exits 0:\n' + o3);
    assert(/nothing to do/i.test(o3), 'third run has nothing to do:\n' + o3);
    assert.strictEqual(state.translateRequests.length, 0, 'no translation requests when everything is fresh');
    assert.strictEqual(fs.readFileSync(path.join(dir, 'translations.json'), 'utf8'), trans3Before, 'translations.json unchanged');
  } finally {
    await new Promise(res => srv.close(res));
  }
}

/* ---------------- build fixtures ---------------- */
function simpleEntry(id, name) {
  return {
    id, name, category: 'api-free-tier', url: 'https://' + id + '.example/', offering: name + ' offering.',
    limits: name + ' limits.',
    api: { base_url: 'https://' + id + '.example/v1', key_url: 'https://' + id + '.example/keys', model_ids: [id + '-m'] },
    data_use: { trains: 'no' }, last_verified: '2026-12-24',
  };
}
function simpleRegistry(ids) {
  return { generated: '2026-12-24', entries: ids.map(id => simpleEntry(id, id === 'partner-one' ? 'Partner One' : id)) };
}
function writeBuildInputs(dir, ids) {
  copySources(dir);
  writeJson(dir, 'index.raw.json', simpleRegistry(ids || ['plain-one', 'plain-two']));
  fs.writeFileSync(path.join(dir, 'translations.json'), '{}', 'utf8');
  writeJson(dir, 'rufix.lock.json', {});
  fs.writeFileSync(path.join(dir, 'changes.json'), '[]\n', 'utf8');
}

/* ---------------- test 7: local fonts + service worker ---------------- */
async function testLocalFontsAndSw() {
  const fontsCss = fs.readFileSync(path.join(ROOT, 'fonts.css'), 'utf8');
  const fontsCssNoComments = fontsCss.replace(/\/\*[\s\S]*?\*\//g, '');
  assert(!/https?:\/\//.test(fontsCssNoComments), 'fonts.css has no external URLs');
  assert(!/\/\//.test(fontsCssNoComments), 'fonts.css has no protocol-relative URLs');
  assert(/font-family:\s*'Inter'/.test(fontsCss) && /font-family:\s*'JetBrains Mono'/.test(fontsCss), 'Inter and JetBrains Mono declared locally');
  const urls = [...fontsCss.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)].map(m => m[1]);
  assert(urls.length >= 8, 'fonts.css declares local woff2 faces');
  for (const u of urls) {
    assert(/^fonts\/[a-z0-9-]+\.woff2$/.test(u), 'font url is local: ' + u);
    const p = path.join(ROOT, u);
    assert(fs.existsSync(p) && fs.statSync(p).size > 500, 'local font file exists and is non-empty: ' + u);
    const head = fs.readFileSync(p).subarray(0, 4).toString('ascii');
    assert.strictEqual(head, 'wOF2', 'local font file is woff2: ' + u);
  }
  assert(fs.existsSync(path.join(ROOT, 'fonts', 'LICENSE-Inter.txt')) && fs.statSync(path.join(ROOT, 'fonts', 'LICENSE-Inter.txt')).size > 0, 'Inter license shipped');
  assert(fs.existsSync(path.join(ROOT, 'fonts', 'LICENSE-JetBrainsMono.txt')) && fs.statSync(path.join(ROOT, 'fonts', 'LICENSE-JetBrainsMono.txt')).size > 0, 'JetBrains Mono license shipped');
  const woffOnDisk = fs.readdirSync(path.join(ROOT, 'fonts')).filter(f => f.endsWith('.woff2')).map(f => 'fonts/' + f).sort();
  assert.deepStrictEqual([...new Set(urls)].sort(), woffOnDisk, 'every local woff2 file is declared in fonts.css');

  // No Google Fonts references in generated HTML or templates.
  const htmlFiles = walk(ROOT).filter(f => f.endsWith('.html'));
  assert(htmlFiles.length > 50, 'generated HTML pages found: ' + htmlFiles.length);
  for (const f of htmlFiles) {
    const html = fs.readFileSync(f, 'utf8');
    assert(!/fonts\.googleapis|fonts\.gstatic|fonts\.google/i.test(html), 'no Google Fonts reference in ' + path.relative(ROOT, f));
    assert(/href="(?:\.\.\/)?fonts\.css"/.test(html), 'local fonts.css linked in ' + path.relative(ROOT, f));
  }
  for (const f of ['build.js', 'index.html', 'sw.js', 'page.css', 'fonts.css']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert(!/fonts\.googleapis|fonts\.gstatic/i.test(src), 'no Google Fonts reference in ' + f);
  }
  for (const f of ['page.css', 'index.html']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert(!/<link[^>]+preconnect/i.test(src), 'no font preconnect left in ' + f);
  }

  // Service worker cache was bumped and precaches new files.
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert(/const CACHE = 'freeapis-v(\d+)';/.test(sw) && !/const CACHE = 'freeapis-v8';/.test(sw), 'service worker cache version bumped past v8');
  const coreMatch = sw.match(/const CORE = \[([\s\S]*?)\];/);
  assert(coreMatch, 'service worker CORE array found');
  const core = [...coreMatch[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  for (const need of ['./fonts.css', './legal.html', './recipes.html', './rating.html', './changes.html', ...woffOnDisk.map(u => './' + u)]) {
    assert(core.includes(need), 'service worker precaches ' + need);
  }
  for (const c of core) {
    const rel = c.replace(/^\.\//, '');
    if (!rel) continue;
    assert(fs.existsSync(path.join(ROOT, rel)), 'service worker precache entry exists: ' + c);
  }
}

/* ---------------- test 8: health checks with stub HTTP server ---------------- */
function startHealthStub(state) {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      state.requests.push(u.pathname);
      if (u.pathname === '/ok/chat/completions') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: 'SECRET-BODY-MARKER' } }] }));
        }, state.okDelayMs || 45);
        return;
      }
      if (u.pathname === '/rate/chat/completions') { res.writeHead(429); res.end('{"error":"rate"}'); return; }
      if (u.pathname === '/auth/chat/completions') { res.writeHead(401); res.end('{"error":"auth"}'); return; }
      if (u.pathname === '/server/chat/completions') { res.writeHead(500); res.end('{"error":"server"}'); return; }
      if (u.pathname === '/notfound/chat/completions') { res.writeHead(404); res.end('{"error":"model_not_found"}'); return; }
      if (u.pathname === '/flaky/chat/completions') {
        state.flakyHits = (state.flakyHits || 0) + 1;
        if (state.flakyHits === 1) { res.writeHead(500); res.end('{"error":"temporary"}'); return; }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
        return;
      }
      if (u.pathname === '/timeout/chat/completions') { return; } // never answers
      res.writeHead(404); res.end('not found');
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }));
  });
}
function buildHealthConfig(port, enabled) {
  const base = { enabled: true, timeout_ms: 3000 };
  const p = (id, path, keyEnv, extra) => Object.assign({ id, name: id, base_url: 'http://127.0.0.1:' + port + path, model: 'm-' + id, key_env: keyEnv }, base, extra || {});
  return {
    providers: [
      p('ok', '/ok', 'HEALTH_KEY_OK'),
      p('rate', '/rate', 'HEALTH_KEY_RATE'),
      p('auth', '/auth', 'HEALTH_KEY_AUTH'),
      p('server', '/server', 'HEALTH_KEY_SERVER'),
      p('notfound', '/notfound', 'HEALTH_KEY_NOTFOUND'),
      p('flaky', '/flaky', 'HEALTH_KEY_FLAKY'),
      p('timeout', '/timeout', 'HEALTH_KEY_TIMEOUT', { timeout_ms: 200 }),
      p('nokey', '/ok', 'HEALTH_KEY_MISSING'),
      Object.assign(p('disabled', '/ok', 'HEALTH_KEY_DISABLED'), { enabled: false }),
    ],
  };
}
function scanFilesForText(dir, text) {
  for (const f of walk(dir)) {
    const buf = fs.readFileSync(f);
    if (buf.includes(Buffer.from(text, 'utf8'))) return f;
  }
  return '';
}
async function testHealthChecks() {
  const SECRET = 'test-fixture-secret-check-key-9f8e7d6c5b4a';
  const state = { requests: [], okDelayMs: 45 };
  const { srv, port } = await startHealthStub(state);
  try {
    const keyEnv = {
      HEALTH_KEY_OK: SECRET, HEALTH_KEY_RATE: SECRET, HEALTH_KEY_AUTH: SECRET,
      HEALTH_KEY_SERVER: SECRET, HEALTH_KEY_NOTFOUND: SECRET, HEALTH_KEY_FLAKY: SECRET,
      HEALTH_KEY_TIMEOUT: SECRET, HEALTH_KEY_DISABLED: SECRET,
    };

    // --- Run A: fresh history, all result types, fewer than 24 measurements ---
    const dirA = makeTmp('health-a');
    fs.copyFileSync(path.join(ROOT, 'check.js'), path.join(dirA, 'check.js'));
    writeJson(dirA, 'health.config.json', buildHealthConfig(port));
    const envA = {
      HEALTH_CONFIG: path.join(dirA, 'health.config.json'),
      HEALTH_HISTORY_DIR: path.join(dirA, 'health'),
      HEALTH_SUMMARY: path.join(dirA, 'health.summary.json'),
      ...keyEnv,
    };
    const rA = await runNodeAsync(dirA, 'check.js', envA);
    const outA = output(rA);
    assert.strictEqual(rA.status, 0, 'check.js exits 0 on Node current:\n' + outA);
    assert(!/require is not defined/.test(outA), 'check.js is CommonJS and runs without ESM error');
    const summaryA = readJsonFile(path.join(dirA, 'health.summary.json'));
    assert.strictEqual(summaryA.sourceNote, 'замер из одной точки', 'summary notes single-point measurement');
    assert.strictEqual(summaryA.note, 'мало данных', '<24 counted measurements -> мало данных');
    assert.strictEqual(summaryA.uptimePercent, null, 'no uptime percentage with <24 measurements');
    assert.strictEqual(summaryA.measurementCount, 4, 'only ok + server_error + timeout are counted: rate_limited, auth_error and request_error excluded');
    assert.strictEqual(summaryA.totalChecks, 7, 'all 7 active providers (including request_error and retried ok) recorded');
    assert.strictEqual(summaryA.providers.ok.measurementCount, 1, 'ok provider counted');
    assert(summaryA.providers.ok.medianLatencyMs >= 40, 'latency measured for ok request: ' + summaryA.providers.ok.medianLatencyMs);
    assert.strictEqual(summaryA.providers.ok.firstTrySuccessPercent, 100, 'ok first try');
    assert.strictEqual(summaryA.providers.rate.measurementCount, 0, '429 is not counted as unavailability');
    assert.strictEqual(summaryA.providers.rate.resultCounts.rate_limited, 1, '429 recorded separately');
    assert.strictEqual(summaryA.providers.auth.resultCounts.auth_error, 1, '401 is auth_error');
    assert.strictEqual(summaryA.providers.auth.measurementCount, 0, 'our-key 401 is not counted as unavailability');
    assert.strictEqual(summaryA.providers.notfound.resultCounts.request_error, 1, '404 is request_error, not auth_error');
    assert.strictEqual(summaryA.providers.notfound.resultCounts.auth_error, 0, '404 is not auth_error');
    assert.strictEqual(summaryA.providers.notfound.lastResult, 'request_error', '404 stays visible as lastResult');
    assert.strictEqual(summaryA.providers.notfound.measurementCount, 0, 'request_error is not provider downtime');
    assert.strictEqual(summaryA.providers.server.measurementCount, 1, '500 counted');
    assert.strictEqual(summaryA.providers.timeout.measurementCount, 1, 'timeout counted');
    assert.strictEqual(summaryA.providers.flaky.resultCounts.ok, 1, '500 then 200 is an ok result');
    assert.strictEqual(summaryA.providers.flaky.firstTrySuccessPercent, 0, 'successful retry is not a first-try success');
    assert.strictEqual(summaryA.resultCounts.request_error, 1, 'aggregate request_error count');
    assert.strictEqual(summaryA.providers.nokey.skipped, true, 'provider without key is skipped');
    assert.strictEqual(summaryA.providers.disabled.skipped, true, 'disabled provider is skipped');
    assert.strictEqual(summaryA.providers.ok.lastCheck, new Date().toISOString().slice(0, 10), 'last check date recorded');
    assert(state.requests.filter(x => x === '/server/chat/completions').length >= 2, 'retry on 5xx');
    assert(state.requests.filter(x => x === '/flaky/chat/completions').length === 2, 'flaky provider retried exactly once');
    assert(state.requests.filter(x => x === '/timeout/chat/completions').length >= 1, 'timeout request attempted');
    const histA = readJsonFile(path.join(dirA, 'health', 'history.json'));
    const byProv = id => histA.filter(r => r.providerId === id);
    assert.strictEqual(byProv('ok')[0].result, 'ok', 'history records ok');
    assert.strictEqual(byProv('rate')[0].result, 'rate_limited', 'history records rate_limited');
    assert.strictEqual(byProv('auth')[0].result, 'auth_error', 'history records auth_error');
    assert.strictEqual(byProv('notfound')[0].result, 'request_error', 'history records request_error');
    assert.strictEqual(byProv('server')[0].result, 'server_error', 'history records server_error');
    assert.strictEqual(byProv('timeout')[0].result, 'timeout', 'history records timeout');
    assert.strictEqual(byProv('flaky')[0].result, 'ok', 'history records final ok for flaky provider');
    assert.strictEqual(byProv('flaky')[0].retried, true, 'history marks successful retry as retried');
    assert.strictEqual(byProv('nokey').length, 0, 'no history for keyless provider');
    assert.strictEqual(byProv('disabled').length, 0, 'no history for disabled provider');
    assert(!outA.includes(SECRET), 'API key is not printed to stdout/stderr');
    assert.strictEqual(scanFilesForText(dirA, SECRET), '', 'API key is not stored in any file');
    assert.strictEqual(scanFilesForText(dirA, 'SECRET-BODY-MARKER'), '', 'provider response body is not stored');

    // --- Run B: 30-day pruning, >=24 measurements, uptime and median ---
    const dirB = makeTmp('health-b');
    fs.copyFileSync(path.join(ROOT, 'check.js'), path.join(dirB, 'check.js'));
    writeJson(dirB, 'health.config.json', buildHealthConfig(port));
    fs.mkdirSync(path.join(dirB, 'health'), { recursive: true });
    const nowMs = Date.now();
    const recentIso = new Date(nowMs - 2 * 86400000).toISOString();
    const oldIso = new Date(nowMs - 31 * 86400000).toISOString();
    const olderIso = new Date(nowMs - 40 * 86400000).toISOString();
    const seeded = [];
    for (let i = 0; i < 20; i++) seeded.push({ ts: recentIso, providerId: 'ok', result: 'ok', status: 200, latencyMs: 100 });
    for (let i = 0; i < 4; i++) seeded.push({ ts: recentIso, providerId: 'ok', result: 'server_error', status: 500, latencyMs: 50 });
    seeded.push({ ts: oldIso, providerId: 'ok', result: 'ok', status: 200, latencyMs: 7 });
    seeded.push({ ts: olderIso, providerId: 'ghost', result: 'ok', status: 200, latencyMs: 7 });
    fs.writeFileSync(path.join(dirB, 'health', 'history.json'), JSON.stringify(seeded, null, 1), 'utf8');
    const envB = {
      HEALTH_CONFIG: path.join(dirB, 'health.config.json'),
      HEALTH_HISTORY_DIR: path.join(dirB, 'health'),
      HEALTH_SUMMARY: path.join(dirB, 'health.summary.json'),
      ...keyEnv,
    };
    const rB = await runNodeAsync(dirB, 'check.js', envB);
    assert.strictEqual(rB.status, 0, 'check.js second run exits 0:\n' + output(rB));
    const summaryB = readJsonFile(path.join(dirB, 'health.summary.json'));
    assert.strictEqual(summaryB.providers.ok.measurementCount, 25, 'old >30d records pruned; 20 ok + 4 server + 1 new ok remain');
    assert.strictEqual(summaryB.providers.ok.uptimePercent, 84, 'uptime computed over >=24 counted measurements: 21/25 = 84%');
    assert.strictEqual(summaryB.providers.ok.medianLatencyMs, 100, 'median latency over ok measurements');
    assert.strictEqual(summaryB.providers.ok.note, '', 'no мало данных note when >=24 measurements');
    assert(summaryB.uptimePercent !== null, 'overall uptime percentage available with >=24 measurements');
    const histB = readJsonFile(path.join(dirB, 'health', 'history.json'));
    assert(!histB.some(x => x.ts === oldIso || x.ts === olderIso || x.providerId === 'ghost'), 'records older than 30 days are removed');
    assert.strictEqual(scanFilesForText(dirB, SECRET), '', 'API key is not stored in any history/summary file');
    assert(!output(rB).includes(SECRET), 'API key not in second run output');
    assert(!output(rB).includes('SECRET-BODY-MARKER'), 'response body not in second run output');

    // --- 25 consecutive 404 responses stay visible as request_error in the summary ---
    const dir404 = makeTmp('health-404');
    fs.copyFileSync(path.join(ROOT, 'check.js'), path.join(dir404, 'check.js'));
    const cfg404 = { providers: Array.from({ length: 25 }, (_, i) => ({
      id: 'p' + i, name: 'P' + i, base_url: 'http://127.0.0.1:' + port + '/notfound',
      model: 'missing-model', key_env: 'HEALTH_KEY_NOTFOUND', timeout_ms: 3000, enabled: true,
    })) };
    writeJson(dir404, 'health.config.json', cfg404);
    const r404 = await runNodeAsync(dir404, 'check.js', {
      HEALTH_CONFIG: path.join(dir404, 'health.config.json'),
      HEALTH_HISTORY_DIR: path.join(dir404, 'health'),
      HEALTH_SUMMARY: path.join(dir404, 'health.summary.json'),
      HEALTH_KEY_NOTFOUND: SECRET,
    });
    assert.strictEqual(r404.status, 0, '25x404 check exits 0:\n' + output(r404));
    const s404 = readJsonFile(path.join(dir404, 'health.summary.json'));
    assert.strictEqual(s404.totalChecks, 25, '25 requests recorded');
    assert.strictEqual(s404.measurementCount, 0, '404 is not counted as provider downtime');
    assert.strictEqual(s404.resultCounts.request_error, 25, 'all 25 404 responses visible as request_error in summary');
    assert.strictEqual(s404.resultCounts.auth_error, 0, '404 must not be classified as auth_error');
    assert.strictEqual(s404.lastResult, 'request_error', 'summary keeps lastResult = request_error');
    assert.strictEqual(s404.note, 'мало данных', 'no uptime percentage without counted measurements');
    assert.strictEqual(s404.providers.p0.resultCounts.request_error, 1, 'per-provider request_error count');
    assert.strictEqual(s404.providers.p0.lastResult, 'request_error', 'per-provider lastResult request_error');
    const hist404 = readJsonFile(path.join(dir404, 'health', 'history.json'));
    assert.strictEqual(hist404.length, 25, 'history has 25 records');
    assert(hist404.every(r => r.result === 'request_error'), 'every 404 history record is request_error');

    // --- 500 then 200: successful retry is marked retried and is not a first-try success ---
    state.flakyHits = 0;
    const flakyBefore = state.requests.filter(x => x === '/flaky/chat/completions').length;
    const dirF = makeTmp('health-flaky');
    fs.copyFileSync(path.join(ROOT, 'check.js'), path.join(dirF, 'check.js'));
    writeJson(dirF, 'health.config.json', { providers: [{
      id: 'flaky', name: 'Flaky', base_url: 'http://127.0.0.1:' + port + '/flaky',
      model: 'm-flaky', key_env: 'HEALTH_KEY_FLAKY', timeout_ms: 3000, enabled: true,
    }] });
    const rF = await runNodeAsync(dirF, 'check.js', {
      HEALTH_CONFIG: path.join(dirF, 'health.config.json'),
      HEALTH_HISTORY_DIR: path.join(dirF, 'health'),
      HEALTH_SUMMARY: path.join(dirF, 'health.summary.json'),
      HEALTH_KEY_FLAKY: SECRET,
    });
    assert.strictEqual(rF.status, 0, 'flaky check exits 0:\n' + output(rF));
    const sF = readJsonFile(path.join(dirF, 'health.summary.json'));
    assert.strictEqual(state.requests.filter(x => x === '/flaky/chat/completions').length - flakyBefore, 2, 'flaky provider called twice (500 then 200)');
    assert.strictEqual(sF.providers.flaky.resultCounts.ok, 1, 'flaky result is ok after retry');
    assert.strictEqual(sF.providers.flaky.retried, undefined, 'retried flag is stored per history record, not summary');
    assert.strictEqual(sF.providers.flaky.firstTrySuccessPercent, 0, '500 then 200 is not 100% first-try success');
    assert.strictEqual(sF.firstTrySuccessPercent, 0, 'overall first-try success is 0%');
    const histF = readJsonFile(path.join(dirF, 'health', 'history.json'));
    assert.strictEqual(histF.length, 1, 'one measurement recorded');
    assert.strictEqual(histF[0].result, 'ok', 'final result ok');
    assert.strictEqual(histF[0].retried, true, 'successful retry is marked retried=true');

    // --- Build integration: provider pages RU/EN, catalog KPI, rating unchanged ---
    const browser = findBrowser();
    const dirC = makeTmp('health-build');
    writeBuildInputs(dirC, ['ok', 'rate', 'auth', 'server', 'timeout', 'notfound', 'flaky']);
    const rNoHealth = runNode(dirC, 'build.js');
    assert.strictEqual(rNoHealth.status, 0, 'build without health succeeds:\n' + output(rNoHealth));
    const before = readDataJs(dirC).data;
    assert.deepStrictEqual(before.health, {}, 'no health summary -> empty health object in data.js');
    assert(!before.entries.some(e => e.health), 'no entry health without measurements');
    const noHealthPage = fs.readFileSync(path.join(dirC, 'p', 'ok.html'), 'utf8');
    assert(!noHealthPage.includes('class="pg-card pg-health"'), 'no availability block on provider page without measurements');
    if (browser) {
      const noHealthProbe = await probeViewport(browser, path.join(dirC, 'index.html'), 375, 800, '!!document.querySelector(".kpi-health")');
      assert.strictEqual(noHealthProbe.action, false, 'no health KPI in catalog while there are no measurements');
    }
    // A summary with zero measurements must also hide KPI and provider block.
    writeJson(dirC, 'health.summary.json', {
      generatedAt: '', lastCheck: '', sourceNote: 'замер из одной точки', totalChecks: 0, measurementCount: 0,
      uptimePercent: null, firstTrySuccessPercent: null, medianLatencyMs: null, resultCounts: {}, lastResult: '', note: 'мало данных',
      providers: { ok: { skipped: false, totalChecks: 0, measurementCount: 0, uptimePercent: null, firstTrySuccessPercent: null, medianLatencyMs: null, resultCounts: {}, lastResult: '', lastCheck: '', note: 'мало данных' } },
    });
    const rZero = runNode(dirC, 'build.js');
    assert.strictEqual(rZero.status, 0, 'build with zero-measurement summary succeeds:\n' + output(rZero));
    const dZero = readDataJs(dirC).data;
    assert(!dZero.entries.some(e => e.health), 'zero-measurement summary does not attach entry health');
    assert(!fs.readFileSync(path.join(dirC, 'p', 'ok.html'), 'utf8').includes('class="pg-card pg-health"'), 'zero-measurement summary does not render provider block');
    if (browser) {
      const zeroProbe = await probeViewport(browser, path.join(dirC, 'index.html'), 375, 800, '!!document.querySelector(".kpi-health")');
      assert.strictEqual(zeroProbe.action, false, 'zero-measurement summary does not render catalog KPI');
    }
    fs.copyFileSync(path.join(dirA, 'health.summary.json'), path.join(dirC, 'health.summary.json'));
    const rC = runNode(dirC, 'build.js');
    assert.strictEqual(rC.status, 0, 'build with health summary succeeds:\n' + output(rC));
    const after = readDataJs(dirC).data;
    assert.strictEqual(after.health.totalChecks, 7, 'data.js carries aggregate totalChecks from summary');
    assert.strictEqual(after.health.measurementCount, 4, 'data.js carries aggregate counted measurements');
    assert.strictEqual(after.health.resultCounts.request_error, 1, 'data.js carries request_error count');
    assert.strictEqual(after.health.lastResult, 'timeout', 'data.js carries lastResult');
    assert.strictEqual(after.health.firstTrySuccessPercent, 25, 'data.js carries first-try success share');
    assert.strictEqual(after.health.note, 'мало данных', 'data.js carries мало данных');
    const eOk = after.entries.find(e => e.id === 'ok');
    assert(eOk && eOk.health, 'entry has health block');
    assert.strictEqual(eOk.health.totalChecks, 1, 'entry health totalChecks');
    assert.strictEqual(eOk.health.measurementCount, 1, 'entry health count');
    assert.strictEqual(eOk.health.firstTrySuccessPercent, 100, 'entry first-try success');
    assert(eOk.health.medianLatencyMs >= 40, 'entry health median latency');
    assert.strictEqual(eOk.health.note, 'мало данных', 'entry health note');
    const eNotFound = after.entries.find(e => e.id === 'notfound');
    assert(eNotFound && eNotFound.health, '404 provider entry has health block');
    assert.strictEqual(eNotFound.health.lastResult, 'request_error', 'entry shows request_error');
    assert.strictEqual(eNotFound.health.resultCounts.request_error, 1, 'entry carries request_error count');
    const eFlaky = after.entries.find(e => e.id === 'flaky');
    assert(eFlaky && eFlaky.health, 'flaky provider entry has health block');
    assert.strictEqual(eFlaky.health.firstTrySuccessPercent, 0, 'entry first-try success 0% for retried success');
    // rating and sorting untouched
    const beforeById = Object.fromEntries(before.entries.map(e => [e.id, e]));
    for (const e of after.entries) {
      assert.strictEqual(e.score, beforeById[e.id].score, 'health data does not change score: ' + e.id);
      assert.deepStrictEqual(e.parts, beforeById[e.id].parts, 'health data does not change score parts: ' + e.id);
    }
    const pOk = fs.readFileSync(path.join(dirC, 'p', 'ok.html'), 'utf8');
    for (const piece of ['Доступность', 'Availability', 'Замер идёт из одной точки', 'single point', 'мало данных', 'not enough data', 'Последняя проверка', 'Last check']) {
      assert(pOk.includes(piece), 'provider page health block contains RU/EN text: ' + piece);
    }
    assert(pOk.includes('data-hlang="ru"') && pOk.includes('data-hlang="en"'), 'provider health block has RU and EN variants');
    assert(pOk.includes('pg-hbtn'), 'provider health block has language buttons');
    assert(!fs.readFileSync(path.join(dirC, 'p', 'server.html'), 'utf8').includes('pg-lang"'), 'provider page does not add a full page language switcher');
    const pNotFound = fs.readFileSync(path.join(dirC, 'p', 'notfound.html'), 'utf8');
    assert(pNotFound.includes('Ошибки запроса (4xx, кроме 429)'), 'provider page shows request_error separately (RU)');
    assert(pNotFound.includes('Request errors (4xx except 429)'), 'provider page shows request_error separately (EN)');

    // --- 404 summary reaching data.js and catalog after build ---
    const dir404b = makeTmp('health-404-build');
    writeBuildInputs(dir404b, ['p0', 'p1']);
    fs.copyFileSync(path.join(dir404, 'health.summary.json'), path.join(dir404b, 'health.summary.json'));
    const r404b = runNode(dir404b, 'build.js');
    assert.strictEqual(r404b.status, 0, 'build with 25x404 summary succeeds:\n' + output(r404b));
    const d404 = readDataJs(dir404b).data;
    assert.strictEqual(d404.health.resultCounts.request_error, 25, '25 request_error measurements reach data.js after build');
    assert.strictEqual(d404.health.lastResult, 'request_error', 'request_error lastResult reaches data.js');
    assert.strictEqual(d404.health.totalChecks, 25, 'totalChecks reaches data.js');
    assert.strictEqual(d404.entries.find(e => e.id === 'p0').health.totalChecks, 1, 'per-provider 404 measurement reaches data.js');
    if (browser) {
      const dom404 = dumpDom(browser, path.join(dir404b, 'index.html'));
      assert(dom404.includes('ошибки запроса (4xx, кроме 429): 25'), 'catalog KPI shows 25 request errors');
    }

    // --- 375 px: no horizontal scroll on provider page and catalog; RU/EN toggle works ---
    if (browser) {
      const toggleExpr = `(() => {
        var b = document.querySelector('.pg-hbtn[data-hlang="en"]');
        if (b) b.click();
        var ru = document.querySelector('.pg-hblock[data-hlang="ru"]');
        var en = document.querySelector('.pg-hblock[data-hlang="en"]');
        return {
          clicked: !!b,
          ruVisible: ru ? getComputedStyle(ru).display !== 'none' : null,
          enVisible: en ? getComputedStyle(en).display !== 'none' : null,
          enText: en ? en.innerText : ''
        };
      })()`;
      const pRes = await probeViewport(browser, path.join(dirC, 'p', 'ok.html'), 375, 800, toggleExpr);
      assert(pRes.innerWidth === 375, 'provider page viewport is 375px: ' + pRes.innerWidth);
      assert(pRes.scrollWidth <= pRes.innerWidth + 1, 'no horizontal scroll at 375px on provider page: scrollWidth=' + pRes.scrollWidth);
      assert(pRes.action && pRes.action.clicked, 'provider health EN button clicked');
      assert.strictEqual(pRes.action.ruVisible, false, 'RU health block hidden after switching to EN');
      assert.strictEqual(pRes.action.enVisible, true, 'EN health block visible after switching to EN');
      assert(/single point/.test(pRes.action.enText) && /not enough data|Uptime/.test(pRes.action.enText), 'EN health block shows English text: ' + pRes.action.enText.slice(0, 160));

      const idxExpr = `(() => {
        var before = (document.querySelector('.kpi-health') || {}).innerText || '';
        var b = document.querySelector('#lang-switch button[data-lang="en"]');
        if (b) b.click();
        var after = (document.querySelector('.kpi-health') || {}).innerText || '';
        return { before: before, after: after, switched: !!b };
      })()`;
      const iRes = await probeViewport(browser, path.join(dirC, 'index.html'), 375, 800, idxExpr);
      assert(iRes.innerWidth === 375, 'catalog viewport is 375px: ' + iRes.innerWidth);
      assert(iRes.scrollWidth <= iRes.innerWidth + 1, 'no horizontal scroll at 375px on catalog: scrollWidth=' + iRes.scrollWidth);
      assert(iRes.action && iRes.action.switched, 'catalog language switch found');
      assert(/замеров доступности/.test(iRes.action.before) && /мало данных/.test(iRes.action.before) && /замер из одной точки/.test(iRes.action.before), 'catalog KPI shows RU health text: ' + iRes.action.before);
      assert(/measurements/.test(iRes.action.after) && /not enough data/.test(iRes.action.after) && /single point/.test(iRes.action.after), 'catalog KPI shows EN health text: ' + iRes.action.after);
    } else {
      console.log('  (browser health layout check skipped: Edge/Chrome not found)');
    }
  } finally {
    try { srv.closeAllConnections && srv.closeAllConnections(); } catch (e) {}
    await new Promise(res => srv.close(res));
  }
}

/* ---------------- test 9: digest.js ---------------- */
async function testDigest() {
  const dir = makeTmp('digest');
  fs.copyFileSync(path.join(ROOT, 'digest.js'), path.join(dir, 'digest.js'));
  const changes = [
    {
      date: '2026-12-23T05:23:00Z', dateKey: '2026-12-23', generated: '2026-12-23',
      added: [{ id: 'new-one', name: 'New One', category: 'api-free-tier' }],
      removed: [{ id: 'old-one', name: 'Old One', category: 'trial' }],
      limits: [
        { id: 'p-up', name: 'Provider Up', old: '50 запросов в день', new: '100 запросов в день' },
        { id: 'p-down', name: 'Provider Down', old: '3 000 000 токенов/день', new: '1 000 000 токенов/день' },
        { id: 'p-unit', name: 'Provider Unit', old: '100 запросов в минуту', new: '1000 запросов в день' },
        { id: 'p-nonnum', name: 'Provider NonNum', old: 'без лимита', new: '100 запросов в день' },
      ],
      models: [{ id: 'p-models', name: 'Provider Models', added: ['model-new'], removed: ['model-old'], familiesAdded: [], familiesRemoved: [] }],
      staleFixes: [],
    },
    {
      date: '2026-12-18T05:23:00Z', dateKey: '2026-12-18', generated: '2026-12-18',
      added: [{ id: 'edge-in', name: 'Edge Included', category: 'api-free-tier' }],
      removed: [], limits: [], models: [], staleFixes: [],
    },
    {
      date: '2026-12-17T05:23:00Z', dateKey: '2026-12-17', generated: '2026-12-17',
      added: [{ id: 'edge-out', name: 'Edge Excluded', category: 'api-free-tier' }],
      removed: [], limits: [], models: [], staleFixes: [],
    },
    {
      date: '2026-12-10T05:23:00Z', dateKey: '2026-12-10', generated: '2026-12-10',
      added: [], removed: [], limits: [
        { id: 'p-old', name: 'Provider Old', old: '10 запросов в день', new: '20 запросов в день' },
      ], models: [], staleFixes: [],
    },
  ];
  writeJson(dir, 'changes.json', changes);
  const env = {
    FREEAPIS_NOW: '2026-12-24',
    FREEAPIS_CHANGES: path.join(dir, 'changes.json'),
    FREEAPIS_DRAFTS_DIR: path.join(dir, 'drafts'),
  };
  const r = await runNodeAsync(dir, 'digest.js', env);
  assert.strictEqual(r.status, 0, 'digest.js exits 0:\n' + output(r));
  const outFile = path.join(dir, 'drafts', 'digest-2026-12-24.md');
  assert(fs.existsSync(outFile), 'digest draft written to drafts/');
  const md = fs.readFileSync(outFile, 'utf8');
  assert(md.includes('## Лимиты сервисов'), 'limits section present');
  assert(md.includes('**Provider Up**') && md.includes('лимит подняли'), 'same unit/period numeric increase -> подняли');
  assert(md.includes('**Provider Down**') && md.includes('лимит урезали'), '"3 000 000" parsed as one number; decrease -> урезали');
  assert(md.includes('**Provider Unit**') && /Provider Unit[^\n]*лимит изменился/.test(md), 'different unit/period -> изменился');
  assert(md.includes('100 запросов в минуту') && md.includes('1000 запросов в день'), 'direction ambiguous case shows before and after');
  assert(md.includes('**Provider NonNum**') && /Provider NonNum[^\n]*лимит изменился/.test(md), 'non-numeric old limit -> изменился');
  assert(md.includes('Новые сервисы') && md.includes('New One') && md.includes('Edge Included'), 'new services in window (inclusive 7 days)');
  assert(!md.includes('Edge Excluded'), 'record 7 days before today is outside the window');
  assert(!md.includes('Provider Old'), 'record older than 7 days is excluded');
  assert(md.includes('Пропавшие сервисы') && md.includes('Old One'), 'removed services listed');
  assert(md.includes('Изменения моделей') && md.includes('model-new') && md.includes('model-old'), 'model changes listed');
  // Nothing sent: only the draft file was created by digest.js in the temp dir.
  const created = walk(dir).map(f => path.relative(dir, f).replace(/\\/g, '/'));
  assert.deepStrictEqual(created.filter(f => !['digest.js', 'changes.json'].includes(f)), ['drafts/digest-2026-12-24.md'], 'digest writes only the draft file');

  // No changes in window -> explicit message
  const dirEmpty = makeTmp('digest-empty');
  fs.copyFileSync(path.join(ROOT, 'digest.js'), path.join(dirEmpty, 'digest.js'));
  writeJson(dirEmpty, 'changes.json', [changes[3]]);
  const rE = await runNodeAsync(dirEmpty, 'digest.js', {
    FREEAPIS_NOW: '2026-12-24',
    FREEAPIS_CHANGES: path.join(dirEmpty, 'changes.json'),
    FREEAPIS_DRAFTS_DIR: path.join(dirEmpty, 'drafts'),
  });
  assert.strictEqual(rE.status, 0, 'digest empty exits 0:\n' + output(rE));
  const mdE = fs.readFileSync(path.join(dirEmpty, 'drafts', 'digest-2026-12-24.md'), 'utf8');
  assert(mdE.includes('Изменений за 7 дней не было'), 'empty window states no changes');

  // drafts/ is ignored and not exposed by the site build
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert(/^drafts\/$/m.test(gitignore), 'drafts/ is listed in .gitignore');
  const dirBuild = makeTmp('digest-site');
  writeBuildInputs(dirBuild, ['plain-one']);
  fs.mkdirSync(path.join(dirBuild, 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(dirBuild, 'drafts', 'digest-2026-12-24.md'), md, 'utf8');
  const rb = runNode(dirBuild, 'build.js', { SITE_URL: 'https://freeapis.test' });
  assert.strictEqual(rb.status, 0, 'build with drafts/ present succeeds:\n' + output(rb));
  const sitemap = fs.readFileSync(path.join(dirBuild, 'sitemap.xml'), 'utf8');
  assert(!/drafts/i.test(sitemap), 'sitemap does not include drafts/');
  for (const f of walk(dirBuild).filter(f => f.endsWith('.html') || f === path.join(dirBuild, 'data.js'))) {
    if (f.includes(path.sep + 'drafts' + path.sep)) continue;
    assert(!/drafts\//.test(fs.readFileSync(f, 'utf8')), 'generated site file does not reference drafts/: ' + path.relative(dirBuild, f));
  }
}

/* ---------------- test 10: dist/ contains only runtime files and all internal links resolve ---------------- */
async function testDist() {
  const dir = makeTmp('dist');
  writeBuildInputs(dir, ['partner-one', 'plain-one', 'token-harbor', 'dl-new', 'groq-free', 'google-ai-studio']);
  // Forbidden inputs present in the workspace must never reach dist/.
  fs.writeFileSync(path.join(dir, 'review1.txt'), 'private review notes', 'utf8');
  fs.mkdirSync(path.join(dir, 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'drafts', 'digest-2026-12-24.md'), 'draft', 'utf8');
  fs.mkdirSync(path.join(dir, 'health'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'health', 'history.json'), '[]', 'utf8');

  const r = runNode(dir, 'build-dist.js', { SITE_URL: 'https://freeapis.test' });
  assert.strictEqual(r.status, 0, 'build-dist.js succeeds:\n' + output(r));
  const dist = path.join(dir, 'dist');
  assert(fs.existsSync(dist) && fs.statSync(dist).isDirectory(), 'dist/ directory created');
  const files = walk(dist).map(f => path.relative(dist, f).replace(/\\/g, '/')).sort();
  const fileSet = new Set(files);

  // Required runtime files are present.
  for (const need of [
    'index.html', 'data.js', 'urlsafe.js', 'sw.js', 'page.css', 'fonts.css',
    'manifest.webmanifest', 'icon.svg', 'robots.txt', 'sitemap.xml',
    'recipes.html', 'rating.html', 'changes.html', 'legal.html',
    'p/partner-one.html', 'p/plain-one.html', 'fonts/inter-latin.woff2',
  ]) {
    assert(fileSet.has(need), 'dist/ contains required file: ' + need);
  }
  assert(files.some(f => /^m\/[^/]+\.html$/.test(f)), 'dist/ contains model pages');

  // Only runtime site assets are allowed.
  const ALLOWED = [
    /^(index|recipes|rating|changes|legal)\.html$/,
    /^data\.js$/, /^urlsafe\.js$/, /^sw\.js$/,
    /^page\.css$/, /^fonts\.css$/,
    /^manifest\.webmanifest$/, /^icon\.svg$/, /^robots\.txt$/, /^sitemap\.xml$/,
    /^fonts\/[A-Za-z0-9._-]+\.woff2$/,
    /^p\/[A-Za-z0-9_-]+\.html$/,
    /^m\/[A-Za-z0-9._-]+\.html$/,
  ];
  for (const f of files) {
    assert(ALLOWED.some(re => re.test(f)), 'unexpected file in dist/: ' + f);
  }
  const forbidden = ['build.js', 'build-dist.js', 'test.js', 'check.js', 'digest.js', 'update.js', 'translate.js', 'serve.js',
    'index.raw.json', 'translations.json', 'health.config.json', 'health.summary.json',
    'rufix.lock.json', 'README.md', 'review1.txt', 'history.json', 'summary.json'];
  for (const f of files) {
    assert(!forbidden.includes(path.posix.basename(f)), 'forbidden source/config file in dist/: ' + f);
    assert(!/^(drafts|health)\//.test(f), 'drafts/ or health/ leaked into dist/: ' + f);
  }
  assert(!walk(dist).some(f => /drafts|review1|health|node_modules|\.git/i.test(path.relative(dist, f).replace(/\\/g, '/'))), 'no drafts/review/health paths in dist/');
  assert(!files.some(f => /\.json$/.test(f)), 'no JSON files in dist/ (manifest is .webmanifest)');
  assert(!files.some(f => /\.js$/.test(f) && !['data.js', 'urlsafe.js', 'sw.js'].includes(f)), 'no extra scripts in dist/');

  // Every internal href/src in every HTML page resolves to a file inside dist/.
  function checkTarget(relFile, raw) {
    const h = decodeEntities(String(raw || '')).trim();
    if (!h || h.startsWith('#')) return;
    if (/^https?:\/\//i.test(h)) return;
    assert(!/^(javascript|data|vbscript|file|blob):/i.test(h), 'unsafe scheme in dist HTML ' + relFile + ': ' + h);
    assert(!h.startsWith('//') && !h.includes('\\'), 'unsafe href in dist HTML ' + relFile + ': ' + h);
    let target = h.split('#')[0].split('?')[0];
    if (!target) return;
    let resolved;
    if (target.startsWith('/')) resolved = path.posix.normalize(target.slice(1));
    else resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), target));
    if (resolved === '' || resolved === '.' || target.endsWith('/')) resolved = path.posix.join(resolved, 'index.html');
    assert(!resolved.startsWith('../') && resolved !== '..', 'link escapes dist/ in ' + relFile + ': ' + h);
    const abs = path.join(dist, resolved);
    assert(fs.existsSync(abs) && fs.statSync(abs).isFile(), 'broken internal link in ' + relFile + ': ' + h + ' -> ' + resolved);
  }
  const htmlFiles = files.filter(f => f.endsWith('.html'));
  assert(htmlFiles.length >= 8, 'dist has HTML pages: ' + htmlFiles.length);
  let linksChecked = 0;
  for (const rel of htmlFiles) {
    const html = fs.readFileSync(path.join(dist, rel), 'utf8');
    for (const m of html.matchAll(/<script[^>]*\bsrc\s*=\s*"([^"]*)"/gi)) { linksChecked++; checkTarget(rel, m[1]); }
    const markup = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
    const re = /\b(?:href|src)\s*=\s*"([^"]*)"/gi;
    let m;
    while ((m = re.exec(markup))) { linksChecked++; checkTarget(rel, m[1]); }
  }
  assert(linksChecked > 100, 'internal links checked: ' + linksChecked);

  // CSS url(...) references resolve inside dist/.
  for (const cssRel of ['fonts.css', 'page.css']) {
    const css = fs.readFileSync(path.join(dist, cssRel), 'utf8');
    for (const m of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
      const u = m[2].trim();
      if (!u || u.startsWith('#') || /^data:/i.test(u)) continue;
      let resolved;
      if (/^https?:\/\//i.test(u)) continue;
      resolved = u.startsWith('/') ? path.posix.normalize(u.slice(1)) : path.posix.normalize(path.posix.join(path.posix.dirname(cssRel), u.split('#')[0].split('?')[0]));
      assert(fs.existsSync(path.join(dist, resolved)), 'broken CSS url in ' + cssRel + ': ' + u);
    }
  }

  // Manifest icon/start_url exist.
  const manifest = JSON.parse(fs.readFileSync(path.join(dist, 'manifest.webmanifest'), 'utf8'));
  for (const ic of manifest.icons || []) checkTarget('manifest.webmanifest', ic.src);
  if (manifest.start_url) checkTarget('manifest.webmanifest', manifest.start_url);

  // Service worker precache list points to files present in dist/.
  const sw = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
  const coreMatch = sw.match(/const CORE = \[([\s\S]*?)\];/);
  assert(coreMatch, 'sw.js CORE found in dist');
  for (const m of coreMatch[1].matchAll(/'([^']+)'/g)) {
    const c = m[1];
    const rel = c === './' ? 'index.html' : c.replace(/^\.\//, '');
    if (!rel) continue;
    assert(fs.existsSync(path.join(dist, rel)), 'sw.js precache entry missing from dist/: ' + c);
  }

  // Sitemap and robots do not expose drafts/ or health data.
  const sitemap = fs.readFileSync(path.join(dist, 'sitemap.xml'), 'utf8');
  assert(sitemap.startsWith('<?xml') && sitemap.includes('https://freeapis.test/p/partner-one.html'), 'sitemap built for SITE_URL');
  assert(!/(drafts|health|review1|index\.raw)/i.test(sitemap), 'sitemap exposes no private paths');
  assert(!/drafts|health\/|review1|index\.raw/i.test(fs.readFileSync(path.join(dist, 'robots.txt'), 'utf8')), 'robots.txt exposes no private paths');

  // Without SITE_URL: build-dist succeeds and dist/ has no sitemap.
  const dirNoSite = makeTmp('dist-nosite');
  writeBuildInputs(dirNoSite, ['plain-one']);
  const rn = runNode(dirNoSite, 'build-dist.js', { SITE_URL: '' });
  assert.strictEqual(rn.status, 0, 'build-dist without SITE_URL succeeds:\n' + output(rn));
  assert(!fs.existsSync(path.join(dirNoSite, 'dist', 'sitemap.xml')), 'no sitemap in dist/ when SITE_URL is not set');
  assert(!/^Sitemap:/mi.test(fs.readFileSync(path.join(dirNoSite, 'dist', 'robots.txt'), 'utf8')), 'robots.txt has no Sitemap line without SITE_URL');
}

/* ---------------- test 11: no horizontal overflow on all pages at 375 and 1366 ---------------- */
async function testAllPageWidths() {
  const browser = findBrowser();
  if (!browser) {
    console.log('  (browser width check skipped: Edge/Chrome not found)');
    return;
  }
  const baseDir = ROOT;
  const relPages = ['index.html', 'rating.html', 'recipes.html', 'changes.html', 'legal.html'];
  for (const d of ['p', 'm']) {
    const absDir = path.join(baseDir, d);
    assert(fs.existsSync(absDir), d + '/ directory exists for width test');
    for (const f of fs.readdirSync(absDir).sort()) if (f.endsWith('.html')) relPages.push(d + '/' + f);
  }
  assert(relPages.length > 250, 'width test covers all generated pages: ' + relPages.length);
  const net = require('net');
  const { spawn } = require('child_process');
  const port = await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const pp = s.address().port; s.close(() => resolve(pp)); });
  });
  const profile = makeTmp('cdp-width-profile');
  const child = spawn(browser, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-sync',
    '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });
  let ws = null;
  try {
    let ver = null;
    for (let i = 0; i < 80 && !ver; i++) {
      try { ver = await cdpGetJson('http://127.0.0.1:' + port + '/json/version'); } catch (e) { await sleepMs(150); }
    }
    if (!ver) throw new Error('DevTools endpoint did not start');
    const target = await cdpGetJson('http://127.0.0.1:' + port + '/json/new?about:blank', 'PUT');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let nextId = 1;
    const pending = new Map();
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = nextId++;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Page.enable');
    await send('Runtime.enable');
    const widths = [[375, 800, true], [1366, 900, false]];
    const failures = [];
    let checked = 0;
    for (const [w, h, mobile] of widths) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
      for (const rel of relPages) {
        await send('Page.navigate', { url: pathToFileURL(path.join(baseDir, rel)).href });
        for (let i = 0; i < 60; i++) {
          const rr = await send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true });
          if (rr.result && rr.result.value === 'complete') break;
          await sleepMs(60);
        }
        await sleepMs(40);
        const res = await send('Runtime.evaluate', {
          expression: '({ iw: window.innerWidth, sw: document.documentElement.scrollWidth, bw: document.body ? document.body.scrollWidth : 0 })',
          returnByValue: true,
        });
        const v = res.result.value;
        checked++;
        if (v.sw > v.iw + 1 || v.bw > v.iw + 1) failures.push(rel + ' @' + w + 'px: scrollWidth=' + v.sw + ' body=' + v.bw + ' innerWidth=' + v.iw);
      }
    }
    assert.strictEqual(failures.length, 0, 'no horizontal overflow on all pages at 375 and 1366: ' + failures.slice(0, 12).join('; '));
    assert(checked >= relPages.length * 2, 'all pages checked at both widths: ' + checked);
    console.log('  width check: ' + relPages.length + ' pages x 2 widths = ' + checked + ' checks OK');
  } finally {
    try { if (ws) ws.close(); } catch (e) {}
    try { child.kill(); } catch (e) {}
    await sleepMs(200);
  }
}

/* ---------------- runner ---------------- */
(async () => {
  const tests = [
    ['1. Untrusted registry: escaping, safe hrefs, no script execution', testUntrustedRegistry],
    ['2. Stale RU_FIX is not shown; fresh translation or English is used', testStaleRuFix],
    ['3. Translation failure does not cancel update and is retried on unchanged registry', testTranslationFailure],
    ['7. Local fonts only, no Google Fonts requests, service worker precache updated', testLocalFontsAndSw],
    ['8. Health checks: ok/429/401/500/timeout/latency, <24 data, 30-day pruning, no key leak, RU/EN block, rating unchanged', testHealthChecks],
    ['9. Digest: 7-day window, numeric direction with same unit, ambiguous fallback, empty window, drafts excluded', testDigest],
    ['10. dist/: only runtime site files; all internal links, CSS urls, manifest and SW precache resolve', testDist],
    ['11. No horizontal overflow on index, rating, recipes, changes, legal, all p/ and m/ at 375 and 1366', testAllPageWidths],
  ];
  let failed = 0;
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log('PASS  ' + name);
    } catch (e) {
      failed++;
      console.error('FAIL  ' + name + '\n' + (e && e.stack || e));
    }
  }
  for (const d of tmpDirs) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) {}
  }
  console.log(failed ? ('\n' + failed + ' test(s) failed') : '\nAll tests passed');
  process.exit(failed ? 1 : 0);
})();
