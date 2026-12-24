#!/usr/bin/env node
'use strict';
// digest.js — Russian Markdown draft from changes.json for the last 7 days.
//
// - Reads changes.json (FREEAPIS_CHANGES overrides the path for tests).
// - Writes only drafts/digest-YYYY-MM-DD.md (FREEAPIS_DRAFTS_DIR overrides drafts dir).
// - Never sends or publishes anything.
// - Limit direction ("урезали"/"подняли") is reported only when both old and new
//   limits start with a number and have the same trailing unit/period text
//   (e.g. "50 запросов в день" -> "100 запросов в день"). "3 000 000" is read as
//   one number. In every other case the direction is "изменился" with before/after.
// - FREEAPIS_NOW (ISO date) pins "today" for deterministic tests.
const fs = require('fs');
const path = require('path');

const CHANGES_PATH = process.env.FREEAPIS_CHANGES || path.join(__dirname, 'changes.json');
const DRAFTS_DIR = process.env.FREEAPIS_DRAFTS_DIR || path.join(__dirname, 'drafts');
const DAY_MS = 24 * 60 * 60 * 1000;

function nowDate() {
  const v = process.env.FREEAPIS_NOW;
  const d = v ? new Date(v) : new Date();
  return isNaN(d.getTime()) ? new Date() : d;
}

function dateKey(d) {
  return d.toISOString().slice(0, 10);
}

function parseDateKey(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  return m ? m[1] + '-' + m[2] + '-' + m[3] : '';
}

// Parse a leading number (spaces / NBSP / narrow NBSP as thousands separators)
// and the remaining unit/period text.
function parseLimit(text) {
  const s = String(text == null ? '' : text).replace(/\r/g, '').trim();
  const m = /^(\d[\d\s\u00a0\u202f]*)([\s\S]*)$/.exec(s);
  if (!m) return null;
  const digits = m[1].replace(/[\s\u00a0\u202f]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  const num = Number(digits);
  if (!isFinite(num)) return null;
  const unit = m[2].trim().toLowerCase().replace(/\s+/g, ' ');
  return { num, unit };
}

// Returns 'down' (урезали), 'up' (подняли) or 'changed' (изменился).
function limitDirection(oldText, newText) {
  const a = parseLimit(oldText);
  const b = parseLimit(newText);
  if (!a || !b) return 'changed';
  if (a.unit !== b.unit) return 'changed';
  if (a.num > b.num) return 'down';
  if (a.num < b.num) return 'up';
  return 'changed';
}

function oneLine(s, n) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, '') + '…';
}

function loadChanges() {
  try {
    const raw = fs.readFileSync(CHANGES_PATH, 'utf8').replace(/^\uFEFF/, '');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    console.error('[digest] cannot read changes.json:', e.message);
    return [];
  }
}

function inWindow(rec, fromKey, toKey) {
  const key = parseDateKey(rec && (rec.dateKey || rec.date));
  return !!key && key >= fromKey && key <= toKey;
}

