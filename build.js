// Generates data.js for the free-apis catalog from index.raw.json
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isSafeHref, safeHref, jsonForScript } = require('./urlsafe.js');

const raw = fs.readFileSync(path.join(__dirname, 'index.raw.json'), 'utf8').replace(/^\uFEFF/, '');
const d = JSON.parse(raw);
const TRANS_PATH = path.join(__dirname, 'translations.json');
const rawTrans = fs.existsSync(TRANS_PATH) ? JSON.parse(fs.readFileSync(TRANS_PATH, 'utf8')) : {};
// translations.json values are { h: "<sha1 of English source>", t: "<translation>" }.
// A cached translation is used only if its source hash still matches the current
// English text; otherwise it is stale and ignored (English is shown until retranslated).
function trText(id, field, sourceText) {
  const v = rawTrans[id + '.' + field];
  if (!v || typeof v !== 'object') return '';
  if (typeof v.h !== 'string' || typeof v.t !== 'string' || !v.t) return '';
  const src = String(sourceText == null ? '' : sourceText).trim();
  if (!src || v.h !== sha1(src)) return '';
  return v.t;
}
const sha1 = s => crypto.createHash('sha1').update(String(s), 'utf8').digest('hex');
const GLOSSARY = [
  ['Уровень бесплатного пользования', 'Бесплатный тариф'], ['уровень бесплатного пользования', 'бесплатный тариф'],
  ['Допуск на использование', 'Лимиты'], ['допуск на использование', 'лимиты'],
  ['панели мониторинга', 'дашборде'], ['панель мониторинга', 'дашборд'], ['Панели мониторинга', 'Дашборд'],
  ['учетной записи', 'аккаунта'], ['учетная запись', 'аккаунт'], ['Учетные записи', 'Аккаунты'], ['учетные записи', 'аккаунты'],
  ['учетных записей', 'аккаунтов'], ['учетную запись', 'аккаунт'], ['учетной записью', 'аккаунтом'],
  ['Неоплачиваемые службы', 'Бесплатные сервисы'], ['неоплачиваемые службы', 'бесплатные сервисы'],
  ['Агент кодирования', 'Агент для кодинга'], ['агент кодирования', 'агент для кодинга'],
  ['настольных компьютеров', 'десктопа'], ['настольном компьютере', 'десктопе'],
  ['Интернета', 'веба'], ['Интернет', 'веб'],
  ['скидка на прейскурантную цену', 'лимит по прайсовой стоимости'],
  ['ежедневной оплатой часов', 'дневным лимитом в часах'], ['дневной оплатой часов', 'дневным лимитом в часах'],
];
function polishRu(s) {
  if (!s) return s;
  let out = String(s);
  for (const [a, b] of GLOSSARY) out = out.split(a).join(b);
  return out;
}

const SAFE_ID = /^[a-z0-9][a-z0-9_-]*$/;

const catMap = {
  'api-free-tier': 'api',
  'aggregator': 'aggregator',
  'agent-cli': 'agent',
  'trial': 'trial',
};

// Conditions attached to daily quota rows in the registry (English -> Russian)
const QUOTA_CONDITION_RU = {
  'with at least 9 credits purchased all-time': 'при покупке не менее 9 кредитов за всё время',
  'separate from API-key token grants': 'отдельно от пакетов токенов по API-ключу',
  'After a $1 deposit': 'после депозита $1',
  'First 5 days only': 'только первые 5 дней',
  'before the first completed top-up': 'до первого пополнения',
  'before any top-up': 'до любого пополнения',
  '$20 lifetime spend': 'после $20 расходов за всё время',
  'After a single settled top-up above CNY 100': 'после одного пополнения на сумму свыше 100 юаней',
};
// Extract daily quotas for one unit ('requests' or 'tokens') without unit/period conversion.
// Rows with a different period or unit (per minute, per month, credits, USD…) are ignored.
function dayQuotas(x, unit) {
  const rows = (Array.isArray(x.quotas) ? x.quotas : []).filter(q =>
    q && q.unit === unit && q.period === 'day' && typeof q.amount === 'number' && isFinite(q.amount));
  if (!rows.length) return null;
  const max = Math.max.apply(null, rows.map(q => q.amount));
  return {
    max,
    rows: rows.map(q => ({
      amount: q.amount,
      scope: q.scope || 'unspecified',
      condition: q.condition || '',
      condition_ru: q.condition ? (QUOTA_CONDITION_RU[q.condition] || q.condition) : '',
    })),
  };
}

function short(s, n) {
  if (!s) return '';
  s = String(s).replace(/\r/g, '').trim();
  if (s.length <= n) return s;
  return s.slice(0, n).replace(/\s+\S*$/, '') + '…';
}

// Registry data is untrusted: coerce every field to the expected type (strings /
// arrays of strings) and skip entries with an invalid id, so ids cannot escape p/<id>.html.
const entries = d.entries.filter(x => x && typeof x === 'object' && !x.archived && SAFE_ID.test(String(x.id == null ? '' : x.id))).map(x => {
  const api = x.api && typeof x.api === 'object' ? x.api : {};
  const limitsShort = short(x.limits || '', 700);
  const tr = (field, source) => trText(x.id, field, source);
  return {
    id: String(x.id),
    name: String(x.name == null ? '' : x.name),
    cat: catMap[x.category] || String(x.category == null ? '' : x.category),
    url: safeHref(x.url, ''),
    page: safeHref(x.page, ''),
    offering: String(x.offering == null ? '' : x.offering),
    offering_ru: polishRu(tr('offering', x.offering || '')),
    limits: limitsShort,
    limits_ru: polishRu(tr('limits', x.limits || '')),
    base: String(api.base_url == null ? '' : api.base_url),
    key_url: safeHref(api.key_url, ''),
    auth: String(api.auth == null ? '' : api.auth),
    anthro: String(api.anthropic_base_url == null ? '' : api.anthropic_base_url),
    oai: !!api.openai_compatible,
    note: api.note ? short(String(api.note), 500) : '',
    note_ru: polishRu(tr('note', api.note || '')),
    card: !!x.card_required,
    noacct: !!x.no_account,
    trains: (x.data_use && x.data_use.trains) || '',
    trains_quote: (x.data_use && x.data_use.quote) ? short(String(x.data_use.quote), 300) : '',
    trains_quote_ru: polishRu(tr('trains_quote', (x.data_use && x.data_use.quote) || '')),
    trains_url: safeHref((x.data_use && x.data_use.url) || '', ''),
    model_ids: (Array.isArray(api.model_ids) ? api.model_ids : []).slice(0, 16).map(String),
    model_more: Math.max(0, (Array.isArray(api.model_ids) ? api.model_ids.length : 0) - 16),
    models: (Array.isArray(x.models) ? x.models : []).map(m => m && m.family).filter(Boolean).slice(0, 10).map(String),
    check: String(x.last_verified || ''),
    prov: !!x.provisional,
    rank: typeof x.rank === 'number' ? x.rank : null,
    source: 'awesome-free-ai-coding',
    q_req: dayQuotas(x, 'requests'),
    q_tok: dayQuotas(x, 'tokens'),
  };
});

// -- Health check integration --
// health.summary.json is produced by check.js from a 30-day raw history stored outside
// the main branch (see .github/workflows/health.yml). Only aggregate, key-free metrics
// are copied into data.js. Health data never affects the score or sort order.
function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}
const HEALTH_RESULTS = ['ok', 'rate_limited', 'auth_error', 'request_error', 'server_error', 'timeout'];
function cleanResultCounts(rc) {
  const out = {};
  for (const t of HEALTH_RESULTS) {
    const n = rc && typeof rc === 'object' ? Number(rc[t]) : 0;
    out[t] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  return out;
}
function cleanInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}
function cleanHealthEntry(p) {
  return {
    skipped: !!p.skipped,
    totalChecks: cleanInt(p.totalChecks),
    measurementCount: cleanInt(p.measurementCount),
    uptimePercent: numOrNull(p.uptimePercent),
    firstTrySuccessPercent: numOrNull(p.firstTrySuccessPercent),
    medianLatencyMs: numOrNull(p.medianLatencyMs),
    resultCounts: cleanResultCounts(p.resultCounts),
    lastResult: HEALTH_RESULTS.includes(p.lastResult) ? p.lastResult : '',
    lastCheck: typeof p.lastCheck === 'string' ? p.lastCheck.slice(0, 10) : '',
    note: typeof p.note === 'string' ? p.note.slice(0, 120) : '',
  };
}
function cleanHealthSummary(h) {
  if (!h || typeof h !== 'object') return null;
  const providers = {};
  if (h.providers && typeof h.providers === 'object') {
    for (const id of Object.keys(h.providers)) {
      if (!SAFE_ID.test(id)) continue;
      const p = h.providers[id];
      if (!p || typeof p !== 'object') continue;
      providers[id] = cleanHealthEntry(p);
    }
  }
  return {
    totalChecks: cleanInt(h.totalChecks),
    measurementCount: cleanInt(h.measurementCount),
    uptimePercent: numOrNull(h.uptimePercent),
    firstTrySuccessPercent: numOrNull(h.firstTrySuccessPercent),
    medianLatencyMs: numOrNull(h.medianLatencyMs),
    resultCounts: cleanResultCounts(h.resultCounts),
    lastResult: HEALTH_RESULTS.includes(h.lastResult) ? h.lastResult : '',
    lastCheck: typeof h.lastCheck === 'string' ? h.lastCheck.slice(0, 10) : '',
    note: typeof h.note === 'string' ? h.note.slice(0, 120) : '',
    sourceNote: typeof h.sourceNote === 'string' && h.sourceNote ? h.sourceNote.slice(0, 120) : 'замер из одной точки',
    providers,
  };
}
let healthSummary = null;
const HEALTH_CANDIDATES = [process.env.HEALTH_SUMMARY, path.join(__dirname, 'health.summary.json'), path.join(__dirname, 'health', 'summary.json')].filter(Boolean);
const HEALTH_PATH = HEALTH_CANDIDATES.find(p => fs.existsSync(p)) || '';
try {
  if (HEALTH_PATH) {
    healthSummary = cleanHealthSummary(JSON.parse(fs.readFileSync(HEALTH_PATH, 'utf8').replace(/^\uFEFF/, '')));
  }
} catch (e) {
  console.warn('build.js: cannot read health.summary.json, skipping health data:', e.message);
  healthSummary = null;
}
function attachHealth(list) {
  if (!healthSummary) return;
  for (const e of list) {
    const p = healthSummary.providers[e.id];
    // No measurements yet -> no availability block at all.
    if (!p || p.skipped || p.totalChecks === 0) continue;
    e.health = {
      totalChecks: p.totalChecks,
      lastCheck: p.lastCheck || healthSummary.lastCheck || '',
      measurementCount: p.measurementCount,
      uptimePercent: p.uptimePercent,
      firstTrySuccessPercent: p.firstTrySuccessPercent,
      medianLatencyMs: p.medianLatencyMs,
      resultCounts: p.resultCounts,
      lastResult: p.lastResult,
      note: p.note || '',
      sourceNote: healthSummary.sourceNote,
    };
  }
}

