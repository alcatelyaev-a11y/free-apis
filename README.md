# Бесплатные API для ИИ — каталог FreeAPIs

Статический сайт-каталог бесплатных LLM-API, шлюзов и триалов: лимиты, бесплатные модели, инструкции подключения, рейтинг репутации и полноты данных, история изменений. Живая версия — [freeapis.pages.dev](https://freeapis.pages.dev).

## Лицензия и данные

- Код проекта распространяется по лицензии **MIT** (см. `LICENSE`, Copyright (c) 2026 alcatelyaev-a11y).
- Основной источник данных — реестр [awesome-free-ai-coding](https://github.com/mvalentsev/awesome-free-ai-coding) (Copyright (c) 2026 Mikhail Valentsev, лицензия **MIT**). Данные реестра используются и адаптируются на условиях MIT; текст лицензии исходного реестра включён в [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
- Часть записей о российских роутерах добавлена по обзору [«8 API-роутеров» на Хабре](https://habr.com/ru/articles/1113654/) и публичной документации провайдеров.
- Шрифты Inter и JetBrains Mono распространяются по лицензии SIL Open Font License 1.1; тексты лицензий лежат в `fonts/LICENSE-Inter.txt` и `fonts/LICENSE-JetBrainsMono.txt`.
- Названия сервисов и моделей принадлежат их владельцам; сайт не связан с провайдерами.

## Быстрый старт

Нужен Node.js 22 или новее; внешние зависимости не требуются.

```powershell
git clone https://github.com/alcatelyaev-a11y/free-apis.git
cd free-apis
node serve.js
```

Откройте http://127.0.0.1:8770. Можно также открыть `index.html` двойным кликом — сайт работает без сервера, но некоторые браузеры блокируют clipboard на `file://`.

Пересобрать сайт и проверить:

```powershell
node build.js
node test.js
node build-dist.js
```

`build-dist.js` собирает `dist/` только из файлов сайта; чтобы в сборку попал `sitemap.xml`, задайте `SITE_URL` (например, `https://freeapis.pages.dev`). Без `SITE_URL` sitemap не генерируется.

## Что внутри

- `index.html` — главная в стиле liquid glass: RU/EN, hero, топ-5 лидеров, бонусы, каталог, подбор за 30 секунд (квиз), сравнение, сборка `opencode.json`, командная палитра, экспорт CSV/JSON, ссылки с фильтрами, PWA.
- `p/<id>.html` — статические страницы сервисов (SEO: title, description, Open Graph, JSON-LD, перелинковка «похожие сервисы», инструкция, лимиты, конфиг, кнопки копирования).
- `m/<slug>.html` — страницы моделей: где модель доступна бесплатно, список провайдеров, рейтинг, JSON-LD.
- `recipes.html` — рецепты подключения (RU/EN).
- `rating.html` — методика рейтинга: формула, таблица компонентов и интерактивный калькулятор весов.
- `changes.html` — история обновлений каталога (RU/EN) по данным `changes.json`.
- `legal.html` — краткая правовая информация (RU/EN): о каталоге, рейтинге, лимитах и независимости от провайдеров.
- `page.css`, `fonts.css`, `fonts/` — общие стили и локальные шрифты Inter и JetBrains Mono (woff2 + лицензии).
- `data.js` — данные каталога: оценки и компоненты (`parts`), переводы (`*_ru`), английские тексты российских роутеров (`*_en`), сводка проверок доступности.
- `build.js` — генератор `data.js`, страниц `p/*.html`, `m/*.html`, `recipes.html`, `rating.html`, `changes.html`, `legal.html`, `manifest.webmanifest`, `icon.svg`, `robots.txt`, `sitemap.xml` (только при заданном `SITE_URL`). Сборка не требует никаких дополнительных конфигов.
- `build-dist.js` — запускает `build.js` и собирает в `dist/` только файлы сайта: HTML-страницы, `data.js`, `urlsafe.js`, `sw.js`, `page.css`, `fonts.css`, `fonts/*.woff2`, `manifest.webmanifest`, `icon.svg`, `robots.txt`, `sitemap.xml` (если задан `SITE_URL`). Скрипты сборки и тесты, `index.raw.json`, конфиги, черновики и служебные файлы в `dist/` не попадают; `dist/` в `.gitignore`.
- `urlsafe.js` — помощник безопасности: `isSafeHref`/`safeHref`/`outUrl` пропускают в `href` только `http(s)://` и относительные пути сайта, `jsonForScript` экранирует `<` как `\u003c` и U+2028/U+2029.
- `test.js` — автотесты (запуск: `node test.js`): враждебный реестр (экранирование JSON-LD/скриптов, фильтр `href`, headless-браузер), устаревшие `RU_FIX`, сбой перевода и повтор при неизменном реестре, локальные шрифты и precache `sw.js`, проверки доступности на подставном сервере, дайджест, состав `dist/` и внутренние ссылки, отсутствие горизонтальной прокрутки на 375 и 1366 px для `index`, `rating`, `recipes`, `changes`, `legal` и всех `p/` и `m/`.
- `sw.js`, `manifest.webmanifest`, `icon.svg` — PWA: HTML и `data.js` загружаются network-first, статика — cache-first.
- `serve.js` — локальный статический сервер: 400 на некорректный percent-encoding и обратные слэши, 403 на выход за пределы root, MIME для `.svg`, `.webmanifest` и других типов.
- `health.config.json`, `check.js`, `digest.js` — проверки доступности и дайджест изменений (см. ниже).
- `update.js`, `translate.js`, `translations.json`, `rufix.lock.json`, `index.raw.json`, `changes.json` — обновление реестра, переводы и история изменений.

## Возможности главной

- Фильтры-флаги: есть base URL, OpenAI-совместимый, Anthropic / Claude Code, без VPN из РФ, русский интерфейс, оплата в рублях, без карты, без аккаунта, не обучаются на данных.
- Подбор API за 30 секунд, сравнение сервисов, командная палитра (`Ctrl+K`), экспорт CSV/JSON, избранное и сборка конфига в localStorage.
- Сортировка по дневным лимитам из поля `quotas` (запросы/день и токены/день) без смешивания единиц и периодов.
- Глубокие ссылки `#p/<id>` открывают карточку, `#f/...` — фильтры.

## Как пересобрать всё

`node build.js` перегенерирует `data.js`, страницы `p/`, `m/`, рецепты, методику, изменения, правовую страницу, манифест и иконку. После обновления реестра (`index.raw.json`) сначала запустите `node translate.js`, затем `node build.js`. Проверка: `node test.js`. Сборка в `dist/`: `node build-dist.js`.

## Языки

- Переключатель RU / EN в шапке; выбор сохраняется в localStorage (`freeapis_lang`).
- В русском режиме переведены описания, лимиты, примечания, цитаты о данных, бонусы, инструкции, гайд, сборщик конфига, сравнение, палитра, тосты и футер. Названия сервисов и ID моделей остаются оригинальными.
- В английском режиме используются оригинальные английские тексты реестра, а для российских роутеров — их английские версии.
- Перевести заново после обновления реестра: `node translate.js`, затем `node build.js`.

## Рейтинг репутации и полноты данных (3–10)

Рейтинг — субъективная оценка автора проекта, а не рекомендация, аудит или гарантия качества.

Эвристика в `build.js`: старт 3.0 + репутация вендора (0.6–3.2) + свежесть проверки (до 1.0) + полнота данных (base URL, ссылка на ключ, модели, описание — до 1.4) + прозрачность политики данных (0.5 — за «не обучается» и opt-out; «обучается» и неуказанная политика дают 0.15) + источник (0.5) − штрафы за новый/непроверенный статус и обязательную карту.

## Как обновить данные

```powershell
node update.js
```

`update.js` берёт реестр по адресу `https://mvalentsev.github.io/awesome-free-ai-coding/index.json` (для локальных тестов источник можно переопределить переменной `REGISTRY_URL`). Он скачивает и валидирует JSON, заменяет `index.raw.json`, запускает `translate.js` и `build.js`, фиксирует реальные изменения в `changes.json`. Сбой перевода не отменяет обновление: неудавшиеся строки не кэшируются и повторяются при следующем запуске. При ошибке загрузки/валидации/сборки прежние входные файлы восстанавливаются.

В GitHub Actions настроен workflow `.github/workflows/update.yml`: запуск раз в день по расписанию (05:23 UTC) и вручную; он запускает `node update.js` и коммитит изменившиеся файлы. Если в репозитории задана переменная `SITE_URL`, workflow передаёт её в сборку для генерации `sitemap.xml`.

### Автообновление и публичный репозиторий

- `deploy.yml` — деплой `dist/` на Cloudflare Pages после push в `main` (и вручную из `main`). Job выполняется только в `alcatelyaev-a11y/free-apis` и только для `refs/heads/main`.
- `update.yml` — раз в сутки скачивает реестр, проверяет его, переводит изменившиеся описания, пересобирает сайт, коммитит только при реальных изменениях и затем деплоит. Выполняется только в основном репозитории из `main`.
- `health.yml` — раз в час запускает проверки доступности из `health.config.json` (по умолчанию все провайдеры выключены), сохраняет историю и сводку в ветку `health-history` и деплоит сайт только при появлении новых замеров. Выполняется только в основном репозитории из `main`.
- Ни один workflow не использует `pull_request_target`; секреты передаются только в шаги проверок и деплоя и не выводятся в лог. Права минимальные: `deploy.yml` — `contents: read`, `update.yml` и `health.yml` — `contents: write` (нужны для push). Сторонний пакет Wrangler закреплён точной версией `wrangler@4.177.0`.
- GitHub отключает scheduled workflows в публичных репозиториях после 60 дней без активности. `update.yml` коммитит только при реальных изменениях реестра, поэтому при долгом затишье расписание может отключиться. Чтобы поддерживать его: периодически запускайте workflow вручную (Actions → Update free AI API registry → Run workflow), при необходимости делайте обычный коммит (например, при обновлении реестра или документации) либо включите расписание заново в разделе Actions. Автоматический служебный коммит «для активности» в проект не добавлен.

### Сообщить об ошибке

Если лимиты, модели или ссылка устарели, создайте Issue в репозитории (шаблон «Устаревшие данные / Stale data») и укажите сервис, поле и актуальный источник. Для сообщений об уязвимостях используйте приватный механизм GitHub: **Security → Report a vulnerability** (см. `SECURITY.md`); не публикуйте детали уязвимости в открытых Issues.

## Проверки доступности (check.js)

`node check.js` читает `health.config.json`, берёт ключи только из переменных окружения, указанных в `key_env`, и отправляет минимальный запрос `POST <base_url>/chat/completions` с `max_tokens: 1`. Без ключа или при `enabled: false` провайдер пропускается и в историю не пишется. Запуск: `node check.js` (Node 22 и 26; CommonJS, без `package.json`).

- **Результаты**: `ok` (2xx), `rate_limited` (429), `auth_error` (только 401/403), `request_error` (остальные 4xx, кроме 429: 400/404/422 и т.п.), `server_error` (5xx), `timeout`. При таймауте или 5xx делается один повтор; если повтор успешен, запись получает `retried: true`, а в сводке есть `firstTrySuccessPercent` — доля успехов с первой попытки.
- **Что не считается недоступностью**: `rate_limited`, `auth_error` и `request_error` записываются в историю и считаются отдельно (`resultCounts`, `lastResult`), но исключаются из знаменателя аптайма. Аптайм = `ok / (ok + server_error + timeout)`.
- **Хранение**: сырые записи (`ts`, `providerId`, `result`, `status`, `latencyMs`, `retried`) — в `health/history.json` (`HEALTH_HISTORY_DIR`), записи старше 30 дней удаляются при каждом запуске. Ключ и тела ответов не сохраняются и не логируются. Сводка — в `health.summary.json` (`HEALTH_SUMMARY`; `build.js` также ищет `health/summary.json`), её читает `build.js`. `health.summary.json` в `.gitignore` и в основную ветку не коммитится.
- **Показ**: в каталоге — KPI-блок (последняя проверка, число замеров, аптайм или «мало данных», успех с первой попытки, медианная задержка, ошибки запроса, «замер из одной точки»), в модалке сервиса — краткая строка; на странице `p/<id>.html` — блок «Доступность · Availability» с переключателем RU/EN. Пока замеров нет (`totalChecks = 0`), KPI и блок доступности не выводятся. При менее 24 засчитанных замеров за 30 дней вместо процента аптайма показывается «мало данных». Данные не влияют на рейтинг и порядок сортировки.
- **Хранение в Actions**: ветка `health-history` содержит `history.json` и `summary.json`; основная ветка не пополняется hourly-коммитами. Workflow `.github/workflows/health.yml` запускается каждый час (`cron: '0 * * * *'`) и вручную, `permissions: contents: write`: восстанавливает историю и сводку из `health-history` до проверки, сохраняет обновлённые файлы туда же, затем заново читает свежую сводку из ветки. Если в запуске появились новые замеры, выполняется тест, сборка `dist/` и деплой на Cloudflare Pages; если замеров не было — деплой пропускается. Обычная сборка `update.yml` перед `node update.js` также восстанавливает последнюю сводку из `health-history`; локально можно выполнить `git fetch origin health-history && git show FETCH_HEAD:summary.json > health.summary.json`.
- **Правила провайдеров** (проверено 24.12.2026; ясного разрешения на автоматические проверки доступности не найдено, поэтому все провайдеры в `health.config.json` выключены):
  - OpenRouter — [Terms of Service](https://openrouter.ai/terms), [Rate limits](https://openrouter.ai/docs/api_reference/limits).
  - Groq — [Acceptable Use & Responsible AI Policy](https://console.groq.com/docs/legal/ai-policy), [Services Agreement](https://console.groq.com/docs/legal/services-agreement).
  - Google AI Studio / Gemini API — [Google APIs Terms of Service](https://developers.google.com/terms), [Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms).
  - Чтобы включить провайдера, получите ясное подтверждение в его правилах, поставьте `enabled: true` и добавьте секрет с именем из `key_env` в GitHub Actions.

## Дайджест (digest.js)

`node digest.js` читает `changes.json` и пишет `drafts/digest-YYYY-MM-DD.md` (только файл, ничего не отправляет). В окно попадают записи за 7 календарных дней включительно (`FREEAPIS_NOW` фиксирует дату для тестов, `FREEAPIS_CHANGES` и `FREEAPIS_DRAFTS_DIR` переопределяют пути).

- Разделы: лимиты сервисов, новые сервисы, пропавшие сервисы, изменения моделей.
- Направление лимита: «урезали» или «подняли» пишется только если в старом и новом тексте лимит начинается с числа и оставшаяся единица/период совпадают. Иначе — «изменился» с точными строками «было» и «стало».
- Если изменений за 7 дней нет, файл содержит «Изменений за 7 дней не было».
- `drafts/` добавлен в `.gitignore`, `build.js` и `sitemap.xml` его не включают.

## Сборка dist/ и деплой на Cloudflare Pages

Локальная сборка: `node build-dist.js` (внутри вызывает `build.js`, затем пересоздаёт `dist/`; `SITE_URL` пробрасывается в `build.js` для `sitemap.xml`). Проверка: `node test.js`.

Деплой идёт через Wrangler из GitHub Actions:

- **Секреты репозитория**: `CLOUDFLARE_API_TOKEN` (токен с правом Cloudflare Pages: Edit) и `CLOUDFLARE_ACCOUNT_ID`.
- **Переменные репозитория**: `CLOUDFLARE_PAGES_PROJECT` (имя проекта Pages) и `SITE_URL` (например `https://<проект>.pages.dev` или свой домен).
- **Триггеры**: `deploy.yml` — после push в `main` и вручную; `update.yml` — после ежедневного обновления (явный вызов общего шага, потому что push с `GITHUB_TOKEN` не запускает другие workflow); `health.yml` — после проверки доступности, только если в запуске есть новые замеры. Общий шаг `.github/actions/deploy-cloudflare` перед сборкой всегда восстанавливает свежую сводку из `health-history`, запускает `node test.js` (при падении тестов деплой не выполняется), собирает `dist/` и выполняет `npx --yes wrangler@4.177.0 pages deploy dist --project-name "$CLOUDFLARE_PAGES_PROJECT" --branch main --commit-dirty=true`.
- **Первый запуск**: создать проект Pages с production branch `main` (Direct Upload), задать секреты и переменные; до первого деплоя проверить архив/`dist/`.

## Источники

- https://mvalentsev.github.io/awesome-free-ai-coding/ (MIT, проверка дважды в неделю)
- https://habr.com/ru/articles/1113654/ (обзор 8 API-роутеров, 27.11.2026)
