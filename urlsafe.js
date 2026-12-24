// Shared safety helpers for untrusted registry data.
// Loaded by index.html (<script src="urlsafe.js">) and required by build.js.
// Every dynamic href must go through safeHref()/isSafeHref(): only http(s) URLs and
// relative paths of this site are allowed (no javascript:, data:, vbscript:, mailto:,
// protocol-relative //host or backslashes).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FreeApisSafe = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  function isSafeHref(value) {
    if (typeof value !== 'string') return false;
    var s = value.trim();
    if (!s) return false;
    if (/[\u0000-\u001f\u007f]/.test(s)) return false;
    if (s.indexOf('\\') !== -1) return false;
    if (/^https?:\/\//i.test(s)) {
      try {
        var u = new URL(s);
        return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname;
      } catch (e) { return false; }
    }
    // Any other scheme (javascript:, data:, vbscript:, mailto:, blob:, file: ...) is rejected.
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return false;
    // Protocol-relative URLs point to another origin.
    if (s.slice(0, 2) === '//') return false;
    // Relative path / fragment / query on this site.
    return true;
  }

  function safeHref(value, fallback) {
    var s = typeof value === 'string' ? value.trim() : '';
    if (isSafeHref(s)) return s;
    return fallback === undefined ? '#' : fallback;
  }

  // JSON for embedding inside an inline <script> (JSON-LD or JS): escape "<" as \u003c
  // so registry data can never close the script tag or open a new one.
  function jsonForScript(value) {
    return JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  // "Get key" link for a catalog entry: key_url/url — but only if it is a safe href.
  // Never returns javascript: etc.
  function outUrl(e) {
    if (!e || typeof e !== 'object') return '#';
    if (isSafeHref(e.key_url)) return e.key_url.trim();
    if (isSafeHref(e.url)) return e.url.trim();
    return '#';
  }

  return { isSafeHref: isSafeHref, safeHref: safeHref, jsonForScript: jsonForScript, outUrl: outUrl };
});