// Russian-relevant routers from Habr review (27.11.2026) and their docs (checked 23.12.2026)
const ruExtras = [
  {
    id: 'teamorouter',
    name: 'TeamoRouter',
    cat: 'aggregator',
    url: 'https://teamorouter.com/',
    page: 'https://habr.com/ru/articles/1113654/',
    offering: 'Акционные модели с окончанием -free в ID — по 0,1% от базового прайса (DeepSeek, Gemini 4 Hydrogen, GLM 5.3 Flash). Баланс в долларах; пополнить счёт можно рублями по СБП.',
    offering_en: 'Promo -free models at 0.1% of base price (DeepSeek, Gemini 4 Hydrogen, GLM 5.3 Flash). USD balance, top-up in RUB via SBP.',
    limits: 'На одну модель — от 100 до 200 запросов в сутки (зависит от аккаунта и модели). Токены платные, но по цене 0,1% от прайса: 4 тестовых вызова стоили $0,00000043.',
    limits_en: '100–200 requests/day per model (depends on account and model). Tokens are billed at 0.1% of list price: 4 test calls cost $0.00000043.',
    note_en: '-free suffix in model ID. RUB top-up (SBP), Russian UI, no VPN from Russia.',
    base: 'https://api.teamorouter.com/v1',
    key_url: 'https://teamorouter.com/',
    auth: 'api-key', anthro: '', oai: true, note: 'ID модели оканчивается на -free. Рубли принимают через СБП, интерфейс русский, VPN из РФ не нужен.',
    card: false, noacct: false, trains: '', trains_quote: '', trains_url: '',
    model_ids: ['deepseek-flash-free', 'deepseek-v4-flash-free', 'gemini-4-hydrogen-free', 'glm-5.3-flash-free'],
    model_more: 0, models: ['deepseek-v4.1-flash', 'deepseek-v4-flash', 'gemini-4-hydrogen', 'glm-5.3-flash'],
    check: '2026-11-27', prov: false, rank: null, source: 'habr',
    ru_no_vpn: true, ru_ui: true, rub: true,
  },
  {
    id: 'nararouter',
    name: 'NaraRouter',
    cat: 'aggregator',
    url: 'https://router.bynara.id/',
    page: 'https://router.bynara.id/docs',
    offering: 'OpenAI-совместимый шлюз с тарифом Free: ежедневная квота токенов на базовые модели (Agnes 2.5 Flash и др.), без пополнения.',
    offering_en: 'OpenAI-compatible gateway with a Free tier: daily token quota for base models (Agnes 2.5 Flash etc.), no top-up needed.',
    limits: 'Free: 3 млн токенов/день (Tier 0, без пополнений), 30 запросов/мин, 2 одновременных запроса. Суточный лимит сбрасывается в полночь по UTC. После пополнения — до 7–20 млн токенов/день.',
    limits_en: 'Free: 3M tokens/day (Tier 0, no top-ups), 30 req/min, 2 concurrent requests. Quota resets at 00:00 UTC. After top-up — up to 7–20M tokens/day.',
    note_en: 'VPN required from Russia per Habr review; English/Indonesian UI, payments in IDR.',
    base: 'https://router.bynara.id/v1',
    key_url: 'https://router.bynara.id/keys',
    auth: 'api-key', anthro: '', oai: true, note: 'Из РФ по обзору Хабра требуется VPN, интерфейс английский/индонезийский, оплата в рупиях (IDR).',
    card: false, noacct: false, trains: '', trains_quote: '', trains_url: '',
    model_ids: ['agnes-2.5-flash'], model_more: 0, models: ['agnes-2.5-flash'],
    check: '2026-12-23', prov: false, rank: null, source: 'habr',
    ru_no_vpn: false, ru_ui: false, rub: false,
  },
  {
    id: 'gen202',
    name: 'GEN202',
    cat: 'trial',
    url: 'https://gen202.com/',
    page: 'https://gen202.com/docs/',
    offering: 'Шлюз к GPT, Claude, Gemini, DeepSeek, Grok, Kimi и медиамоделям. Новым пользователям при первом входе дают 50 кредитов.',
    offering_en: 'Gateway to GPT, Claude, Gemini, DeepSeek, Grok, Kimi and media models. New users get 50 credits on first sign-in.',
    limits: '50 кредитов начисляют однократно; пробный вызов GPT Luna списал 0,02 кредита. 60 запросов/мин на ключ, при балансе ≤ 50 кредитов одновременно проходит только один текстовый запрос (второй параллельный получит 429).',
    limits_en: '50 credits one-time; a test GPT Luna call cost 0.02 credits. 60 req/min per key; with balance ≤ 50 credits only one text request runs at a time (a second parallel one gets 429).',
    note_en: 'Russian UI, RUB payment with RU cards, no VPN. Has MCP. Text models: "gpt/6-luna" etc.',
    base: 'https://api.gen202.com/v1',
    key_url: 'https://gen202.com/dashboard/keys/',
    auth: 'api-key', anthro: '', oai: true, note: 'Интерфейс на русском, пополнение рублями с карты банка РФ, VPN не нужен. Есть MCP. Текст: model "gpt/6-luna" и др.',
    card: false, noacct: false, trains: '', trains_quote: '', trains_url: '',
    model_ids: ['gpt/6-luna'], model_more: 0, models: ['gpt-6-luna', 'claude-5.6', 'deepseek-v4.1-flash'],
    check: '2026-12-23', prov: false, rank: null, source: 'habr',
    ru_no_vpn: true, ru_ui: true, rub: true,
  },
  {
    id: 'srazu',
    name: 'Srazu (пробные запросы)',
    cat: 'trial',
    url: 'https://srazu.tech/',
    page: 'https://habr.com/ru/articles/1113654/',
    offering: 'Российский сервис с Playground и API: ежедневно до 5 тестовых вызовов для ограниченного набора моделей (Nemotron, GLM 5.2, MiniMax M3/M2.7).',
    offering_en: 'Russian service with Playground and API: up to 5 daily trial calls for a limited model set (Nemotron, GLM 5.2, MiniMax M3/M2.7).',
    limits: 'Не более 5 тестовых вызовов в сутки — и в Playground, и через API. Платные обращения расходуют рублёвый баланс.',
    limits_en: 'Up to 5 trial calls per day (Playground and API). Paid requests use the RUB balance.',
    note_en: 'As of 23.12.2026 srazu.tech returns 404 — the service may have moved or shut down.',
    base: '', key_url: 'https://srazu.tech/', auth: 'api-key', anthro: '', oai: true,
    note: 'На 23.12.2026 сайт srazu.tech отдаёт 404 — сервис мог переехать или закрыться, проверяйте актуальность.',
    card: false, noacct: false, trains: '', trains_quote: '', trains_url: '',
    model_ids: ['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'z-ai/glm-5.2', 'minimax/minimax-m3', 'minimax/minimax-m2.7', 'nvidia/nemotron-3-super-120b-a12b'],
    model_more: 0, models: ['nemotron-3-nano-omni', 'glm-5.2', 'minimax-m3', 'minimax-m2.7'],
    check: '2026-11-27', prov: false, rank: null, source: 'habr',
    ru_no_vpn: true, ru_ui: true, rub: true,
  },
  {
    id: 'rockapi',
    name: 'RockAPI (бонус 10 ₽)',
    cat: 'trial',
    url: 'https://www.rockapi.ru/',
    page: 'https://www.rockapi.ru/docs/',
    offering: 'Российский агрегатор (OpenAI, Claude и др.): новым пользователям начисляют 10 ₽, банковская карта не нужна; бонус тратится по тарифам моделей.',
    offering_en: 'Russian aggregator (OpenAI, Claude, etc.) with a 10 RUB signup bonus, no card required; bonus is spent at model rates.',
    limits: '10 ₽ стартового бонуса один раз. 100 запросов/мин на аккаунт. Срок действия остатка не ограничен. Базовый URL — в документации.',
    limits_en: '10 RUB one-time signup bonus. 100 requests/min per account. Balance does not expire. Base URL — see docs.',
    note_en: 'RUB payments, Russian UI. The bonus is small — enough for trial calls (GPT-4o-mini etc.).',
    base: '', key_url: 'https://console.rockapi.ru/panel', auth: 'api-key', anthro: '', oai: true,
    note: 'Русскоязычный интерфейс, пополнение в рублях. Бонус небольшой — хватит на пробные вызовы (GPT-4o-mini и т.п.).',
    card: false, noacct: false, trains: '', trains_quote: '', trains_url: '',
    model_ids: ['gpt-4o-mini'], model_more: 0, models: ['gpt-4o-mini'],
    check: '2026-11-27', prov: false, rank: null, source: 'habr',
    ru_no_vpn: true, ru_ui: true, rub: true,
  },
];

// RU accessibility notes for providers covered by the Habr review
const ruKnown = {
  'openrouter-free': { ru_no_vpn: false, ru_ui: false, rub: false },
  'token-harbor': { ru_no_vpn: true, ru_ui: false, rub: false },
  'orcarouter': { ru_no_vpn: false, ru_ui: true, rub: false },
};
for (const e of entries) {
  if (ruKnown[e.id]) Object.assign(e, ruKnown[e.id]);
}

// RU extras were authored in Russian: mirror them into *_ru and keep *_en for the English mode
for (const e of ruExtras) {
  e.offering_ru = e.offering; e.limits_ru = e.limits; e.note_ru = e.note || '';
  e.offering_en = e.offering_en || e.offering; e.limits_en = e.limits_en || e.limits; e.note_en = e.note_en || e.note || '';
}
// Hand-polished Russian for bonus cards, key services and the top-20 by score.
// Numbers, limits and model IDs are kept identical to the English originals.
const RU_FIX = {
  'openrouter-free': {
    offering_ru: 'Один API-ключ для меняющегося набора бесплатных вариантов моделей с суффиксом :free — среди них есть модели с открытыми весами и закрытые превью.',
    limits_ru: '50 запросов в день; 20 запросов в минуту на аккаунт.\n\n1000 запросов в день на аккаунт — при покупке от 9 кредитов за всё время.\n\nВ FAQ OpenRouter сказано, что у бесплатных моделей «низкие лимиты» и они «обычно не подходят для продакшена». Страница лимитов предупреждает: отрицательный баланс кредитов может приводить к ошибкам «в том числе на бесплатных моделях», а ошибка 429 может прийти от провайдера модели, а не от платформы (прочитано 27.09.2026). В документации дневной счётчик определён как «запросы к бесплатным моделям, зафиксированные за текущие сутки по UTC».',
    note_ru: 'Используйте ID с суффиксом :free — цена входа и выхода у них нулевая. Маршрут openrouter/free сам выбирает бесплатную модель. LiquidAI не рекомендует использовать перечисленные модели LFM для агентного кодинга. Для Claude Code оставьте ANTHROPIC_API_KEY пустым и укажите :free-ID в ANTHROPIC_MODEL.',
    trains_quote_ru: 'Где возможно, OpenRouter договаривается с провайдерами, чтобы запросы не использовались для обучения, но исключения есть. Если вы отключите обучение в настройках аккаунта, OpenRouter не будет маршрутизировать запросы к провайдерам, которые обучаются на данных.',
  },
  'groq-free': {
    offering_ru: 'Быстрый инференс по бесплатному тарифу Groq с опубликованной таблицей лимитов по каждой модели.',
    limits_ru: 'Модели для кодинга: 10 запросов в минуту; 100 запросов в день; 8000 токенов в минуту; 200 000 токенов в день на организацию на модель — для `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`.\n\nЭто лимиты бесплатного тарифа (Free Plan) для моделей кодинга; они общие для всех ключей одной организации. У классификаторов, guardrails, речевых и голосовых моделей лимиты отдельные; примеры из их API не подтверждают бесплатный доступ к моделям кодинга. Groq называет таблицу «обзорной, и в ней могут быть исключения»; точные значения — на странице лимитов аккаунта.',
    note_ru: 'Это чат-модели, перечисленные в таблице Free Plan Limits самой Groq; классификаторы safeguard и prompt-guard, compound-системы и строки whisper и orpheus не включены.',
    trains_quote_ru: 'Уточним: Groq не вправе использовать ваши входные и выходные данные для обучения или дообучения каких-либо AI-сервисов или других моделей, если только клиент явно не дал разрешение или указание.',
  },
  'google-ai-studio': {
    offering_ru: 'Бесплатный тариф Gemini API: лимиты задаются отдельно для каждой модели, а не общей квотой на аккаунт.',
    limits_ru: 'Лимиты: смотрите в своём аккаунте (период не публикуется) — отдельно для каждого проекта и каждой модели.\n\nПраво на бесплатный доступ определяется по каждой модели. У текущих Flash, Flash-Lite и Gemma есть бесплатная колонка входа/выхода; у Gemini 3.1 Pro Preview и Omni Flash её нет. Для Gemini 2.5 Flash-Lite Google «ограничивает доступ к моделям 2.5 пользователями, которые активно использовали их раньше». Реальные лимиты скорости видны после входа в AI Studio. Неоплачиваемое использование может улучшать продукты Google. В ЕЭЗ, Швейцарии и Великобритании условия использования данных платных сервисов исключают обучение и «применяются ко всем сервисам, включая Google AI Studio и бесплатную квоту Gemini API». Для этих регионов Google разрешает «только платные сервисы в случае…» (цитата в источнике неполная). Кэширование контекста бесплатно для моделей Flash и недоступно для Flash-Lite.',
    note_ru: 'Передавайте ключ как Bearer. Используйте актуальные ID моделей. Запросы к устаревшим ID могут быть перенаправлены на заменяющую модель и оплачены по её тарифам. Hydrogen поддерживает неявное кэширование; явное кэширование недоступно.',
    trains_quote_ru: 'Когда вы пользуетесь бесплатными сервисами — например, Google AI Studio и бесплатной квотой Gemini API, — Google использует отправленный вами контент и любые сгенерированные ответы для предоставления, улучшения и разработки продуктов и услуг Google, а также технологий машинного обучения.',
  },
  'alibaba-model-studio': {
    offering_ru: 'Бесплатные пакеты токенов для отдельных моделей в Сингапуре через OpenAI-совместимый API. Для некоторых моделей доступны только ранее выданные пакеты.',
    limits_ru: 'Типичный пакет токенов: 1 000 000 токенов один раз на аккаунт на модель (если пакет предоставлен; действует 90 дней с момента активации, релиза модели или одобрения — что наступит позже).\n\nОтменённые акции по моделям: лимиты смотрите в своём аккаунте (период не публикуется) — отдельно для каждого аккаунта и модели (только ранее выданные квоты, до истечения или исчерпания); для `deepseek-v4-pro`, `qwen3.7-flash`, `qwen3.7-max`.\n\nОтдельный лимит OAuth: 2000 запросов в день; охват не публикуется (независимо от пакетов токенов по API-ключу).\n\nБесплатные токены действуют в Сингапуре (международный регион), отдельно для каждой модели и датированного снапшота. Право на новый пакет определяют текущие таблицы цен. Датированный снапшот может потерять право на пакет, даже если недатированная модель его сохраняет. Проверьте в консоли остаток квоты по каждой модели. У Kimi и glm-5.2-fast-preview пакета по API-ключу нет. Перед активацией нужно заполнить информацию об аккаунте. После выдачи использование автоматически тарифицируется по факту, если только для модели отдельно не включён переключатель «Только бесплатная квота» (по умолчанию он выключен). У OAuth отдельный лимит; подходящие модели и время сброса здесь не указаны.',
    note_ru: 'Международный эндпоинт (Сингапур): используйте региональный универсальный ключ с оплатой по факту (pay-as-you-go), а не ключ Token Plan или Coding Plan. Вызывайте точные ID из этого списка. Включите «Только бесплатная квота» для каждой модели и дождитесь применения настройки перед вызовом. Перед использованием проверяйте остаток бесплатных токенов по каждому ID; отменённые пакеты сохраняются только у прежних получателей. Эти профили API-ключей не используют отдельный лимит OAuth.',
    trains_quote_ru: 'Alibaba Cloud строго защищает конфиденциальность ваших данных и никогда не использует их для обучения моделей.',
  },
  'nvidia-nim': {
    offering_ru: 'Бесплатные эндпоинты моделей с пометкой «Free Endpoint» на build.nvidia.com — среди них open-weight модели разных лабораторий. Доступ по бесплатному ключу NVIDIA Developer Program на integrate.api.nvidia.com/v1 (OpenAI-совместимый API).',
    limits_ru: 'Опубликованный потолок: 40 запросов в минуту; 10 000 запросов в день на аккаунт.\n\nКарта не нужна, но для API-ключа требуется аккаунт NVIDIA Developer Program и подтверждение телефона в поддерживаемой стране. Потолки могут зависеть от модели, а при высокой нагрузке возможен троттлинг. На форуме вендора описывают новые персональные ключи, которые видят список моделей, но получают 404 на запросах к чату: сам по себе выданный ключ ещё не гарантирует рабочий инференс. NVIDIA помечает Inkling 2 Mini и Small как бесплатные, но в её каталоге они также отмечены как недоступные. Проверяйте доступ, прежде чем на них полагаться.',
    note_ru: 'Используйте чат-эндпоинты с пометкой «Free Endpoint». /v1/models показывает и старые ID без пометки о бесплатности, поэтому наличие в каталоге само по себе не гарантирует бесплатный доступ.',
    trains_quote_ru: 'Ваши входные и выходные данные будут записываться, чтобы предоставить вам этот пробный опыт и улучшить продукты и услуги NVIDIA, включая AI-модели.',
  },
  'cloudflare-workers-ai': {
    offering_ru: 'Бессерверный инференс моделей на Cloudflare: OpenAI-совместимый API и ежедневный бесплатный лимит.',
    limits_ru: '10 000 нейронов в день на аккаунт. Все лимиты сбрасываются ежедневно в 00:00 UTC.\n\nБесплатная генерация текста: 300 запросов в минуту на аккаунт.\n\nПосле исчерпания бесплатного лимита «дальнейшие операции завершатся ошибкой». Для части моделей нужен платный способ оплаты (план Workers Paid или предоплаченные кредиты AI Gateway), даже если нейроны ещё остались — такие модели указаны на странице цен. Бесплатная ставка для генерации текста не действует на модели, требующие платного доступа.',
    note_ru: 'Замените {account_id} на ID своего аккаунта Cloudflare.',
    trains_quote_ru: 'Cloudflare не использует контент клиентов, обрабатываемый Workers AI, для обучения AI-моделей.',
  },
  'vercel-ai-gateway': {
    offering_ru: 'OpenAI-совместимый шлюз к моделям: ежемесячный бесплатный кредит после привязки способа оплаты плюс отдельные маршруты моделей по нулевой цене.',
    limits_ru: 'Кредит шлюза: $5 в месяц на команду.\n\nЛимиты бесплатного кредита: объём и период не публикуются; лимиты применяются к каждой модели.\n\nЧтобы использовать бесплатный кредит, команда должна добавить действующий способ оплаты; иначе запросы возвращают `403 customer_verification_required`. Кредит расходуется по прайсовым ставкам провайдеров и не покрывает BYOK. Покупка кредита отменяет ежемесячный бесплатный кредит. Маршруты моделей по нулевой цене этот баланс не тратят. В FAQ сказано, что положительный баланс нужен «для каждого запроса, включая запросы BYOK». Запускное предложение Beam завершилось. Vercel отдельно указывает бесплатный маршрут Beam Contributor с условиями, где сказано: «Reflection может использовать ваши промпты и выходные данные для улучшения своих моделей».',
    note_ru: 'Используйте перечисленные здесь ID. Цена в каталоге может зависеть от провайдера и меняться после окончания акции. Для Claude Code оставьте ANTHROPIC_API_KEY пустым, если используете Anthropic-совместимый base URL выше.',
    trains_quote_ru: 'По умолчанию AI Gateway не маршрутизирует запросы по политике обучения данных провайдеров. … Если позиция провайдера по обучению нам неизвестна или соглашение с ним ещё не заключено, мы исходим из того, что он обучается на ваших данных.',
  },
  'fireworks-ai': {
    offering_ru: 'Бессерверный инференс open-weight моделей: пробный кредит $1 упомянут в FAQ по биллингу, но в актуальном прайсе стартовый бонус не заявлен.',
    limits_ru: 'Задокументированный кредит; право на получение при регистрации не подтверждено: $1 (период не публикуется; источники расходятся) на аккаунт.\n\n10 запросов в минуту на аккаунт.\n\nВ FAQ по биллингу описан кредит и приостановка аккаунта после его исчерпания, если способ оплаты не привязан. Актуальные цены, напротив, делают упор на предоплаченный кредит и не обещают бонус за регистрацию; право новых аккаунтов на него не подтверждено. Срок действия и повторное начисление не указаны. Кредит расходуется по прайсовым ценам токенов. Низкий лимит на аккаунт действует, когда нет способа оплаты или кредита.',
    trains_quote_ru: 'Никакого обучения ИИ на ваших данных: мы не используем ваши промпты, обучающие данные или входные данные API для обучения или улучшения наших AI-моделей без вашего явного согласия.',
  },
  'tencent-tokenhub': {
    offering_ru: 'Модельная платформа Tencent Cloud: единоразово по 1 млн токенов на каждую языковую модель, действуют год, карта не нужна — для аккаунта, прошедшего проверку личности Tencent Cloud.',
    limits_ru: 'Заявленный промопакет: 1 000 000 токенов один раз на аккаунт на модель (действует 1 год).\n\nАкция действует по 31 декабря 2026 года. Пакеты выбираются по модели или начисляются при первом вызове; в одном из примечаний сказано, что модели делят квоту аккаунта, поэтому уточните охват в консоли. При исчерпании использование останавливается, если не включена постоплата. Проверка личности принимает резидентов материкового Китая, Гонконга, Макао и Тайваня; остальные документы направляют в международный сервис.',
    note_ru: 'Используйте ID из столбца «调用参数» на странице моделей; для /v1/models нужен ключ. Для Claude Code задайте ANTHROPIC_BASE_URL=https://tokenhub.tencentmaas.com и ANTHROPIC_MODEL=hy3.',
    trains_quote_ru: '«Нет: мы очень серьёзно относимся к защите вашей конфиденциальности, не используем ваши данные вне оказания услуг и тем более не используем их для обучения».',
  },
  'siliconflow-cn': {
    offering_ru: 'Небольшие чат-модели по нулевой цене на SiliconFlow China — после проверки личности по документам материкового Китая, Гонконга, Макао или Тайваня.',
    limits_ru: 'Проверенные бесплатные модели: лимиты смотрите в своём аккаунте (период не публикуется) — отдельно для каждого аккаунта и модели (фиксированные лимиты, если для модели не включено динамическое ограничение скорости).\n\nБесплатные модели стоят ноль, но требуют проверки личности. Онлайн-проверка — сканирование лица через Alipay и один из документов: материкового Китая, Гонконга, Макао, Тайваня или ПМЖ в Китае; остальным заявителям нужно связаться с поддержкой. Вход по SMS или email. В каталоге моделей показаны их текущие лимиты. У моделей с динамическим ограничением скорости лимит зависит от нагрузки и заменяет уровни L0–L5; остальные бесплатные модели сохраняют фиксированные лимиты.',
    note_ru: 'ID взяты из самого прайс-листа; Hunyuan-MT-7B — другая чат-строка за ¥0 — на самом деле модель перевода. Для /v1/models нужен ключ, а маршрут Messages, указанный в справочнике API: https://api.siliconflow.cn/v1/messages.',
    trains_quote_ru: '«Независимо от того, включена ли расширенная диагностика, мы не используем ваши рабочие данные для предобучения, дообучения или иного обучения больших моделей».',
  },
  'zai-glm': {
    offering_ru: 'Бесплатные текстовые и vision-модели GLM Flash на OpenAI-совместимом API Z.ai (Zhipu).',
    limits_ru: 'Бесплатные Flash-модели: объём лимита не публикуется (период не публикуется) на аккаунт.\n\nВход и выход для перечисленных моделей бесплатны. Бесплатное кэшированное хранилище само по себе не покрывает инференс флагманских моделей. Численные нормы использования не публикуются. Условия API разрешают обучение для безопасности, предотвращения злоупотреблений, обратной связи и устранения неполадок.',
    note_ru: 'Для перечисленных Flash-моделей используйте общий API-ключ. Ключи Coding Plan работают с отдельным эндпоинтом. Гайд для Claude Code описывает модели Coding Plan и не подтверждает бесплатный доступ к Flash через Messages API.',
    trains_quote_ru: 'Мы не будем обучать модели на таком Пользовательском контенте, кроме случаев, необходимых для предотвращения злоупотреблений, поддержания безопасности Сервисов, улучшения наших механизмов безопасности и обработки ваших отзывов и запросов в поддержку.',
  },
  'cohere': {
    offering_ru: 'Модели Cohere Command по бесплатным пробным API-ключам без срока действия, плюс открытая (Apache-2.0) модель для кодинга 30B/3B, которую Cohere оценивает в ноль для ключей любого типа.',
    limits_ru: 'Пробные ключи: 1000 запросов в месяц на ключ.\n\nЧат-модели на пробных ключах: 20 запросов в минуту на ключ на модель.\n\nNorth Mini Code на production- и evaluation-ключах: 500 запросов в минуту на ключ на модель.\n\nПробные ключи предназначены для тестирования, а не для продакшена или коммерческого использования; новые аккаунты начинают с пробных ключей. Лимиты чата отличаются от лимитов реранжирования, эмбеддингов, токенизации и аудио. North Mini Code бесплатна на пробных и production-ключах, пока не достигнут соответствующий лимит. Месячный лимит запросов пробного тарифа действует вместе с ограничениями по каждой модели.',
    note_ru: 'Используйте OpenAI-совместимый эндпоинт; нативный API — https://api.cohere.com/v2. Точные ID смотрите на страницах моделей вендора. north-mini-code-1-0 бесплатна и на пробных, и на production-ключах; остальные перечисленные модели расходуют пробный лимит.',
    trains_quote_ru: 'Мы анализируем паттерны использования и используем входные и выходные данные пробных и исследовательских аккаунтов для повышения производительности и безопасности наших AI-моделей.',
  },
  'modelscope': {
    offering_ru: 'Сообщество моделей Alibaba: бесплатный ежедневный лимит на инференс через API в кредитах — после проверки личности в Alibaba Cloud.',
    limits_ru: 'Ежедневный вход в Magicube: 200 кредитов в день на аккаунт (действуют в течение дня).\n\nЕжедневный бонус за привязку аккаунта: 50 кредитов в день на аккаунт (привязанный аккаунт Alibaba Cloud; действуют в течение дня).\n\nДополнительные награды сообщества: размер кредитов меняется (период не публикуется) для каждого аккаунта.\n\nДля инференса через API нужен привязанный аккаунт Alibaba Cloud с проверкой личности; для траты кредитов Magicube также нужен подтверждённый личный email. Вызовы стоят 0,5, 1 или 2 кредита в зависимости от класса модели, поэтому кредиты не соответствуют фиксированному числу запросов. Награды сообщества отдельные и переменные. Параллелизм зависит от нагрузки платформы. Это некоммерческий сервис, не подходящий для продакшена с высокой нагрузкой или SLA; старые модели могут заменяться.',
    note_ru: 'Ключ — это access token ModelScope; он работает только после привязки аккаунта к прошедшему проверку личности аккаунту Alibaba Cloud. ID взяты из строк каталога без ключа, доступных для кодинга; маршрут в формате Anthropic находится в бете.',
  },
  'ollama-cloud': {
    offering_ru: 'Облачные модели с оплатой за токены. Бесплатный ежемесячный лимит не подтверждён.',
    limits_ru: 'Ежемесячный лимит кредитов: источники расходятся, значение не публикуется, на аккаунт.\n\nВ анонсе запуска упоминалось ежемесячное использование отдельных моделей. В текущих ценах сказано: «Аккаунты с оплатой по факту платят за каждый запрос кредитами использования». Ежемесячные кредиты перечислены для Pro, Max и Team. Локальный запуск моделей бесплатен.',
    note_ru: 'Используйте свой API-ключ с GET /api/balance на ollama.com. Смотрите включённые кредиты отдельно от купленных. Перед запросом убедитесь, что модель покрывается тарифом.',
    trains_quote_ru: 'Данные промптов и ответов никогда не журналируются и не используются для обучения. … Когда Ollama работает с провайдерами-партнёрами, мы требуем отсутствия логирования, обучения и хранения данных (zero data retention).',
  },
  'together-ai': {
    offering_ru: 'Бессерверный чат по нулевой цене после активации.',
    limits_ru: 'Together документирует предоплату для активации новых организаций и приостанавливает доступ к API при нулевом балансе. Пополнить можно картой или банковским счётом США. Остальные бессерверные модели в каталоге тарифицируются отдельно.',
    note_ru: 'Используйте ID бессерверной модели в точности как написано. Указанный вариант основан на Qwen3.6 27B и, по каталогу, поддерживает вызов функций.',
  },
  'ibm-watsonx-ai': {
    offering_ru: 'IBM watsonx.ai Runtime на плане Lite: 300 000 токенов в месяц на инференс фундаментальных моделей (Granite, Llama, Mistral и другие размещённые модели) в IBM Cloud. В документации IBM этот план назван бесплатным, счета за него не выставляются.',
    limits_ru: 'Lite: 300 000 токенов в месяц; 2 запроса в секунду на план обслуживания.\n\nВычисления Lite: 20 CUH в месяц на план обслуживания.\n\nУ плана Lite ограниченная ёмкость и нет опубликованного срока действия. Для регистрации в IBM Cloud нужны личные данные и данные карты для подтверждения личности; планы Lite не тарифицируются. Покрытые фундаментальные модели перечислены отдельно. Лимит вычислений и бюджет токенов измеряют разные виды использования.',
    note_ru: 'API не OpenAI-совместимый: ключ меняется на IAM bearer-токен, чат — это POST /ml/v1/text/chat с project_id в теле и датой версии в query, а хост зависит от региона (us-south.ml.cloud.ibm.com — Даллас). Его оборачивают провайдер watsonx в LiteLLM и SDK ibm-watsonx-ai; обычный OpenAI-клиент не подойдёт.',
    trains_quote_ru: 'IBM не использует вашу работу для улучшения моделей IBM. … Фундаментальные модели размещены в IBM Cloud или AWS; ваши промпты не отправляются на сторонние платформы.',
  },
  'github-copilot-free': {
    offering_ru: 'Бесплатный план Copilot для индивидуальных разработчиков в VS Code, JetBrains, Visual Studio и CLI: автодополнение, ограниченный чат и использование агента.',
    limits_ru: '2000 автодополнений в месяц на аккаунт.\n\nЧат и агент: ежемесячный лимит кредитов — сумма не публикуется на аккаунт.\n\nЧат и агент расходуют GitHub AI Credits, бесплатный объём которых не опубликован. Выбор модели в Copilot Free и Student автоматический. Free доступен только индивидуальным разработчикам, которые не получают Copilot через организацию или enterprise.',
    trains_quote_ru: 'Вы можете отказаться от использования ваших данных для обучения в личных настройках GitHub Copilot.',
  },
  'google-jules': {
    offering_ru: 'Бесплатный тариф асинхронного облачного агента Google для кодинга на моделях Gemini: подключается к репозиториям GitHub и работает автономно.',
    limits_ru: '15 задач в скользящие сутки; 3 задачи одновременно на аккаунт.\n\nВ таблице лимитов для Free всё ещё указана Gemini 2.5 Pro, хотя в журнале изменений от 30.01.2026 сказано, что Gemini 3 Flash стала базовой моделью для всех тарифов. Для апгрейда Google AI нужен личный аккаунт @gmail.com; лимиты задач семейного плана не суммируются. Google может менять лимиты и функции.',
    trains_quote_ru: 'Разрешите Google использовать ваши будущие диалоги и код в Jules, который Jules получает из публичных репозиториев, для обучения генеративных AI-моделей. Отказ не распространяется на отзывы, которые вы решите отправить.',
  },
  'upstage': {
    offering_ru: 'Школы, университеты, университетские клиники и некоммерческие организации могут подать заявку на бесплатный доступ к API Solar.',
    limits_ru: 'Одобренный институциональный доступ: объём и период не публикуются; охват не указан (до одного года с момента одобрения, в пределах срока программы).\n\nПодайте заявку на странице программы. Upstage рассматривает заявки и присылает одобренным организациям инструкции по email. У браузерных проб и обработки документов отдельные условия.',
    trains_quote_ru: 'Компания не использует входные и выходные данные участников для улучшения сервиса или обучения моделей искусственного интеллекта.',
  },
  'antigravity': {
    offering_ru: 'Приложение, IDE и CLI Google, ориентированные на агентов, с бесплатным индивидуальным планом ($0).',
    limits_ru: 'Лимит агента: недельная квота использования — сумма не публикуется на аккаунт.\n\nTab: безлимитные автодополнения на аккаунт.\n\nОриентируйтесь на колонку «Free» и «Google AI Plus» в таблице моделей. Сторонние модели для агентов требуют подходящего платного плана. Базовое потребление зависит от ёмкости и сложности задачи.',
    trains_quote_ru: 'Мы используем Interactions для оценки, разработки и улучшения исследований, продуктов, услуг и технологий машинного обучения Google и Alphabet. … Если вы не хотите, чтобы ваши Interactions так использовались, откройте настройки и измените предпочтение.',
  },
  'dl-new': {
    offering_ru: 'API DeepSeek для кодинга с общей недельной квотой: до ~10 млн токенов в неделю на аккаунт (с учётом кэширования).',
  },
  'token-harbor': {
    offering_ru: 'OpenAI- и Anthropic-совместимый шлюз с бесплатным тарифом: ротируемый набор моделей с суффиксом :free, лимит считается по прайсовой стоимости за скользящие 7 дней, без карты.',
  },
  'novita': {
    offering_ru: 'OpenAI-совместимый API инференса с приветственным ваучером для новых пользователей.',
  },
  'regolo': {
    offering_ru: 'Европейский (Италия) провайдер с нулевым хранением данных: месяц бесплатного доступа к модели с ежедневными токенами, без карты.',
  },
  'routerplex': {
    offering_ru: 'Единоразовый бонус $1 для реселлеров с предоплатой, которые выставляют счета за использование API.',
  },
  'abliteration-ai': {
    offering_ru: 'OpenAI- и Anthropic-совместимый API для моделей рассуждений без цензуры; возможен пробный кредит для новых пользователей.',
  },
};
// ---------- RU_FIX freshness lock ----------
// rufix.lock.json stores the sha1 of the English source each manual RU_FIX field was
// written against. When the source changes, the manual fix is stale and is NOT applied:
// the fresh translation (hash-checked in translations.json) is used, or the English text
// if no fresh translation exists. The lock is created on first build and is only updated
// manually after a human re-reviews the fix.
const LOCK_PATH = path.join(__dirname, 'rufix.lock.json');
const RAW_BY_ID = Object.fromEntries(d.entries.map(e => [e.id, e]));
function sourceField(rawEntry, field) {
  if (!rawEntry) return '';
  if (field === 'offering') return (rawEntry.offering || '').trim();
  if (field === 'limits') return (rawEntry.limits || '').trim();
  if (field === 'note') return ((rawEntry.api && rawEntry.api.note) || '').trim();
  if (field === 'trains_quote') return ((rawEntry.data_use && rawEntry.data_use.quote) || '').trim();
  return '';
}
let rufixLock = null;
if (fs.existsSync(LOCK_PATH)) {
  try { rufixLock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')); } catch (e) { rufixLock = null; }
}
if (!rufixLock) {
  rufixLock = {};
  for (const id of Object.keys(RU_FIX)) {
    const re = RAW_BY_ID[id];
    if (!re) continue;
    rufixLock[id] = {};
    for (const k of Object.keys(RU_FIX[id])) {
      if (!k.endsWith('_ru')) continue;
      const field = k.slice(0, -3);
      const src = sourceField(re, field);
      if (src) rufixLock[id][field] = sha1(src);
    }
  }
  fs.writeFileSync(LOCK_PATH, JSON.stringify(rufixLock, null, 1), 'utf8');
  console.log('rufix.lock.json seeded:', Object.keys(rufixLock).length, 'services');
}
const staleFixMap = {};
for (const id of Object.keys(rufixLock)) {
  const re = RAW_BY_ID[id];
  for (const field of Object.keys(rufixLock[id])) {
    const src = sourceField(re, field);
    if (!src || sha1(src) !== rufixLock[id][field]) (staleFixMap[id] = staleFixMap[id] || []).push(field);
  }
}
if (Object.keys(staleFixMap).length) {
  console.log('stale RU_FIX entries:', Object.keys(staleFixMap).map(id => id + ' [' + staleFixMap[id].join(',') + ']').join(' | '));
}
// Apply manual RU fixes only while their English source is unchanged. Stale fixes are
// never shown: keep the fresh translation (if present) or fall back to English.
for (const e of entries) {
  const fx = RU_FIX[e.id];
  if (!fx) continue;
  const staleFields = staleFixMap[e.id] || [];
  for (const k of Object.keys(fx)) {
    if (!k.endsWith('_ru')) continue;
    const field = k.slice(0, -3);
    if (staleFields.includes(field)) {
      if (!e[k]) e[k] = e[field] || '';
    } else {
      e[k] = fx[k];
    }
  }
}
for (const e of entries) {
  if (staleFixMap[e.id]) e.stale_fixes = staleFixMap[e.id];
}

const all = [...entries, ...ruExtras.map(e => ({
  ...e,
  url: safeHref(e.url, ''), page: safeHref(e.page, ''), key_url: safeHref(e.key_url, ''), trains_url: safeHref(e.trains_url, ''),
  q_req: null, q_tok: null,
}))];
attachHealth(all);

// ---------- Reliability score ----------
// Transparent formula: brand reputation + verification freshness + connection completeness
// + data-policy transparency + registry source. Range 3.0 .. 10.0.
const BRAND = {
  // Big, established vendors
  'google-ai-studio': 3.2, 'google-jules': 3.0, 'antigravity': 3.0, 'openai-codex-cli': 3.0,
  'github-copilot-free': 3.0, 'groq-free': 3.0, 'nvidia-nim': 3.0, 'openrouter-free': 3.0,
  'cloudflare-workers-ai': 2.8, 'vercel-ai-gateway': 2.8, 'cursor-hobby': 2.8, 'alibaba-model-studio': 2.8,
  'zai-glm': 2.6, 'mistral-free': 2.6, 'cohere': 2.6, 'ollama-cloud': 2.6, 'modelscope': 2.6,
  'ibm-watsonx-ai': 2.6, 'together-ai': 2.6, 'jetbrains-ai': 2.6, 'upstage': 2.0, 'kiro': 2.2,
  // Mid-size gateways and tools
  'fireworks-ai': 2.4, 'novita': 2.2, 'siliconflow-cn': 2.4, 'tencent-tokenhub': 2.4, 'aihubmix': 2.0,
  'requesty': 2.0, 'kilo-code': 2.0, 'opencode': 2.2, 'cline': 2.0, 'freebuff': 1.8,
  'token-harbor': 1.6, 'orcarouter': 1.4, 'routeway': 1.4, 'bazaarlink': 1.2, 'tokenrouter': 1.2,
  'llmtr': 1.2, 'dl-new': 1.4, 'nous-portal': 1.4, 'moark': 1.4, 'meganova': 1.0,
  'windsurf': 2.6, 'codegpt': 1.2, 'qoder': 1.6, 'trae': 1.6, 'baidu-comate': 1.8, 'qoder-cn': 1.6,
  'minimax-code': 1.6, 'autohand-code': 0.9, 'ccode': 0.8, 'codebuddy': 1.6,
  // Habr extras
  'teamorouter': 1.2, 'nararouter': 1.2, 'gen202': 1.4, 'srazu': 1.0, 'rockapi': 1.0,
};
const TODAY = new Date().toISOString().slice(0, 10); // build date
function daysBetween(a, b) {
  const d1 = new Date(a + 'T00:00:00Z'), d2 = new Date(b + 'T00:00:00Z');
  return Math.round((d2 - d1) / 86400000);
}
for (const e of all) {
  const brand = BRAND[e.id] != null ? BRAND[e.id] : 0.6;
  const age = e.check ? daysBetween(e.check, TODAY) : 999;
  const fresh = age <= 7 ? 1.0 : age <= 14 ? 0.7 : age <= 45 ? 0.3 : 0.1;
  let comp = 0;
  if (e.base) comp += 0.5;
  if (e.key_url) comp += 0.3;
  const nModels = (e.model_ids || []).length + (e.model_more || 0);
  comp += nModels >= 3 ? 0.4 : nModels >= 1 ? 0.2 : 0;
  if (e.offering && e.offering.length > 20) comp += 0.2;
  // Transparency bonus only for "no training" and "opt-out"; "yes" gets no bonus.
  const trans = (e.trains === 'no' || e.trains === 'opt-out') ? 0.5 : 0.15;
  const src = e.source === 'awesome-free-ai-coding' ? 0.5 : 0.2;
  const pen = (e.prov ? -0.4 : 0) + (e.card ? -0.2 : 0);
  const s = 3.0 + brand + fresh + comp + trans + src + pen;
  e.score = Math.round(Math.max(3, Math.min(10, s)) * 10) / 10;
  e.parts = { brand, fresh, comp, trans, src, pen };
}
const checkDates = all.map(e => e.check).filter(Boolean).sort();

const out = {
  generated: d.generated || '',
  generatedAt: new Date().toISOString(),
  builtAt: TODAY,
  checkedRange: { min: checkDates[0] || '', max: checkDates[checkDates.length - 1] || '' },
  source: 'https://mvalentsev.github.io/awesome-free-ai-coding/ + habr.com/ru/articles/1113654/',
  // Health availability data — generated by check.js, keys come from env only
  health: healthSummary
    ? {
        totalChecks: healthSummary.totalChecks,
        measurementCount: healthSummary.measurementCount,
        uptimePercent: healthSummary.uptimePercent,
        firstTrySuccessPercent: healthSummary.firstTrySuccessPercent,
        medianLatencyMs: healthSummary.medianLatencyMs,
        resultCounts: healthSummary.resultCounts,
        lastResult: healthSummary.lastResult,
        lastCheck: healthSummary.lastCheck,
        note: healthSummary.note,
        sourceNote: healthSummary.sourceNote,
      }
    : {},
  entries: all,
};

const dataJson = JSON.stringify(out, null, 1).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
fs.writeFileSync(path.join(__dirname, 'data.js'), 'window.FREE_APIS = ' + dataJson + ';\n', 'utf8');
console.log('entries:', all.length, '| with base url:', all.filter(e => e.base).length);

/* ======================================================================
   Static site generation: provider pages, recipes, rating methodology, PWA
   ====================================================================== */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Registry URLs are untrusted: every href is passed through safeHref (http(s) or a
// relative path of this site; anything else becomes "" and the link is not rendered).
const extLink = (url, innerHtml, cls) => {
  const href = safeHref(url, '');
  if (!href) return innerHtml;
  return '<a' + (cls ? ' class="' + esc(cls) + '"' : '') + ' href="' + esc(href) + '" target="_blank" rel="noopener">' + innerHtml + '</a>';
};
const CAT_RU = { api: 'API с бесплатным тарифом', aggregator: 'Шлюз / агрегатор', agent: 'Агент / CLI', trial: 'Триал / бонус' };
const CAT_ICON = { api: '⚡', aggregator: '🔀', agent: '🤖', trial: '🎁' };
const envName = e => 'FREEAPI_' + e.id.toUpperCase().replace(/[^A-Z0-9]/g, '_');
const hostOf = u => { try { const p = new URL(String(u)); return (p.hostname || String(u || '')).replace(/^www\./, ''); } catch (err) { return String(u || ''); } };
const trimSlash = u => String(u || '').replace(/\/+$/, '');
const scColor = sc => sc >= 8.5 ? '#34d399' : sc >= 7.2 ? '#6ea8fe' : sc >= 6 ? '#fbbf24' : '#f87171';
const scGradeRu = sc => sc >= 9 ? 'Отличная репутация и полнота' : sc >= 8 ? 'Высокая репутация и полнота' : sc >= 7 ? 'Хорошая репутация и полнота' : sc >= 6 ? 'Средняя репутация и полнота' : 'Осторожно: мало данных';
const hasPlaceholder = e => /\{[a-z0-9_]+\}/i.test(e.base || '');
const placeholderWarnRu = e => {
  const tokens = (e.base || '').match(/\{[a-z0-9_]+\}/ig) || [];
  if (!tokens.length) return '';
  return '<div class="pg-warn">⚠️ В base URL есть плейсхолдер <code>' + esc(tokens.join('</code>, <code>')) + '</code> — замените его на ID своего аккаунта Cloudflare, иначе запросы не будут работать.</div>';
};
function reasonsRu(e) {
  const out = [];
  if (e.source === 'awesome-free-ai-coding') out.push('проверен живым запросом в реестре');
  const age = e.check ? daysBetween(e.check, TODAY) : null;
  if (age != null) out.push(age <= 0 ? 'проверка сегодня' : 'проверка ' + age + ' дн. назад');
  if (e.base) out.push('указан base URL');
  if (e.key_url) out.push('прямая ссылка на ключ');
  if (e.trains === 'no') out.push('не обучается на данных');
  if (e.card) out.push('нужна карта');
  if (e.prov) out.push('новый, ещё не подтверждён');
  return out;
}
function providerObj(e) {
  const models = (e.model_ids || []).slice(0, 8);
  const prov = { npm: '@ai-sdk/openai-compatible', name: e.name, options: { baseURL: e.base }, models: {} };
  if (!(e.auth === 'none' || e.noacct)) prov.options.apiKey = '{env:' + envName(e) + '}';
  if (models.length) models.forEach(m => { prov.models[m] = { name: m }; });
  else prov.models['<model-id>'] = { name: '<model-id>' };
  return prov;
}
function opencodeConfig(e) { return JSON.stringify({ provider: { [e.id]: providerObj(e) } }, null, 2); }
function curlRu(e) {
  const m = (e.model_ids && e.model_ids[0]) || '<model-id>';
  const auth = (e.auth === 'none' || e.noacct) ? '' : '\n  -H "Authorization: Bearer $KEY" \\';
  return 'curl ' + trimSlash(e.base) + '/chat/completions \\' + auth + '\n  -H "Content-Type: application/json" \\\n  -d \'{"model":"' + m + '","messages":[{"role":"user","content":"Привет"}]}\'';
}
function stepsRuHtml(e) {
  const s = [];
  if (e.noacct || e.auth === 'none') {
    s.push('Ключ не нужен: это анонимный маршрут, запросы можно отправлять сразу на <code>' + esc(e.base || 'base URL') + '</code>.');
  } else {
    s.push('Открой ' + extLink(e.url, esc(hostOf(e.url))) + ' и зарегистрируйся' + (e.card ? ' (понадобится карта).' : ' — карта не нужна.'));
    if (e.key_url && isSafeHref(e.key_url)) s.push('Создай API-ключ: ' + extLink(e.key_url, esc(hostOf(e.key_url)) + ' → раздел ключей') + '. Скопируй ключ (обычно показывается один раз).');
    else s.push('Найди в личном кабинете раздел API / ключи и создай ключ.');
    s.push('Сохрани ключ в переменную окружения:<span class="pg-kvline pg-kv">setx ' + esc(envName(e)) + ' "твой_ключ"\n# Linux/macOS:\n# export ' + esc(envName(e)) + '="твой_ключ"</span>');
  }
  if (e.base) {
    if (hasPlaceholder(e)) {
      const tokens = (e.base.match(/\{[a-z0-9_]+\}/ig) || []).join(', ');
      s.push('⚠️ В base URL есть плейсхолдер <code>' + esc(tokens) + '</code> — замени его на ID своего аккаунта Cloudflare (он виден в адресе панели Cloudflare и в разделе Workers &amp; Pages). Без замены запросы работать не будут.');
    }
    s.push('Добавь провайдера в <code>opencode.json</code> (блок справа, кнопка «Скопировать конфиг»), перезапусти OpenCode и выбери модель в <code>/models</code>.');
    s.push('Проверь работу (вместо <code>$KEY</code> подставь ключ):<pre class="pg-kv">' + esc(curlRu(e)) + '</pre>');
    if (e.anthro) s.push('Для Claude Code: задай <code>ANTHROPIC_BASE_URL=' + esc(e.anthro) + '</code> и <code>ANTHROPIC_AUTH_TOKEN=&lt;ключ&gt;</code> — и запускай <code>claude</code>.');
    s.push('Готово. Следи за остатком лимита в кабинете провайдера — у бесплатных тарифов квоты небольшие.');
  } else if (e.cat === 'agent') {
    s.push('Это готовый агент/приложение, а не отдельный API: установи его по инструкции на ' + extLink(e.url, esc(hostOf(e.url))) + ', войди в аккаунт и выбери бесплатную модель прямо в приложении.');
  } else {
    s.push('Base URL в реестре не указан — открой ' + extLink(e.url, esc(hostOf(e.url))) + ' и возьми endpoint и ключ в документации провайдера.');
  }
  return '<ol class="pg-steps">' + s.map(x => '<li>' + x + '</li>').join('') + '</ol>';
}
function badgesRu(e) {
  const b = [];
  if (e.trains === 'no') b.push('<span class="pg-badge good">не обучается на данных</span>');
  if (e.trains === 'opt-out') b.push('<span class="pg-badge warn">учится на данных (opt-out)</span>');
  if (e.trains === 'yes') b.push('<span class="pg-badge bad">учится на данных</span>');
  if (e.trains === 'unknown') b.push('<span class="pg-badge">политика данных не указана</span>');
  if (e.ru_no_vpn) b.push('<span class="pg-badge acc">без VPN из РФ</span>');
  if (e.ru_ui) b.push('<span class="pg-badge acc">русский интерфейс</span>');
  if (e.rub) b.push('<span class="pg-badge acc">оплата в рублях</span>');
  if (e.noacct) b.push('<span class="pg-badge good">без аккаунта</span>');
  if (!e.card) b.push('<span class="pg-badge">без карты</span>');
  if (e.anthro) b.push('<span class="pg-badge">Anthropic-совместимый (Claude Code)</span>');
  if (hasPlaceholder(e)) b.push('<span class="pg-badge warn">⚠️ замените {account_id} в base URL</span>');
  if (e.stale_fixes && e.stale_fixes.length) b.push('<span class="pg-badge warn">⚠️ ручная RU-правка устарела</span>');
  return b.join('');
}

function healthBlockHtml(e) {
  const h = e.health;
  if (!h || !(Number(h.totalChecks) > 0)) return '';
  const count = Number(h.totalChecks) || 0;
  const uptime = h.uptimePercent === null || h.uptimePercent === undefined ? null : Number(h.uptimePercent);
  const firstTry = h.firstTrySuccessPercent === null || h.firstTrySuccessPercent === undefined ? null : Number(h.firstTrySuccessPercent);
  const latency = h.medianLatencyMs === null || h.medianLatencyMs === undefined ? null : Number(h.medianLatencyMs);
  const rc = h.resultCounts || {};
  const requestErrors = Number(rc.request_error) || 0;
  const authErrors = Number(rc.auth_error) || 0;
  const rateLimited = Number(rc.rate_limited) || 0;
  const date = h.lastCheck || '—';
  const row = (label, value) => '<div class="pg-hrow"><span class="pg-label">' + esc(label) + '</span> <b>' + esc(String(value)) + '</b></div>';
  const ru = [
    '<div class="pg-hrow"><span class="pg-label">Последняя проверка</span> <code>' + esc(date) + '</code></div>',
    row('Замеров за 30 дней', count),
    uptime === null
      ? '<div class="pg-hrow"><span class="pg-label">Аптайм</span> <b>мало данных</b> <span class="pg-muted">(меньше 24 замеров — процент не показываем)</span></div>'
      : row('Аптайм', uptime + '%'),
    firstTry !== null ? row('Успех с первой попытки', firstTry + '%') : '',
    latency !== null ? row('Медианная задержка', latency + ' мс') : '',
    requestErrors > 0 ? '<div class="pg-hrow"><span class="pg-label">Ошибки запроса (4xx, кроме 429)</span> <b class="pg-bad-text">' + requestErrors + '</b> <span class="pg-muted">например, 404 по модели — проверьте настройки проверки</span></div>' : '',
    authErrors > 0 ? row('Ошибки ключа (401/403)', authErrors) : '',
    rateLimited > 0 ? row('Ограничение скорости (429)', rateLimited) : '',
    '<p class="pg-muted">Замер идёт из одной точки: минимальный запрос к chat/completions с нашего ключа. Ошибки ключа, ошибки запроса (4xx, кроме 429) и 429 не считаются недоступностью провайдера. Это не гарантия доступности из вашей сети и не влияет на рейтинг.</p>',
  ].filter(Boolean).join('');
  const en = [
    '<div class="pg-hrow"><span class="pg-label">Last check</span> <code>' + esc(date) + '</code></div>',
    row('Measurements (30 days)', count),
    uptime === null
      ? '<div class="pg-hrow"><span class="pg-label">Uptime</span> <b>not enough data</b> <span class="pg-muted">(fewer than 24 measurements — no percentage)</span></div>'
      : row('Uptime', uptime + '%'),
    firstTry !== null ? row('First-try success', firstTry + '%') : '',
    latency !== null ? row('Median latency', latency + ' ms') : '',
    requestErrors > 0 ? '<div class="pg-hrow"><span class="pg-label">Request errors (4xx except 429)</span> <b class="pg-bad-text">' + requestErrors + '</b> <span class="pg-muted">e.g. 404 for the model — check the check settings</span></div>' : '',
    authErrors > 0 ? row('Key errors (401/403)', authErrors) : '',
    rateLimited > 0 ? row('Rate limited (429)', rateLimited) : '',
    '<p class="pg-muted">Measured from a single point: a minimal chat/completions request sent with our key. Key errors, request errors (4xx except 429) and 429 are not counted as provider downtime. This is not a guarantee of availability from your network and does not affect the rating.</p>',
  ].filter(Boolean).join('');
  return `<section class="pg-card pg-health" id="health">
    <div class="pg-hhead"><h2>Доступность · Availability</h2><div class="pg-hlang"><button type="button" class="pg-hbtn on" data-hlang="ru">RU</button><button type="button" class="pg-hbtn" data-hlang="en">EN</button></div></div>
    <div class="pg-hblock" data-hlang="ru">${ru}</div>
    <div class="pg-hblock" data-hlang="en" style="display:none">${en}</div>
  </section>`;
}

function providerPage(e) {
  const offer = e.offering_ru || e.offering || '';
  const limits = e.limits_ru || e.limits || '';
  const note = e.note_ru || e.note || '';
  const quote = e.trains_quote_ru || e.trains_quote || '';
  const models = (e.model_ids || []);
  const related = all.filter(x => x.cat === e.cat && x.id !== e.id).sort((a, b) => b.score - a.score).slice(0, 4);
  const title = e.name + ' — бесплатный API, лимиты и инструкция | FreeAPIs';
  const desc = (offer || limits || e.name).slice(0, 160).replace(/\s+/g, ' ').trim();
  const dataText = e.trains === 'no' ? '✅ Провайдер заявляет, что не обучает модели на ваших данных.' : e.trains === 'opt-out' ? '⚠️ Может обучаться на данных, пока вы не отключите это в настройках.' : e.trains === 'yes' ? '⛔ Ваши запросы могут использоваться для обучения моделей.' : 'ℹ️ Политика по данным не указана в реестре.';
  const keyHref = safeHref(e.key_url || e.url, '#');
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'WebApplication', name: e.name, description: desc,
    applicationCategory: 'DeveloperApplication', operatingSystem: 'Web',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    aggregateRating: { '@type': 'AggregateRating', ratingValue: e.score, bestRating: 10, worstRating: 3, ratingCount: 1 },
  };
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(e.name)} — бесплатный API">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta name="theme-color" content="#07090f">
<link rel="icon" href="../icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../fonts.css">
<link rel="stylesheet" href="../page.css">
<script type="application/ld+json">${jsonForScript(jsonLd)}</script>
</head>
<body>
<div class="liquids" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
<header class="pg-top">
  <a class="pg-logo" href="../index.html"><span class="pg-logo-mark">F</span>Free<em>APIs</em></a>
  <nav class="pg-nav">
    <a href="../index.html">Каталог</a>
    <a href="../recipes.html">Рецепты</a>
    <a href="../rating.html">Методика рейтинга</a>
    <a href="../changes.html">Изменения</a>
  </nav>
  <a class="pg-btn primary" href="${esc(keyHref)}" target="_blank" rel="noopener">Получить ключ ↗</a>
</header>
<main class="pg-wrap">
  <nav class="pg-crumbs"><a href="../index.html">Каталог</a> <span>/</span> <a href="../index.html#f/cat=${esc(encodeURIComponent(String(e.cat || '')))}">${esc(CAT_RU[e.cat] || e.cat)}</a> <span>/</span> <b>${esc(e.name)}</b></nav>
  <section class="pg-hero pg-card">
    <div class="pg-hero-left">
      <div class="pg-head">
        <div class="pg-avatar">${esc(e.name.trim().charAt(0).toUpperCase())}</div>
        <div>
          <h1>${esc(e.name)}</h1>
          <div class="pg-sub">${esc(CAT_ICON[e.cat] || '')} ${esc(CAT_RU[e.cat] || e.cat)} · проверено ${esc(e.check || '—')}${e.prov ? ' · новый' : ''}</div>
        </div>
      </div>
      <div class="pg-badges">${badgesRu(e)}</div>
      ${(e.stale_fixes && e.stale_fixes.length) ? `<div class="pg-warn">⚠️ Ручная правка русского текста (${esc(e.stale_fixes.join(', '))}) устарела: английский оригинал изменился после её написания, поэтому она не используется — показан свежий перевод или английский текст. Сверьтесь с <a href="${esc(safeHref(e.page || e.url, '#'))}" target="_blank" rel="noopener">оригиналом</a>.</div>` : ''}
      <p class="pg-offer">${esc(offer)}</p>
      <div class="pg-actions">
        <a class="pg-btn primary" href="${esc(keyHref)}" target="_blank" rel="noopener">Получить ключ ↗</a>
        ${isSafeHref(e.url) ? `<a class="pg-btn" href="${esc(safeHref(e.url))}" target="_blank" rel="noopener">Сайт провайдера ↗</a>` : ''}
        <a class="pg-btn" href="../index.html#p/${esc(encodeURIComponent(String(e.id)))}">Открыть в каталоге</a>
      </div>
    </div>
    <div class="pg-score-box">
      <div class="pg-ring" style="background:conic-gradient(${scColor(e.score)} ${e.score * 10}%, rgba(255,255,255,.1) 0)"><b>${e.score.toFixed(1)}</b></div>
      <div>
        <div class="pg-score-title">${esc(scGradeRu(e.score))}</div>
        <div class="pg-score-sub">${esc(reasonsRu(e).join(' · '))}</div>
        <a class="pg-link" href="../rating.html">Как считается рейтинг →</a>
      </div>
    </div>
  </section>
  <div class="pg-grid">
    <div class="pg-main">
      <section class="pg-card">
        <h2>Что дают бесплатно</h2>
        <p>${esc(offer)}</p>
        ${note ? `<p class="pg-muted">💡 ${esc(note)}</p>` : ''}
      </section>
      ${models.length ? `<section class="pg-card"><h2>Бесплатные модели (ID для запроса)</h2><div class="pg-models">${models.map(m => `<code class="pg-mchip">${esc(m)}</code>`).join('')}${e.model_more ? `<span class="pg-mchip">+${e.model_more}</span>` : ''}</div>${(e.models || []).length ? `<p class="pg-muted" style="margin-top:10px">Семейства: ${e.models.map(f => familySlugMap.has(f) ? `<a href="../m/${esc(familySlugMap.get(f))}.html">${esc(f)}</a>` : esc(f)).join(', ')}</p>` : ''}</section>` : ''}
      ${limits ? `<section class="pg-card"><h2>Лимиты и условия</h2><p class="pg-pre">${esc(limits)}</p></section>` : ''}
      ${(quote || e.trains) ? `<section class="pg-card"><h2>Что происходит с вашими данными</h2><p>${dataText}</p>${quote ? `<blockquote class="pg-quote">«${esc(quote)}»${e.trains_url && isSafeHref(e.trains_url) ? ` — <a href="${esc(safeHref(e.trains_url))}" target="_blank" rel="noopener">источник</a>` : ''}</blockquote>` : ''}</section>` : ''}
      <section class="pg-card">
        <h2>Пошаговая инструкция: как получить ключ и подключить</h2>
        ${stepsRuHtml(e)}
      </section>
      ${related.length ? `<section class="pg-card"><h2>Похожие бесплатные сервисы</h2><div class="pg-related">${related.map(r => `<a class="pg-rel" href="${esc(encodeURIComponent(String(r.id)))}.html"><span class="pg-rel-head"><span class="pg-score" style="color:${scColor(r.score)}">${r.score.toFixed(1)}</span> ${esc(r.name)}</span><span class="pg-rel-cat">${esc(CAT_RU[r.cat] || r.cat)}</span></a>`).join('')}</div></section>` : ''}
      ${healthBlockHtml(e)}
    </div>
    <aside class="pg-side">
      ${e.base ? `<section class="pg-card">
        <h2>Подключение</h2>
        <div class="pg-label">Base URL (OpenAI-совместимый)</div>
        <div class="pg-kvrow"><code>${esc(e.base)}</code><button class="pg-copy" data-copy="${esc(e.base)}">копир.</button></div>
        ${placeholderWarnRu(e)}
        ${e.anthro ? `<div class="pg-label" style="margin-top:12px">Anthropic-совместимый (Claude Code)</div><div class="pg-kvrow"><code>${esc(e.anthro)}</code><button class="pg-copy" data-copy="${esc(e.anthro)}">копир.</button></div>` : ''}
        <div class="pg-auth">${e.auth === 'none' || e.noacct ? 'Ключ не нужен (анонимный маршрут)' : 'Авторизация: <code>Authorization: Bearer &lt;ключ&gt;</code>'}</div>
      </section>
      <section class="pg-card">
        <h2>Конфиг для OpenCode</h2>
        ${placeholderWarnRu(e)}
        <pre class="pg-kv">${esc(opencodeConfig(e))}</pre>
        <div class="pg-copyrow">
          <button class="pg-btn primary" data-copy="${esc(opencodeConfig(e))}">Скопировать конфиг</button>
          <a class="pg-btn" href="../index.html#p/${esc(encodeURIComponent(String(e.id)))}">Все параметры</a>
        </div>
        <div class="pg-label" style="margin-top:12px">Команда для ключа</div>
        <div class="pg-kvrow"><code>${e.auth === 'none' || e.noacct ? 'Ключ не нужен' : 'setx ' + esc(envName(e)) + ' "твой_ключ"'}</code>${(e.auth === 'none' || e.noacct) ? '' : `<button class="pg-copy" data-copy="setx ${esc(envName(e))} &quot;твой_ключ&quot;">копир.</button>`}</div>
        <p class="pg-muted" style="margin-top:10px">Вставь блок в <code>opencode.json</code> в объект <code>"provider"</code>, перезапусти OpenCode и выбери модель в <code>/models</code>.</p>
      </section>` : `<section class="pg-card"><h2>Подключение</h2><p class="pg-muted">Base URL в реестре не указан — смотри документацию на ${isSafeHref(e.url) ? `<a href="${esc(safeHref(e.url))}" target="_blank" rel="noopener">сайте провайдера</a>` : 'сайте провайдера (ссылка не указана)'}.</p></section>`}
    </aside>
  </div>
</main>
<footer class="pg-foot">
  <div>Источники: <a href="https://mvalentsev.github.io/awesome-free-ai-coding/" target="_blank" rel="noopener">awesome-free-ai-coding</a>${e.page && e.source === 'habr' && isSafeHref(e.page) ? ` · <a href="${esc(safeHref(e.page))}" target="_blank" rel="noopener">Хабр</a>` : ''}. Данные проверены ${esc(e.check || '—')}; лимиты и бесплатные модели меняются — сверяйся с сайтом провайдера.</div>
  <div>Оценка репутации и полноты данных — эвристика FreeAPIs (3–10), не гарантия бесперебойности. Бесплатные тарифы часто означают, что запросы могут использовать для обучения: не отправляй пароли, ключи и конфиденциальный код.</div>
  <div><a href="../index.html">← Все бесплатные API</a> · <a href="../recipes.html">Рецепты</a> · <a href="../rating.html">Методика рейтинга</a> · <a href="../legal.html">Правовая информация</a></div>
</footer>
<div class="pg-toast" id="pg-toast">Скопировано</div>
<script>
document.addEventListener('click', function (ev) {
  var b = ev.target.closest('[data-copy]');
  if (!b) return;
  var text = b.getAttribute('data-copy');
  function done() { var t = document.getElementById('pg-toast'); t.classList.add('show'); clearTimeout(window.__pt); window.__pt = setTimeout(function () { t.classList.remove('show'); }, 1500); }
  if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).then(done, function () { fallback(); }); } else { fallback(); }
  function fallback() { var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) {} ta.remove(); }
});
document.querySelectorAll('.pg-health').forEach(function (box) {
  var btns = box.querySelectorAll('.pg-hbtn');
  var blocks = box.querySelectorAll('.pg-hblock');
  btns.forEach(function (b) { b.addEventListener('click', function () {
    var l = b.getAttribute('data-hlang');
    btns.forEach(function (x) { x.classList.toggle('on', x === b); });
    blocks.forEach(function (bl) { bl.style.display = bl.getAttribute('data-hlang') === l ? '' : 'none'; });
  }); });
});
</script>
</body>
</html>`;
}

/* ---------- model families (needed by provider pages and model pages) ---------- */
const familyProviders = new Map();
for (const e of all) {
  const rawE = RAW_BY_ID[e.id];
  const famSet = new Set();
  if (rawE && Array.isArray(rawE.models)) for (const m of rawE.models) { if (m && m.family) famSet.add(String(m.family)); }
  for (const f of (e.models || [])) if (f) famSet.add(String(f));
  for (const f of famSet) {
    if (!familyProviders.has(f)) familyProviders.set(f, []);
    familyProviders.get(f).push(e);
  }
}
const familySlugMap = new Map();
{
  const used = new Set();
  for (const f of [...familyProviders.keys()].sort()) {
    let slug = f.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'model';
    const base = slug; let n = 2;
    while (used.has(slug)) { slug = base + '-' + n++; }
    used.add(slug); familySlugMap.set(f, slug);
  }
}

const pDir = path.join(__dirname, 'p');
fs.mkdirSync(pDir, { recursive: true });
const currentPages = new Set(all.map(e => e.id + '.html'));
for (const f of fs.readdirSync(pDir)) if (f.endsWith('.html') && !currentPages.has(f)) fs.unlinkSync(path.join(pDir, f));
for (const e of all) fs.writeFileSync(path.join(pDir, e.id + '.html'), providerPage(e), 'utf8');
console.log('provider pages generated:', all.length);

/* ---------- model pages: m/<slug>.html ---------- */
function modelPage(family, providers) {
  const sorted = providers.slice().sort((a, b) => b.score - a.score);
  const title = family + ' — бесплатный API: где получить ключ и лимиты | FreeAPIs';
  const desc = ('Модель ' + family + ' бесплатно доступна у ' + sorted.length + ' сервисов: ' + sorted.slice(0, 5).map(e => e.name).join(', ') + '. Лимиты, инструкции и конфиги.').slice(0, 160);
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'CollectionPage', name: family + ' — бесплатный API',
    description: desc,
    mainEntity: { '@type': 'ItemList', numberOfItems: sorted.length, itemListElement: sorted.slice(0, 20).map((e, i) => ({ '@type': 'ListItem', position: i + 1, name: e.name, url: 'p/' + e.id + '.html' })) },
  };
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(family)} — бесплатный API">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta name="theme-color" content="#07090f">
<link rel="icon" href="../icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../fonts.css">
<link rel="stylesheet" href="../page.css">
<script type="application/ld+json">${jsonForScript(jsonLd)}</script>
</head>
<body>
<div class="liquids" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
<header class="pg-top">
  <a class="pg-logo" href="../index.html"><span class="pg-logo-mark">F</span>Free<em>APIs</em></a>
  <nav class="pg-nav"><a href="../index.html">Каталог</a><a href="../recipes.html">Рецепты</a><a href="../rating.html">Методика рейтинга</a><a href="../changes.html">Изменения</a></nav>
  <a class="pg-btn primary" href="../index.html#catalog">Открыть каталог</a>
</header>
<main class="pg-wrap">
  <nav class="pg-crumbs"><a href="../index.html">Каталог</a> <span>/</span> <a href="../index.html#catalog">Модели</a> <span>/</span> <b>${esc(family)}</b></nav>
  <section class="pg-card pg-hero">
    <div class="pg-hero-left">
      <h1>${esc(family)} — бесплатно</h1>
      <div class="pg-badges"><span class="pg-badge good">${sorted.length} ${sorted.length === 1 ? 'сервис' : (sorted.length < 5 ? 'сервиса' : 'сервисов')} с бесплатным доступом</span></div>
      <p class="pg-offer">Модель <code>${esc(family)}</code> доступна по бесплатному тарифу у перечисленных ниже провайдеров. Лимиты, условия и политика данных отличаются — смотрите карточки сервисов.</p>
      <div class="pg-actions">
        <a class="pg-btn primary" href="../index.html#f/q=${esc(encodeURIComponent(family))}">Показать в каталоге</a>
        <a class="pg-btn" href="../recipes.html">Рецепты подключения</a>
      </div>
    </div>
  </section>
  <section class="pg-card">
    <h2>Где ${esc(family)} доступна бесплатно</h2>
    <div class="pg-related">
      ${sorted.map(e => `<a class="pg-rel" href="../p/${esc(encodeURIComponent(String(e.id)))}.html">
        <span class="pg-rel-head"><span class="pg-score" style="color:${scColor(e.score)}">${e.score.toFixed(1)}</span> ${esc(e.name)} <span class="pg-badge" style="margin-left:6px">${esc(CAT_RU[e.cat] || e.cat)}</span></span>
        <span class="pg-rel-cat">${esc((e.offering_ru || e.offering || '').slice(0, 140))}</span>
      </a>`).join('')}
    </div>
    <p class="pg-muted" style="margin-top:12px">Рейтинг — эвристика FreeAPIs (репутация и полнота данных), не гарантия бесперебойности. Лимиты меняются: сверяйтесь со страницей сервиса и сайтом провайдера.</p>
  </section>
</main>
<footer class="pg-foot">
  <div>Источники: <a href="https://mvalentsev.github.io/awesome-free-ai-coding/" target="_blank" rel="noopener">awesome-free-ai-coding</a> и обзор Хабра.</div>
  <div><a href="../index.html">← Все бесплатные API</a> · <a href="../recipes.html">Рецепты</a> · <a href="../legal.html">Правовая информация</a></div>
</footer>
</body>
</html>`;
}
const mDir = path.join(__dirname, 'm');
fs.mkdirSync(mDir, { recursive: true });
const currentModelPages = new Set([...familySlugMap.values()].map(s => s + '.html'));
for (const f of fs.readdirSync(mDir)) if (f.endsWith('.html') && !currentModelPages.has(f)) fs.unlinkSync(path.join(mDir, f));
for (const [family, slug] of familySlugMap) fs.writeFileSync(path.join(mDir, slug + '.html'), modelPage(family, familyProviders.get(family)), 'utf8');
console.log('model pages generated:', familySlugMap.size);

