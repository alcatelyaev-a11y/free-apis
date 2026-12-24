// Minimal static server for the free-apis catalog: node serve.js
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname);
const port = Number(process.env.PORT || 8770);
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

function send(res, code, text) {
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

http.createServer((req, res) => {
  const rawUrl = (req.url || '/').split('?')[0].split('#')[0];
  let p;
  try {
    p = decodeURIComponent(rawUrl);
  } catch (err) {
    return send(res, 400, '400 Bad Request');
  }
  // Reject NUL bytes and backslashes (Windows path separators)
  if (p.indexOf('\0') !== -1 || p.indexOf('\\') !== -1) return send(res, 400, '400 Bad Request');
  if (p === '/') p = '/index.html';
  // Resolve relative to root and require the result to stay inside root (with separator boundary)
  const f = path.resolve(root, '.' + p);
  if (f !== root && !f.startsWith(root + path.sep)) return send(res, 403, '403 Forbidden');
  fs.stat(f, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, '404');
    const headers = {
      'Content-Type': mime[path.extname(f).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'X-Content-Type-Options': 'nosniff',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(f).on('error', () => { try { res.destroy(); } catch (e) {} }).pipe(res);
  });
}).listen(port, '127.0.0.1', () => {
  console.log('Открой: http://127.0.0.1:' + port);
});