function buildDigest(changes, todayKey) {
  const today = new Date(todayKey + 'T00:00:00Z');
  const fromKey = dateKey(new Date(today.getTime() - 6 * DAY_MS));
  const recent = changes
    .filter(r => r && typeof r === 'object' && inWindow(r, fromKey, todayKey))
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const limits = [];
  const added = [];
  const removed = [];
  const models = [];
  const seenAdded = new Set(), seenRemoved = new Set(), seenModels = new Set();

  for (const rec of recent) {
    for (const l of Array.isArray(rec.limits) ? rec.limits : []) {
      if (!l || typeof l !== 'object') continue;
      const oldText = String(l.old == null ? '' : l.old);
      const newText = String(l.new == null ? '' : l.new);
      if (!oldText && !newText) continue;
      limits.push({
        id: String(l.id || ''), name: String(l.name || l.id || ''),
        old: oneLine(oldText, 300), new: oneLine(newText, 300),
        direction: limitDirection(oldText, newText),
      });
    }
    for (const a of Array.isArray(rec.added) ? rec.added : []) {
      if (!a || typeof a !== 'object') continue;
      const id = String(a.id || '');
      if (seenAdded.has(id)) continue;
      seenAdded.add(id);
      added.push({ id, name: String(a.name || id) });
    }
    for (const r of Array.isArray(rec.removed) ? rec.removed : []) {
      if (!r || typeof r !== 'object') continue;
      const id = String(r.id || '');
      if (seenRemoved.has(id)) continue;
      seenRemoved.add(id);
      removed.push({ id, name: String(r.name || id) });
    }
    for (const m of Array.isArray(rec.models) ? rec.models : []) {
      if (!m || typeof m !== 'object') continue;
      const id = String(m.id || '');
      if (seenModels.has(id)) continue;
      seenModels.add(id);
      const parts = [];
      const list = (arr, label) => {
        const items = (Array.isArray(arr) ? arr : []).map(String).filter(Boolean);
        if (items.length) parts.push(label + ': ' + items.slice(0, 10).map(x => oneLine(x, 80)).join(', ') + (items.length > 10 ? ' …' : ''));
      };
      list(m.added, 'добавлены модели');
      list(m.removed, 'удалены модели');
      list(m.familiesAdded, 'добавлены семейства');
      list(m.familiesRemoved, 'удалены семейства');
      if (parts.length) models.push({ id, name: String(m.name || id), text: parts.join('; ') });
    }
  }

  if (!limits.length && !added.length && !removed.length && !models.length) {
    return { text: 'Изменений за 7 дней не было\n', empty: true, fromKey, todayKey };
  }

  const lines = [];
  lines.push('# Дайджест изменений FreeAPIs за 7 дней');
  lines.push('');
  lines.push('Период: ' + fromKey + ' — ' + todayKey + '. Источник: changes.json. Черновик, не опубликован.');
  lines.push('');

  if (limits.length) {
    lines.push('## Лимиты сервисов');
    lines.push('');
    for (const l of limits) {
      const label = l.direction === 'down' ? 'урезали' : l.direction === 'up' ? 'подняли' : 'изменился';
      lines.push('- **' + oneLine(l.name, 120) + '** (`' + l.id + '`): лимит ' + label);
      lines.push('  - было: ' + l.old);
      lines.push('  - стало: ' + l.new);
    }
    lines.push('');
  }
  if (added.length) {
    lines.push('## Новые сервисы');
    lines.push('');
    for (const a of added) lines.push('- ' + oneLine(a.name, 120) + ' (`' + a.id + '`)');
    lines.push('');
  }
  if (removed.length) {
    lines.push('## Пропавшие сервисы');
    lines.push('');
    for (const r of removed) lines.push('- ' + oneLine(r.name, 120) + ' (`' + r.id + '`)');
    lines.push('');
  }
  if (models.length) {
    lines.push('## Изменения моделей');
    lines.push('');
    for (const m of models) lines.push('- **' + oneLine(m.name, 120) + '** (`' + m.id + '`): ' + m.text);
    lines.push('');
  }
  return { text: lines.join('\n'), empty: false, fromKey, todayKey };
}

function main() {
  const now = nowDate();
  const todayKey = dateKey(now);
  const changes = loadChanges();
  const { text, empty, fromKey } = buildDigest(changes, todayKey);
  fs.mkdirSync(DRAFTS_DIR, { recursive: true });
  const outPath = path.join(DRAFTS_DIR, 'digest-' + todayKey + '.md');
  fs.writeFileSync(outPath, text, 'utf8');
  if (empty) console.log('[digest] no changes for ' + fromKey + '..' + todayKey + ', wrote ' + outPath);
  else console.log('[digest] wrote ' + outPath);
}

if (require.main === module) {
  main();
}

module.exports = { parseLimit, limitDirection, buildDigest };