/* ---------- recipes page ---------- */
const noTrainTop = all.filter(e => e.trains === 'no' && e.base).sort((a, b) => b.score - a.score).slice(0, 6);
const anthropicTop = all.filter(e => e.anthro).sort((a, b) => b.score - a.score).slice(0, 8);
const ruTop = all.filter(e => e.ru_no_vpn).sort((a, b) => b.score - a.score);
const listLinks = (arr) => arr.map(e => `<a class="pg-rel" href="p/${encodeURIComponent(String(e.id))}.html"><span class="pg-rel-head"><span class="pg-score" style="color:${scColor(e.score)}">${e.score.toFixed(1)}</span> ${esc(e.name)}</span><span class="pg-rel-cat">${esc((e.offering_ru || e.offering || '').slice(0, 90))}…</span></a>`).join('');

const recipesHtml = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Рецепты: как подключить бесплатные API к OpenCode, Claude Code и своему коду | FreeAPIs</title>
<meta name="description" content="Готовые рецепты: бесплатный DeepSeek в OpenCode, Claude Code без подписки, OpenAI SDK за 2 минуты, сервисы без обучения на данных и без VPN из России.">
<meta name="theme-color" content="#07090f">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="fonts.css">
<link rel="stylesheet" href="page.css">
</head>
<body>
<div class="liquids" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
<header class="pg-top">
  <a class="pg-logo" href="index.html"><span class="pg-logo-mark">F</span>Free<em>APIs</em></a>
  <nav class="pg-nav"><a href="index.html">Каталог</a><a href="recipes.html">Рецепты</a><a href="rating.html">Методика рейтинга</a><a href="changes.html">Изменения</a></nav>
  <div class="pg-lang"><button class="on" data-lang="ru">RU</button><button data-lang="en">EN</button></div>
</header>
<main class="pg-wrap">
  <section class="lang-block" data-lang="ru">
    <h1 class="pg-h1">Рецепты подключения бесплатных API</h1>
    <p class="pg-lead">Короткие пошаговые сценарии под конкретную задачу. Все ссылки ведут на страницы сервисов с лимитами и инструкциями.</p>

    <section class="pg-card pg-recipe">
      <h2>1. Бесплатный DeepSeek в OpenCode</h2>
      <p>Token Harbor отдаёт <code>deepseek-v4.1-flash:free</code> и <code>mimo-v2.6-flash:free</code> по бесплатной недельной квоте. Альтернатива с недельным лимитом ~10 млн токенов — dl.new.</p>
      <ol class="pg-ol">
        <li>Зарегистрируйся на <a href="p/token-harbor.html">Token Harbor</a>, подтверди почту и включи бесплатные модели в настройках приватности (согласие на обработку запросов).</li>
        <li>Создай ключ в кабинете и сохрани его: <span class="pg-kv pg-kvline">setx FREEAPI_TOKEN_HARBOR "твой_ключ"</span></li>
        <li>Добавь блок в <code>opencode.json</code> и перезапусти OpenCode:</li>
      </ol>
      <pre class="pg-kv">"tokenharbor": {
  "npm": "@ai-sdk/openai-compatible",
  "name": "Token Harbor",
  "options": {
    "baseURL": "https://tokenharbor.ai/v1",
    "apiKey": "{env:FREEAPI_TOKEN_HARBOR}"
  },
  "models": {
    "deepseek-v4.1-flash:free": { "name": "DeepSeek V4.1 Flash" },
    "mimo-v2.6-flash:free": { "name": "MiMo V2.6 Flash" }
  }
}</pre>
      <p class="pg-muted">Открой <code>/models</code> и выбери DeepSeek. Собрать конфиг из нескольких провайдеров сразу можно на <a href="index.html#catalog">главной</a> кнопкой ＋ и доком «⚙ Конфиг».</p>
      <p><a class="pg-btn" href="p/dl-new.html">dl.new — ещё один бесплатный DeepSeek →</a></p>
    </section>

    <section class="pg-card pg-recipe">
      <h2>2. Claude Code с Anthropic-совместимым шлюзом</h2>
      <p>Многие шлюзы поддерживают формат Anthropic Messages API — Claude Code работает с ними без патчей. Задай две переменные окружения и запускай <code>claude</code>:</p>
      <pre class="pg-kv">set ANTHROPIC_BASE_URL=https://tokenharbor.ai
set ANTHROPIC_AUTH_TOKEN=твой_ключ
claude</pre>
      <p>Другие сервисы с Anthropic-совместимым эндпоинтом:</p>
      <div class="pg-related">${listLinks(anthropicTop)}</div>
    </section>

    <section class="pg-card pg-recipe">
      <h2>3. OpenAI SDK / Python за 2 минуты</h2>
      <p>Любой OpenAI-совместимый сервис подключается заменой <code>base_url</code> и ключа. Пример на Groq:</p>
      <pre class="pg-kv">from openai import OpenAI
client = OpenAI(
    base_url="https://api.groq.com/openai/v1",
    api_key="твой_ключ",
)
r = client.chat.completions.create(
    model="gpt-oss-120b",
    messages=[{"role": "user", "content": "Привет"}],
)
print(r.choices[0].message.content)</pre>
      <p>ID моделей и точный base URL — на страницах сервисов, например <a href="p/groq-free.html">Groq</a> или <a href="p/google-ai-studio.html">Google AI Studio</a>.</p>
    </section>

    <section class="pg-card pg-recipe">
      <h2>4. Cline, Cursor, Zed, LibreChat и другие клиенты</h2>
      <p>В настройках провайдера выбери «OpenAI Compatible» и заполни три поля:</p>
      <ul class="pg-ul">
        <li><b>Base URL</b> — из карточки сервиса (например, <code>https://openrouter.ai/api/v1</code>).</li>
        <li><b>API Key</b> — ключ из кабинета провайдера.</li>
        <li><b>Model ID</b> — бесплатный ID с суффиксом <code>:free</code> или <code>-free</code>.</li>
      </ul>
    </section>

    <section class="pg-card pg-recipe">
      <h2>5. Сервисы, которые не обучаются на ваших данных</h2>
      <p>Подборка с пометкой «не обучается на данных» — для кода и текстов, которые не хочется отдавать в обучение:</p>
      <div class="pg-related">${listLinks(noTrainTop)}</div>
    </section>

    <section class="pg-card pg-recipe">
      <h2>6. Бесплатные API из России без VPN</h2>
      <p>Сервисы, которые по отзывам и документации работают из РФ без VPN (часть — с оплатой в рублях):</p>
      <div class="pg-related">${listLinks(ruTop)}</div>
    </section>
  </section>

  <section class="lang-block" data-lang="en" style="display:none">
    <h1 class="pg-h1">Free API setup recipes</h1>
    <p class="pg-lead">Short step-by-step scenarios for a specific task. Every link opens a provider page with limits and setup instructions (pages are in Russian).</p>
    <section class="pg-card pg-recipe">
      <h2>1. Free DeepSeek in OpenCode</h2>
      <p>Token Harbor serves <code>deepseek-v4.1-flash:free</code> and <code>mimo-v2.6-flash:free</code> on a free weekly allowance. Alternative: dl.new with ~10M tokens/week.</p>
      <pre class="pg-kv">"tokenharbor": {
  "npm": "@ai-sdk/openai-compatible",
  "name": "Token Harbor",
  "options": {
    "baseURL": "https://tokenharbor.ai/v1",
    "apiKey": "{env:FREEAPI_TOKEN_HARBOR}"
  },
  "models": {
    "deepseek-v4.1-flash:free": { "name": "DeepSeek V4.1 Flash" }
  }
}</pre>
      <p class="pg-muted">Set <code>setx FREEAPI_TOKEN_HARBOR "your_key"</code>, restart OpenCode and pick the model in <code>/models</code>. More details on the <a href="p/token-harbor.html">Token Harbor page</a>.</p>
    </section>
    <section class="pg-card pg-recipe">
      <h2>2. Claude Code with an Anthropic-compatible gateway</h2>
      <pre class="pg-kv">set ANTHROPIC_BASE_URL=https://tokenharbor.ai
set ANTHROPIC_AUTH_TOKEN=your_key
claude</pre>
      <div class="pg-related">${listLinks(anthropicTop)}</div>
    </section>
    <section class="pg-card pg-recipe">
      <h2>3. OpenAI SDK in 2 minutes</h2>
      <pre class="pg-kv">from openai import OpenAI
client = OpenAI(base_url="https://api.groq.com/openai/v1", api_key="your_key")
r = client.chat.completions.create(model="gpt-oss-120b", messages=[{"role": "user", "content": "Hello"}])
print(r.choices[0].message.content)</pre>
    </section>
    <section class="pg-card pg-recipe">
      <h2>4. Services that do not train on your data</h2>
      <div class="pg-related">${listLinks(noTrainTop)}</div>
    </section>
  </section>
</main>
<footer class="pg-foot">
  <div><a href="index.html">← Все бесплатные API</a> · <a href="rating.html">Методика рейтинга</a> · <a href="changes.html">Что изменилось</a> · <a href="legal.html">Правовая информация</a></div>
</footer>
<script>
(function () {
  var lang = 'ru';
  try { var s = localStorage.getItem('freeapis_lang'); if (s === 'en' || s === 'ru') lang = s; } catch (e) {}
  function apply(l) {
    lang = l; try { localStorage.setItem('freeapis_lang', l); } catch (e) {}
    document.documentElement.lang = l;
    document.querySelectorAll('.lang-block').forEach(function (b) { b.style.display = b.getAttribute('data-lang') === l ? '' : 'none'; });
    document.querySelectorAll('.pg-lang button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-lang') === l); });
  }
  document.querySelectorAll('.pg-lang button').forEach(function (b) { b.addEventListener('click', function () { apply(b.getAttribute('data-lang')); }); });
  apply(lang);
})();
</script>
</body>
</html>`;
fs.writeFileSync(path.join(__dirname, 'recipes.html'), recipesHtml, 'utf8');
console.log('recipes.html generated');

/* ---------- rating methodology page ---------- */
const ratingHtml = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Методика рейтинга репутации и полноты данных бесплатных API | FreeAPIs</title>
<meta name="description" content="Из чего складывается оценка репутации и полноты данных 3–10: репутация вендора, свежесть проверки, полнота данных, прозрачность политики и источник. Интерактивный калькулятор весов.">
<meta name="theme-color" content="#07090f">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="fonts.css">
<link rel="stylesheet" href="page.css">
</head>
<body>
<div class="liquids" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
<header class="pg-top">
  <a class="pg-logo" href="index.html"><span class="pg-logo-mark">F</span>Free<em>APIs</em></a>
  <nav class="pg-nav"><a href="index.html">Каталог</a><a href="recipes.html">Рецепты</a><a href="rating.html">Методика рейтинга</a><a href="changes.html">Изменения</a></nav>
</header>
<main class="pg-wrap">
  <h1 class="pg-h1">Как считается рейтинг репутации и полноты данных</h1>
  <p class="pg-lead">Оценка 3–10 — это наша эвристика, а не гарантия бесперебойности. Она помогает быстро сравнить сервисы по открытым признакам: кто вендор, когда сервис проверяли, насколько полно описано подключение и что известно о данных. Ниже — формула и интерактивный калькулятор: меняй важность критериев, и рейтинг пересчитается.</p>

  <section class="pg-card">
    <h2>Формула</h2>
    <pre class="pg-kv">score = clamp(3.0 + brand + fresh + complete + transparency + source + penalties, 3.0, 10.0)</pre>
    <div class="pg-table-wrap">
    <table class="pg-table">
      <thead><tr><th>Компонент</th><th>Что учитывается</th><th>Максимум</th></tr></thead>
      <tbody>
        <tr><td><b>Репутация вендора</b> (brand)</td><td>Крупные компании и известные шлюзы (Google, NVIDIA, Groq, OpenRouter, Cloudflare и т.п.) — 1.8–3.2; средние сервисы — 1.0–1.6; небольшие — 0.6 (базовое значение). Это субъективная часть: мы опираемся на публичную репутацию и историю сервиса.</td><td>3.2</td></tr>
        <tr><td><b>Свежесть проверки</b> (fresh)</td><td>Насколько давно сервис проверяли живым запросом в реестре: ≤7 дней — 1.0; ≤14 дней — 0.7; ≤45 дней — 0.3; иначе 0.1.</td><td>1.0</td></tr>
        <tr><td><b>Полнота данных</b> (complete)</td><td>Есть base URL (+0.5), прямая ссылка на ключ (+0.3), список моделей (≥3 — +0.4, ≥1 — +0.2), описание (+0.2). Чем проще подключить — тем выше оценка.</td><td>1.4</td></tr>
        <tr><td><b>Прозрачность политики данных</b> (transparency)</td><td>Если политика явно говорит «не обучается» или «opt-out» — +0.5. Если «обучается» или политика не указана — +0.15: бонуса за прозрачность сервисам, которые обучаются на ваших запросах, мы не даём.</td><td>0.5</td></tr>
        <tr><td><b>Источник</b> (source)</td><td>Сервис из живого реестра awesome-free-ai-coding, проверяемого запросами дважды в неделю — +0.5; из обзора Хабра — +0.2.</td><td>0.5</td></tr>
        <tr><td><b>Штрафы</b> (penalties)</td><td>Новый, ещё не подтверждённый сервис — −0.4; обязательная карта — −0.2.</td><td>0</td></tr>
      </tbody>
    </table>
    </div>
    <p class="pg-muted">Итог округляется до 0.1 и ограничивается диапазоном 3.0–10.0. Градации: 9.0+ «Отличная», 8.0+ «Высокая», 7.0+ «Хорошая», 6.0+ «Средняя», ниже — «Осторожно: мало данных».</p>
  </section>

  <section class="pg-card">
    <h2>Калькулятор: настрой веса под себя</h2>
    <p class="pg-muted">Двигай ползунки — важность каждого критерия умножается на коэффициент от 0 до 2. Таблица пересчитывается сразу.</p>
    <div class="pg-sliders">
      <label>Репутация вендора <input type="range" id="w-brand" min="0" max="2" step="0.1" value="1"><output id="o-brand">×1.0</output></label>
      <label>Свежесть проверки <input type="range" id="w-fresh" min="0" max="2" step="0.1" value="1"><output id="o-fresh">×1.0</output></label>
      <label>Полнота данных <input type="range" id="w-comp" min="0" max="2" step="0.1" value="1"><output id="o-comp">×1.0</output></label>
      <label>Прозрачность данных <input type="range" id="w-trans" min="0" max="4" step="0.1" value="1"><output id="o-trans">×1.0</output></label>
      <label>Источник <input type="range" id="w-src" min="0" max="2" step="0.1" value="1"><output id="o-src">×1.0</output></label>
    </div>
    <div class="pg-copyrow"><button class="pg-btn" id="reset-w">Сбросить веса</button><span class="pg-muted" id="calc-note"></span></div>
    <div class="pg-table-wrap"><table class="pg-table" id="calc-table"><thead><tr><th>#</th><th>Сервис</th><th>Базовый</th><th>С твоими весами</th><th>Изменение</th></tr></thead><tbody></tbody></table></div>
  </section>
</main>
<footer class="pg-foot">
  <div><a href="index.html">← Все бесплатные API</a> · <a href="recipes.html">Рецепты</a> · <a href="changes.html">Что изменилось</a> · <a href="legal.html">Правовая информация</a></div>
  <div>Данные реестра awesome-free-ai-coding (MIT) и обзора Хабра. Оценка — эвристика, не рекомендация и не гарантия.</div>
</footer>
<script src="data.js"></script>
<script>
(function () {
  var DATA = (window.FREE_APIS && window.FREE_APIS.entries) || [];
  var ids = ['brand', 'fresh', 'comp', 'trans', 'src'];
  function readW() { var w = {}; ids.forEach(function (id) { var el = document.getElementById('w-' + id); w[id] = parseFloat(el.value); document.getElementById('o-' + id).textContent = '×' + Number(el.value).toFixed(1); }); return w; }
  function calc(e, w) {
    var p = e.parts || { brand: 0, fresh: 0, comp: 0, trans: 0, src: 0, pen: 0 };
    var s = 3.0 + p.brand * w.brand + p.fresh * w.fresh + p.comp * w.comp + p.trans * w.trans + p.src * w.src + (p.pen || 0);
    return Math.round(Math.max(3, Math.min(10, s)) * 10) / 10;
  }
  function color(sc) { return sc >= 8.5 ? '#34d399' : sc >= 7.2 ? '#6ea8fe' : sc >= 6 ? '#fbbf24' : '#f87171'; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function safeId(s) { return String(s == null ? '' : s).replace(/[^a-zA-Z0-9._-]/g, ''); }
  function render() {
    var w = readW();
    var rows = DATA.map(function (e) { return { e: e, s: calc(e, w) }; }).sort(function (a, b) { return b.s - a.s || b.e.score - a.e.score; }).slice(0, 25);
    var html = '';
    rows.forEach(function (r, i) {
      var e = r.e, d = Math.round((r.s - e.score) * 10) / 10;
      var delta = d > 0 ? '<span style="color:#34d399">+' + d.toFixed(1) + '</span>' : d < 0 ? '<span style="color:#f87171">' + d.toFixed(1) + '</span>' : '<span class="pg-muted">0</span>';
      html += '<tr><td>' + (i + 1) + '</td><td><a href="p/' + encodeURIComponent(safeId(e.id)) + '.html">' + esc(e.name) + '</a></td><td>' + e.score.toFixed(1) + '</td><td><b style="color:' + color(r.s) + '">' + r.s.toFixed(1) + '</b></td><td>' + delta + '</td></tr>';
    });
    document.querySelector('#calc-table tbody').innerHTML = html;
    var w2 = ids.every(function (id) { return Math.abs(w[id] - 1) < 0.001; });
    document.getElementById('calc-note').textContent = w2 ? 'Базовые веса — рейтинг совпадает с каталогом.' : 'Веса изменены — это твоя персональная оценка.';
  }
  ids.forEach(function (id) { document.getElementById('w-' + id).addEventListener('input', render); });
  document.getElementById('reset-w').addEventListener('click', function () { ids.forEach(function (id) { document.getElementById('w-' + id).value = 1; }); render(); });
  render();
})();
</script>
</body>
</html>`;
fs.writeFileSync(path.join(__dirname, 'rating.html'), ratingHtml, 'utf8');
console.log('rating.html generated');

/* ---------- changes page ("Что изменилось") ---------- */
const CHANGES_PATH = path.join(__dirname, 'changes.json');
let changesHistory = [];
try {
  const parsedChanges = JSON.parse(fs.readFileSync(CHANGES_PATH, 'utf8'));
  if (Array.isArray(parsedChanges)) changesHistory = parsedChanges;
} catch (e) { changesHistory = []; }
const MONTHS_RU_SHORT = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_EN_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function fmtChgDate(dateKey, lang) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!m) return String(dateKey || '');
  const y = m[1], mo = Number(m[2]), d = Number(m[3]);
  return lang === 'ru' ? d + ' ' + MONTHS_RU_SHORT[mo - 1] + ' ' + y : MONTHS_EN_FULL[mo - 1] + ' ' + d + ', ' + y;
}
const chgChip = (cls, text) => '<span class="chg-stat ' + cls + '">' + esc(text) + '</span>';
function chgRecordHtml(r, lang) {
  const ru = lang === 'ru';
  const added = Array.isArray(r.added) ? r.added : [];
  const removed = Array.isArray(r.removed) ? r.removed : [];
  const limits = Array.isArray(r.limits) ? r.limits : [];
  const models = Array.isArray(r.models) ? r.models : [];
  const stale = Array.isArray(r.staleFixes) ? r.staleFixes : [];
  const total = added.length + removed.length + limits.length + models.length + stale.length;
  let stats = '';
  if (added.length) stats += chgChip('add', (ru ? '＋ добавлено: ' : '＋ added: ') + added.length);
  if (removed.length) stats += chgChip('del', (ru ? '− пропало: ' : '− removed: ') + removed.length);
  if (limits.length) stats += chgChip('lim', (ru ? 'лимиты: ' : 'limits: ') + limits.length);
  if (models.length) stats += chgChip('mod', (ru ? 'модели: ' : 'models: ') + models.length);
  if (stale.length) stats += chgChip('warn', (ru ? 'устаревшие RU-правки: ' : 'stale RU fixes: ') + stale.length);

  let body = '';
  if (added.length) {
    body += '<div class="chg-sec"><h3>' + (ru ? 'Новые сервисы' : 'New services') + '</h3><div class="pg-related">' +
      added.map(a => {
        const sid = /^[a-z0-9][a-z0-9_-]*$/.test(String(a.id || '')) ? String(a.id) : '';
        const hasPage = !!sid && fs.existsSync(path.join(pDir, sid + '.html'));
        const title = '<span class="pg-rel-head">' + esc(a.name) + '</span><span class="pg-rel-cat">' + esc(CAT_RU[a.category] || a.category || sid) + '</span>';
        return hasPage ? '<a class="pg-rel" href="p/' + encodeURIComponent(sid) + '.html">' + title + '</a>' : '<div class="pg-rel">' + title + '</div>';
      }).join('') + '</div></div>';
  }
  if (removed.length) {
    body += '<div class="chg-sec"><h3>' + (ru ? 'Пропавшие сервисы' : 'Removed services') + '</h3><div class="chg-list">' +
      removed.map(a => '<span class="chg-item chg-del">' + esc(a.name) + '<small>' + esc(CAT_RU[a.category] || a.category || a.id) + '</small></span>').join('') + '</div></div>';
  }
  if (limits.length) {
    body += '<div class="chg-sec"><h3>' + (ru ? 'Изменения лимитов' : 'Limits changes') + '</h3>' +
      limits.map(l => '<details class="chg-more"><summary><span class="pg-score">' + esc(l.name) + '</span> ' + (ru ? '— текст лимитов изменился' : '— limits text changed') + '</summary>' +
        '<div class="chg-cols"><div><div class="pg-label">' + (ru ? 'Было' : 'Before') + '</div><pre class="pg-kv">' + esc(l.old || '—') + '</pre></div>' +
        '<div><div class="pg-label">' + (ru ? 'Стало' : 'After') + '</div><pre class="pg-kv">' + esc(l.new || '—') + '</pre></div></div></details>').join('') + '</div>';
  }
  if (models.length) {
    body += '<div class="chg-sec"><h3>' + (ru ? 'Изменения списка моделей' : 'Model list changes') + '</h3>' +
      models.map(m => {
        const part = (label, arr, cls) => arr && arr.length ? '<div class="chg-modrow"><span class="pg-label">' + esc(label) + '</span><span class="chg-list">' + arr.map(x => '<code class="pg-mchip ' + cls + '">' + esc(x) + '</code>').join('') + '</span></div>' : '';
        return '<div class="chg-model"><div class="chg-model-head">' + esc(m.name) + '</div>' +
          part(ru ? 'Добавлены ID' : 'IDs added', m.added, 'chg-add') +
          part(ru ? 'Убраны ID' : 'IDs removed', m.removed, 'chg-rem') +
          part(ru ? 'Добавлены семейства' : 'Families added', m.familiesAdded, 'chg-add') +
          part(ru ? 'Убраны семейства' : 'Families removed', m.familiesRemoved, 'chg-rem') +
          '</div>';
      }).join('') + '</div>';
  }
  if (stale.length) {
    body += '<div class="chg-sec"><h3>' + (ru ? 'Ручные RU-правки, чей английский текст изменился' : 'Manual RU fixes whose English source changed') + '</h3><div class="chg-list">' +
      stale.map(s => '<span class="chg-item chg-warn">' + esc(s.id) + ' · ' + esc(s.field) + '</span>').join('') + '</div>' +
      '<p class="pg-muted">' + (ru ? 'Устаревшие правки из RU_FIX не показываются: для этих полей используется свежий перевод, а без него — английский текст. Сверьте правку с английским оригиналом и обновите RU_FIX и rufix.lock.json.' : 'Stale RU_FIX entries are not shown: these fields use the fresh translation, or the English text if none exists. Review the fix against the English source and update RU_FIX and rufix.lock.json.') + '</p></div>';
  }
  if (!body) body = '<p class="pg-muted">' + (ru ? 'Только служебные изменения.' : 'Service-only changes.') + '</p>';
  const dateLabel = fmtChgDate(r.dateKey || (r.date || '').slice(0, 10), lang);
  return '<section class="pg-card chg-record">' +
    '<div class="chg-head"><div><div class="chg-date">' + esc(dateLabel) + '</div>' +
    '<div class="chg-sub">' + (ru ? 'обновление реестра' : 'registry update') + (r.generated ? ' · ' + (ru ? 'реестр от ' : 'registry dated ') + esc(r.generated) : '') + ' · ' + esc(String(total)) + (ru ? ' изм.' : ' changes') + '</div></div>' +
    '<div class="chg-stats">' + stats + '</div></div>' + body + '</section>';
}
function changesBodyHtml(lang) {
  const ru = lang === 'ru';
  const records = changesHistory.slice().sort((a, b) => String(b.date || b.dateKey || '').localeCompare(String(a.date || a.dateKey || '')));
  if (!records.length) {
    return '<section class="pg-card chg-empty"><h2>' + (ru ? 'История пока пуста' : 'No history yet') + '</h2>' +
      '<p class="pg-muted">' + (ru ? 'Она начнётся с первого реального обновления реестра через update.js: новые и пропавшие сервисы, изменения лимитов и списков моделей. Обновления, меняющие только даты проверки, сюда не попадают.' : 'It starts with the first real registry update via update.js: new and removed services, limits and model list changes. Updates that only change verification dates are not recorded here.') + '</p></section>';
  }
  return records.map(r => chgRecordHtml(r, lang)).join('');
}
const changesHtml = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Что изменилось — история обновлений каталога бесплатных API | FreeAPIs</title>
<meta name="description" content="История реальных обновлений реестра бесплатных LLM API: новые и пропавшие сервисы, изменения лимитов и списков моделей.">
<meta name="theme-color" content="#07090f">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="fonts.css">
<link rel="stylesheet" href="page.css">
</head>
<body>
<div class="liquids" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
<header class="pg-top">
  <a class="pg-logo" href="index.html"><span class="pg-logo-mark">F</span>Free<em>APIs</em></a>
  <nav class="pg-nav"><a href="index.html" data-i18n="catalog">Каталог</a><a href="recipes.html" data-i18n="recipes">Рецепты</a><a href="rating.html" data-i18n="method">Методика рейтинга</a><a href="changes.html" data-i18n="changes">Изменения</a></nav>
  <div class="pg-lang"><button class="on" data-lang="ru">RU</button><button data-lang="en">EN</button></div>
</header>
<main class="pg-wrap">
  <section class="lang-block" data-lang="ru">
    <h1 class="pg-h1">Что изменилось</h1>
    <p class="pg-lead">Реальные обновления реестра: новые и пропавшие сервисы, изменения лимитов и списков моделей. Правки, меняющие только даты проверки, не показываются. История ведётся с первого реального обновления.</p>
    ${changesBodyHtml('ru')}
  </section>
  <section class="lang-block" data-lang="en" style="display:none">
    <h1 class="pg-h1">What changed</h1>
    <p class="pg-lead">Real registry updates: new and removed services, limits and model list changes. Edits that only touch verification dates are not shown. History starts from the first real update.</p>
    ${changesBodyHtml('en')}
  </section>
</main>
<footer class="pg-foot">
  <div data-i18n="foot1"><a href="index.html">← Все бесплатные API</a> · <a href="recipes.html">Рецепты</a> · <a href="rating.html">Методика рейтинга</a> · <a href="legal.html">Правовая информация</a></div>
  <div>Источник данных: <a href="https://mvalentsev.github.io/awesome-free-ai-coding/" target="_blank" rel="noopener">awesome-free-ai-coding</a>.</div>
</footer>
<script>
(function () {
  var lang = 'ru';
  try { var s = localStorage.getItem('freeapis_lang'); if (s === 'en' || s === 'ru') lang = s; } catch (e) {}
  var T = {
    ru: { catalog: 'Каталог', recipes: 'Рецепты', method: 'Методика рейтинга', changes: 'Изменения', foot1: '<a href="index.html">← Все бесплатные API</a> · <a href="recipes.html">Рецепты</a> · <a href="rating.html">Методика рейтинга</a> · <a href="legal.html">Правовая информация</a>', title: 'Что изменилось — история обновлений каталога бесплатных API | FreeAPIs' },
    en: { catalog: 'Catalog', recipes: 'Recipes', method: 'Rating methodology', changes: 'Changes', foot1: '<a href="index.html">← All free APIs</a> · <a href="recipes.html">Recipes</a> · <a href="rating.html">Rating methodology</a> · <a href="legal.html">Legal information</a>', title: 'What changed — free API catalog update history | FreeAPIs' }
  };
  function apply(l) {
    lang = l; try { localStorage.setItem('freeapis_lang', l); } catch (e) {}
    document.documentElement.lang = l;
    document.title = T[l].title;
    document.querySelectorAll('.lang-block').forEach(function (b) { b.style.display = b.getAttribute('data-lang') === l ? '' : 'none'; });
    document.querySelectorAll('[data-i18n]').forEach(function (el) { var k = el.getAttribute('data-i18n'); if (T[l][k]) el.innerHTML = T[l][k]; });
    document.querySelectorAll('.pg-lang button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-lang') === l); });
  }
  document.querySelectorAll('.pg-lang button').forEach(function (b) { b.addEventListener('click', function () { apply(b.getAttribute('data-lang')); }); });
  apply(lang);
})();
</script>
</body>
</html>`;
fs.writeFileSync(path.join(__dirname, 'changes.html'), changesHtml, 'utf8');
console.log('changes.html generated: ' + changesHistory.length + ' record(s)');

/* ---------- legal page ---------- */
const LANG_TOGGLE_SCRIPT = `<script>
(function () {
  var lang = 'ru';
  try { var s = localStorage.getItem('freeapis_lang'); if (s === 'en' || s === 'ru') lang = s; } catch (e) {}
  function apply(l) {
    lang = l; try { localStorage.setItem('freeapis_lang', l); } catch (e) {}
    document.documentElement.lang = l;
    document.querySelectorAll('.lang-block').forEach(function (b) { b.style.display = b.getAttribute('data-lang') === l ? '' : 'none'; });
    document.querySelectorAll('.pg-lang button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-lang') === l); });
    var t = document.body.getAttribute('data-title-' + l); if (t) document.title = t;
  }
  document.querySelectorAll('.pg-lang button').forEach(function (b) { b.addEventListener('click', function () { apply(b.getAttribute('data-lang')); }); });
  apply(lang);
})();
</script>`;
function infoPage(title, titleEn, desc, ruBody, enBody) {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#07090f">
<link rel="icon" href="icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="fonts.css">
<link rel="stylesheet" href="page.css">
</head>
<body data-title-ru="${esc(title)}" data-title-en="${esc(titleEn)}">
<div class="liquids" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
<header class="pg-top">
  <a class="pg-logo" href="index.html"><span class="pg-logo-mark">F</span>Free<em>APIs</em></a>
  <nav class="pg-nav"><a href="index.html">Каталог</a><a href="recipes.html">Рецепты</a><a href="rating.html">Методика рейтинга</a><a href="changes.html">Изменения</a></nav>
  <div class="pg-lang"><button class="on" data-lang="ru">RU</button><button data-lang="en">EN</button></div>
</header>
<main class="pg-wrap">
  <section class="lang-block" data-lang="ru">${ruBody}</section>
  <section class="lang-block" data-lang="en" style="display:none">${enBody}</section>
</main>
<footer class="pg-foot">
  <div><a href="index.html">← Все бесплатные API</a> · <a href="legal.html">Правовая информация</a> · <a href="changes.html">Что изменилось</a></div>
</footer>
${LANG_TOGGLE_SCRIPT}
</body>
</html>`;
}
const legalHtml = infoPage(
  'Правовая информация — FreeAPIs',
  'Legal information — FreeAPIs',
  'Правовая информация FreeAPIs: что такое каталог, рейтинг — оценка редакции, лимиты могут устареть, сайт не связан с провайдерами.',
  `<h1 class="pg-h1">Правовая информация</h1>
   <p class="pg-lead">Коротко о том, что такое FreeAPIs и как относиться к данным на сайте.</p>
   <section class="pg-card"><h2>О каталоге</h2><p>FreeAPIs — информационный каталог бесплатных тарифов LLM API. Сайт не является официальным представителем провайдеров и не связан с ними. Названия сервисов и моделей принадлежат их владельцам.</p></section>
   <section class="pg-card"><h2>Рейтинг</h2><p>Оценка репутации и полноты данных — эвристика редакции, а не рекомендация, аудит или гарантия качества.</p></section>
   <section class="pg-card"><h2>Лимиты и условия</h2><p>Бесплатные тарифы, лимиты, модели и условия меняются без предупреждения и могут устареть. Проверяйте актуальные условия на сайте провайдера.</p></section>
   <section class="pg-card"><h2>Независимость</h2><p>Сайт не связан с провайдерами и не гарантирует бесперебойность или полноту их сервисов. Используйте информацию на свой риск.</p></section>`,
  `<h1 class="pg-h1">Legal information</h1>
   <p class="pg-lead">Briefly about what FreeAPIs is and how to treat the data on this site.</p>
   <section class="pg-card"><h2>About the catalog</h2><p>FreeAPIs is an informational catalog of free LLM API tiers. It is not an official representative of the providers and is not affiliated with them. Service and model names belong to their owners.</p></section>
   <section class="pg-card"><h2>Rating</h2><p>The reputation and data completeness score is an editorial heuristic, not a recommendation, audit or quality guarantee.</p></section>
   <section class="pg-card"><h2>Limits and terms</h2><p>Free tiers, limits, models and terms change without notice and may become outdated. Check current terms on the provider's website.</p></section>
   <section class="pg-card"><h2>Independence</h2><p>The site is not affiliated with the providers and does not guarantee their uptime or completeness. Use the information at your own risk.</p></section>`
);
fs.writeFileSync(path.join(__dirname, 'legal.html'), legalHtml, 'utf8');
console.log('legal.html generated');

/* ---------- PWA: icon + manifest ---------- */
const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6ea8fe"/><stop offset="0.55" stop-color="#a78bfa"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs><rect width="128" height="128" rx="30" fill="url(#g)"/><path d="M36 92V36h38v11H50v11h20v11H50v23z" fill="#07090f"/><circle cx="94" cy="84" r="8" fill="#07090f"/></svg>`;
fs.writeFileSync(path.join(__dirname, 'icon.svg'), iconSvg, 'utf8');
const manifest = {
  name: 'FreeAPIs — бесплатные AI API', short_name: 'FreeAPIs', description: 'Каталог бесплатных LLM API: ключи, лимиты, рейтинг репутации и полноты данных и конфиги для OpenCode.',
  start_url: './index.html', scope: './', display: 'standalone', background_color: '#07090f', theme_color: '#07090f', lang: 'ru',
  icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
};
fs.writeFileSync(path.join(__dirname, 'manifest.webmanifest'), JSON.stringify(manifest, null, 1), 'utf8');
console.log('manifest + icon generated');

/* ---------- sitemap.xml + robots.txt ---------- */
// Set SITE_URL (e.g. https://example.org) to generate sitemap.xml. Without it
// no sitemap is created; robots.txt is still written without a Sitemap line.
const SITE_URL = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
const SITEMAP_PATH = path.join(__dirname, 'sitemap.xml');
const xmlEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
if (SITE_URL) {
  const sitemapUrls = [
    { loc: SITE_URL + '/index.html', lastmod: TODAY, changefreq: 'daily', priority: '1.0' },
    { loc: SITE_URL + '/changes.html', lastmod: TODAY, changefreq: 'daily', priority: '0.8' },
    { loc: SITE_URL + '/recipes.html', lastmod: TODAY, changefreq: 'weekly', priority: '0.8' },
    { loc: SITE_URL + '/rating.html', lastmod: TODAY, changefreq: 'monthly', priority: '0.6' },
    { loc: SITE_URL + '/legal.html', lastmod: TODAY, changefreq: 'monthly', priority: '0.3' },
    ...all.map(e => ({ loc: SITE_URL + '/p/' + e.id + '.html', lastmod: e.check || TODAY, changefreq: 'weekly', priority: '0.6' })),
    ...[...familySlugMap.values()].map(slug => ({ loc: SITE_URL + '/m/' + slug + '.html', lastmod: TODAY, changefreq: 'weekly', priority: '0.5' })),
  ];
  const sitemapXml = '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    sitemapUrls.map(u => '  <url>\n    <loc>' + xmlEsc(u.loc) + '</loc>\n    <lastmod>' + xmlEsc(u.lastmod) + '</lastmod>\n    <changefreq>' + u.changefreq + '</changefreq>\n    <priority>' + u.priority + '</priority>\n  </url>').join('\n') + '\n</urlset>\n';
  fs.writeFileSync(SITEMAP_PATH, sitemapXml, 'utf8');
  console.log('sitemap.xml generated:', sitemapUrls.length, 'urls');
} else {
  if (fs.existsSync(SITEMAP_PATH)) { fs.unlinkSync(SITEMAP_PATH); console.log('SITE_URL is not set — stale sitemap.xml removed'); }
  console.log('SITE_URL is not set — sitemap.xml is not generated');
}
const robotsTxt = 'User-agent: *\nAllow: /\n' + (SITE_URL ? '\nSitemap: ' + SITE_URL + '/sitemap.xml\n' : '');
fs.writeFileSync(path.join(__dirname, 'robots.txt'), robotsTxt, 'utf8');
console.log('robots.txt generated');
