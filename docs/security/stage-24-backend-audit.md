# Этап 24.0 — аудит зависимостей backend

Исполнитель: Sonnet (backend). Только исследование: код, `package*.json`, lockfile и `node_modules` не менялись.
Сырые результаты: `docs/security/stage-24-backend/audit-prod.json`, `audit-full.json` (обезличены, это вывод `npm audit`).

## 1. Окружение

| Что | Значение |
|---|---|
| git HEAD | `d1d273d26b5a7af86a8dc7422909da36577d9e44`, ветка `mvp-baseline` |
| git status на старте | `M AGENTS.md`, `?? docs/prompts/*` (код backend чистый) |
| Node / npm локально | v25.9.0 / 11.12.1 |
| Node в Docker (builder и runner) | `node:20-alpine` |
| lockfileVersion | 3 (`package-lock.json` sha1 `76146db7…`, `package.json` sha1 `76be35b4…`) |
| Установлено | Nest common/core/platform-express/testing 10.4.22, @nestjs/config 3.3.0, express 4.22.1, body-parser 1.20.4, multer 2.0.2, qs 6.14.3, lodash 4.17.21 (у @nestjs/config), file-type 20.4.1 (у @nestjs/common), BullMQ 5.81.5, ioredis 5.11.1, Prisma 5.22.0, Baileys 6.7.24 |

Замечание: в этом аудите HEAD (`d1d273d`) уже новее, чем при этапе 23 (`097b09f`); этап 23 к этому моменту закоммичен куратором.

## 2. Выполненные команды

Из `backend/`:

```sh
npm audit --omit=dev --json > docs/security/stage-24-backend/audit-prod.json   # exit 1, stderr пуст
npm audit --json           > docs/security/stage-24-backend/audit-full.json    # exit 1, stderr пуст
```

Код 1 означает «найдены уязвимости». Registry отвечал, ошибок сети нет, статус **не BLOCKED**.
Дополнительно read-only: `npm ls`, `npm explain`, `npm view`, запросы к `api.github.com/advisories/<GHSA>` и
`api.github.com/repos/nestjs/config/releases`. Ничего не устанавливалось, `npm audit fix` / `update` не запускались.

Точные количества:

| Набор | info | low | moderate | high | critical | всего |
|---|---|---|---|---|---|---|
| `--omit=dev` (production) | 0 | 0 | 5 | 4 | 0 | **9** |
| полный | 0 | 11 | 11 | 8 | 0 | **30** |

Число 9 (5 moderate + 4 high) из задания подтверждено. Это число пакетов в графе, а не число advisory
(см. ниже: у multer их 9, у lodash 3, у qs 4).

## 3. Production

### 3.1. Главный вывод

**Версия 10.4.22 — последняя в ветке Nest 10** (проверено `npm view @nestjs/<pkg>@10`). Все три пакета `@nestjs/common`,
`core`, `platform-express` остаются в уязвимых диапазонах audit, и внутри Nest 10 исправления нет. Реестр предлагает только
Nest 12 (`latest` = 12.3.2) и 11.x (`legacy` = 11.2.8). Транзитивные пакеты закреплены **точными версиями**:
`platform-express@10.4.22` требует `express 4.22.1`, `body-parser 1.20.4`, `multer 2.0.2`; `@nestjs/common@10.4.22` требует
`file-type 20.4.1`; `@nestjs/config@3.3.0` требует `lodash 4.17.21`. Поэтому `npm update` внутри semver ничего не исправит,
а «fixAvailable» у npm (`@nestjs/platform-express 12.3.2`, `@nestjs/config 12.0.1`) — это major-скачок всего стека,
который задание не разрешает предлагать.

### 3.2. Таблица

Использование в коде проверено поиском по `src/` (`grep`): нет `FileInterceptor`/`UploadedFile`/`multer`/`ParseFilePipe`/
`FileTypeValidator`/`@Sse`/`lodash`/`qs`/`.stringify` из qs. Есть только `app.useBodyParser('json'|'urlencoded', { limit: '2mb',
extended: true })` в `src/main.ts:26-27`.

| Пакет (установлено) | Путь | Advisory | Уязвимый диапазон → исправлено | Тип | Что нужно для эксплуатации / где используется | Вывод |
|---|---|---|---|---|---|---|
| **body-parser 1.20.4** (high) | root → @nestjs/platform-express → body-parser | [GHSA-27r3-jxmh-p828](https://github.com/advisories/GHSA-27r3-jxmh-p828) / CVE-2026-111181 | `<1.20.9` → **1.20.9** (также 2.4.0) | patch в 1.x; для Nest 10 нужен override | Один запрос с `Content-Encoding: gzip`: валидный фрейм + лишние байты → необработанное исключение, процесс падает. Без авторизации и маршрута, парсинг идёт до роутинга. Приложение использует JSON-парсер с опциями по умолчанию (`inflate` включён) | **ПРИМЕНИМО** (DoS всего процесса, анонимно). Смягчает `restart: unless-stopped` в compose, но падение и потеря WhatsApp-сессии на время рестарта реальны |
| body-parser 1.20.4 | то же | [GHSA-v422-hmwv-36x6](https://github.com/advisories/GHSA-v422-hmwv-36x6) low | `<1.20.6` → 1.20.6 (текущая 1.20.4 попадает) | patch | Нужен *невалидный* `limit`, который отключает проверку размера. В `main.ts` `limit: '2mb'` корректный | **Вероятно неприменимо** |
| **multer 2.0.2** (high, 9 advisory: GHSA-xf7r-hgr6-v32p, -v52c-386h-88mc, -5528-5vmv-3xc2, -72gw-mp4g-v24j, -3p4h-7m6x-2hcm, -wc9g-mqfw-jrwm, -qvfw-j98x-7q72, -535w-7cp7-47q4, -q7qp-rjg7-q26m) | root → @nestjs/platform-express → multer | см. [GHSA-q7qp-rjg7-q26m](https://github.com/advisories/GHSA-q7qp-rjg7-q26m): `>=2.0.0 <2.5.0` → **2.5.0** (самая высокая из нужных) | minor в 2.x; override | Нужны multipart-эндпоинты. В коде нет ни `FileInterceptor`, ни `MulterModule`, ни `@UploadedFile`; multer лишь лежит в дереве как зависимость platform-express | **Вероятно неприменимо** (код multer не вызывается). Ограничение: проверено поиском по `src/`, динамическое подключение не исключено, но в коде его нет |
| **@nestjs/core 10.4.22** (moderate) | root | [GHSA-36xv-jgw5-4q75](https://github.com/advisories/GHSA-36xv-jgw5-4q75) / CVE-2026-35515 | `<=11.1.17` → **11.1.18** | **major** (Nest 11) | `SseStream` вставляет `type`/`id` без экранирования переводов строки; нужно `@Sse` и данные от пользователя в этих полях. `@Sse`/`text/event-stream` в коде нет | **Неприменимо** (функция не используется) |
| **@nestjs/common 10.4.22** (moderate, через file-type) | root | см. строку file-type | — | — | — | см. ниже |
| **file-type 20.4.1** (moderate) | root → @nestjs/common → file-type | [GHSA-5v7r-6r5c-r473](https://github.com/advisories/GHSA-5v7r-6r5c-r473) (ASF, бесконечный цикл, `>=13 <21.3.1`), [GHSA-j47w-4g3g-c36v](https://github.com/advisories/GHSA-j47w-4g3g-c36v) (ZIP-бомба, `>=20 <=21.3.1`) | → **21.3.2** и выше | major (20→21) и закреплён Nest | Нужен разбор недоверенного файла. Nest использует file-type только в `FileTypeValidator`/`ParseFilePipe`, их в коде нет | **Вероятно неприменимо** |
| file-type 21.3.4 (Baileys → music-metadata) | root → @whiskeysockets/baileys → music-metadata → file-type | — | 21.3.4 ≥ 21.3.2 | — | — | **Не уязвим** (эта копия уже исправлена; audit её не флагует) |
| **lodash 4.17.21** (high, 3 advisory) | root → @nestjs/config → lodash (вложенная копия, закреплена) | [GHSA-r5fr-rjxr-66jc](https://github.com/advisories/GHSA-r5fr-rjxr-66jc) (`_.template`), [GHSA-f23m-r3pf-42rh](https://github.com/advisories/GHSA-f23m-r3pf-42rh), [GHSA-xxjr-mmjv-4gpg](https://github.com/advisories/GHSA-xxjr-mmjv-4gpg) (`_.unset`/`_.omit`) | `<=4.17.23` → **4.18.0** (в dev-дереве уже 4.18.1) | patch/minor; override или @nestjs/config 4.0.3+ | Нужен вызов `_.template` с ключами `imports` из недоверенного ввода или `_.unset`/`_.omit` с путём из ввода. @nestjs/config использует lodash для доступа к собственной конфигурации (`get`/`set`), в приложении lodash не вызывается | **Вероятно неприменимо** (вход от пользователя до этих функций не доходит) |
| **qs 6.14.3** (moderate, 4 advisory) | root → @nestjs/platform-express → body-parser → qs; express → qs | [GHSA-4mjr-xmp4-gh2g](https://github.com/advisories/GHSA-4mjr-xmp4-gh2g), [GHSA-x5fp-wj9c-mxmx](https://github.com/advisories/GHSA-x5fp-wj9c-mxmx), [GHSA-6pq8-jhm2-2vcw](https://github.com/advisories/GHSA-6pq8-jhm2-2vcw), [GHSA-q8mj-m7cp-5q26](https://github.com/advisories/GHSA-q8mj-m7cp-5q26) | → **6.16.1** (самая высокая из нужных; 6.17.1 — latest) | patch/minor; express 4.22.3 и body-parser 1.20.9 сами требуют `~6.16.0` | Три из четырёх про `qs.stringify` (приложение его не вызывает); x5fp требует опцию `comma: true`, у Express/body-parser её нет | **Вероятно неприменимо**; закроется заодно с body-parser |
| **@nestjs/config 3.3.0** (moderate, через lodash) | root | см. lodash | `1.1.6 - 4.0.2` → 4.0.3 (lodash 4.17.23), **4.0.4** (lodash 4.18.1) | **major** (3→4) | — | см. lodash |
| **@nestjs/platform-express 10.4.22** (high, агрегирует body-parser + multer + core) | root | см. выше | см. выше | см. выше | — | Сам по себе безвреден, всё сводится к двум применимым/неприменимым пакетам выше |

Итог по production: **одна реально применимая проблема — GHSA-27r3-jxmh-p828 (body-parser)**. Остальные 8 пакетов в списке — это
уязвимый код, который приложение не вызывает (multer, file-type, `@nestjs/core` SSE, lodash `template`/`unset`, `qs.stringify`).
Оговорка: «неприменимо» установлено по поиску в `src/` и по описанию advisory, а не динамическим тестом.

## 4. Dev-only (отдельно)

В полном аудите 30 − 9 = 21 запись, которых нет в production. Источники: `@nestjs/cli@10`, `@nestjs/schematics`, `@nestjs/testing`, `jest`, `ts-jest`.

| Пакет | Серьёзность | Путь | Суть |
|---|---|---|---|
| glob 10.4.5 | high | @nestjs/cli → glob | [GHSA-5j98-mcp5-4vw2](https://github.com/advisories/GHSA-5j98-mcp5-4vw2): инъекция команд через CLI `-c/--cmd`; Nest CLI использует glob как библиотеку |
| tmp 0.0.33 | high | @nestjs/cli → inquirer → external-editor → tmp | [GHSA-ph9p-34f9-6g65](https://github.com/advisories/GHSA-ph9p-34f9-6g65) path traversal через prefix/postfix |
| picomatch 4.0.1 | high | @angular-devkit/core → picomatch | [GHSA-c2c7-rcm5-vvqj](https://github.com/advisories/GHSA-c2c7-rcm5-vvqj) ReDoS в extglob |
| ajv 8.12.0 | moderate | @angular-devkit/core → ajv | [GHSA-2g4f-4pwh-qvx6](https://github.com/advisories/GHSA-2g4f-4pwh-qvx6) ReDoS при опции `$data` |
| webpack 5.97.1 | low | @nestjs/cli → webpack | buildHttp `allowedUris` (GHSA-8fgc-7cc6-rx7x, GHSA-38r7-794h-5758), нужен плагин HttpUriPlugin |
| deepmerge, jest-*, ts-jest, inquirer, external-editor, fork-ts-checker | low | jest / nest cli | прототипное загрязнение, производные записи; «fix: jest 25.1.0 / ts-jest 25.5.1» в JSON — артефакт npm (понижение), не рекомендация |
| @angular-devkit/*, @nestjs/schematics, @nestjs/testing | moderate | dev | производные от ajv/picomatch/@nestjs/core |

Риск для сборки/CI: **низкий**. В runner-образе стоит `npm ci --omit=dev` (`backend/Dockerfile:27`), то есть dev-пакеты в рабочий
контейнер не попадают; они есть только в builder-стадии и на машинах разработчиков/CI, где обрабатывается собственный
исходный код проекта. Пути эксплуатации (ввод недоверенных glob/шаблонов, внешний редактор, `buildHttp` webpack) в сборке
этого проекта не задействованы. Исправление в `@nestjs/cli@12.0.11` (major, `engines >= 20.11`) задание не требует; отложить.

## 5. Совместимость кандидатов (по `npm view`)

Проверялась только заявленная совместимость пакетов, а не реальная работа приложения.

| Кандидат | Что проверено | Замечания |
|---|---|---|
| `body-parser@1.20.9` | `engines.node >= 0.8`; зависимости `qs ~6.16.0`, `raw-body ~2.5.3`; версия 1.x, API тот же | в паре с `express 4.22.3` (`body-parser ~1.20.5`, `qs ~6.16.0`) |
| `express@4.22.3` | последняя 4.x; patch к установленной 4.22.1 | `platform-express@10.4.22` закрепляет `4.22.1` точно, Nest 10 с 4.22.3 официально не проверялся |
| `multer@2.5.0` | `engines.node >= 10.16`; зависимости `busboy`, `type-is`, `append-field` | minor к 2.0.2; `platform-express` закрепляет `2.0.2` |
| `qs@6.16.1` | — | приходит сам с express 4.22.3 / body-parser 1.20.9 |
| `lodash@4.18.0+` | 4.18.1 latest | вариант: `@nestjs/config@4.0.4` (lodash 4.18.1, peer `@nestjs/common ^10 \|\| ^11`) |
| `@nestjs/config@4.0.4` | peer Nest 10 разрешён; тянет `dotenv 17.4.1`, `dotenv-expand 12.0.3` | **breaking 4.0.0** (release notes nestjs/config): изменён порядок чтения в `ConfigService#get` — внутренняя конфигурация теперь приоритетнее `process.env`; `ignoreEnvVars` устарел. В `app.module.ts:24` используются `isGlobal`, `envFilePath`, `expandVariables`, `validate`; `ignoreEnvVars`, `load:` нет, значит поведение, вероятно, не изменится, но это требует проверки |
| `file-type@21.3.2+` | `engines.node >= 20` (21.3.2), совпадает с node:20 | в `@nestjs/common` закреплена 20.4.1 точно, override major-версии у Nest — риск; приложение file-type не вызывает |
| Prisma 5.22.0, BullMQ 5.81.5, ioredis 5.11.1, Baileys 6.7.24 | не флагуются audit | этих обновлений не нужно; лежат вне плана |
| Node 20 | у всех кандидатов `engines` допускают 20 | `file-type 22.x` требует Node ≥ 22 (не брать) |

## 6. Предлагаемый минимальный набор

Принцип: закрыть единственную применимую проблему без смены major и без отмены `safeFetch`.

**Шаг A (обязательно) — GHSA-27r3 body-parser.** Два варианта, можно оба:
1. Зависимость: `overrides` в `backend/package.json`: `express 4.22.3` (даёт `body-parser ~1.20.5`, `qs ~6.16`) и
   `body-parser 1.20.9`. Нужен `npm install`, меняется lockfile, затем пересборка образа. Это отход от точных версий,
   закреплённых Nest 10.4.22 (patch-уровень, но Nest этой связки не тестировал).
2. Код без обновления: в `src/main.ts:26-27` добавить `inflate: false` в оба `useBodyParser`. Согласно описанию advisory
   это отвергает сжатые запросы до создания потока распаковки. Браузерный фронтенд и вызовы вебхуков не шлют gzip-тела
   в приложение; это нужно подтвердить логами/поиском, прежде чем включать. Правка кода backend, поэтому вне этого подэтапа.

**Шаг B (желательно, в том же lockfile) — до безопасных версий без смены major:** `multer 2.5.0`, `lodash 4.18.1`
(через `overrides`). Применимой угрозы нет, но это закрывает 9 + 3 записей в `npm audit` и снимает шум.
Либо `@nestjs/config 4.0.4` вместо override lodash, если куратор готов проверить смену порядка чтения конфига.

**Шаг C (не делать сейчас):** Nest 11/12 (закрывает `@nestjs/core` SSE и `file-type`), `@nestjs/cli@12`. Это отдельный этап с
разбором breaking changes, Prisma/Baileys/BullMQ-совместимости и полным регрессом.

### Проверки после применения (для исполнителя следующего подэтапа)

1. `npx --no-install tsc --noEmit --incremental false` и `npx --no-install jest --runInBand` (сейчас 295/295 после этапа 23).
2. `npm run build`; сборка образа по одному (2 ГБ памяти на сервере), `npm ci --omit=dev` в runner.
3. `npm ls body-parser express qs multer lodash --all`: убедиться, что нет дубликатов старых версий; затем `npm audit --omit=dev`.
4. Регресс-проверка самой уязвимости на локальном стенде (не на проде): запрос с `Content-Encoding: gzip`, один валидный фрейм + мусор в конце;
   до исправления процесс падает, после — отдаёт ошибку 4xx. Важно: проверять не `jest`-моком.
5. Парсинг: `POST /api/auth/login` обычным JSON, JSON > 2 МБ → 413, urlencoded с вложенными ключами (`extended`).
6. Этап 23: лимиты входа/регистрации и 429/503 работают как раньше (тесты `auth-rate-limit.spec.ts`).
7. На стенде с Redis: восстановление сессии Baileys после перезапуска, режим LIVE, SSRF-защита `safeFetch`
   (адреса из `SSRF_BLOCKED_IPS` блокируются, внешний адрес проходит).
8. Если выбран `@nestjs/config 4.x`: сравнить значения `ConfigService.get()` для ключей `.env` до и после.

## 7. Что нельзя исправить совместимым обновлением

- `@nestjs/core` GHSA-36xv-jgw5-4q75 (SSE): исправление только в Nest 11.1.18+ (major). Риск остаётся, но функции в приложении нет.
- `file-type` в `@nestjs/common`: исправление только в file-type 21.3.2+ (major), Nest 10 закрепил 20.4.1. Риск остаётся, `FileTypeValidator` не используется.
- После overrides из шага A/B `npm audit` перестанет находить multer, body-parser, qs, lodash (и, вероятно, `platform-express`, который флагуется только через них), но `@nestjs/core` (собственный advisory SSE) и `@nestjs/common` (через file-type) останутся в отчёте, пока проект на Nest 10. Это ожидаемый остаток, а не ошибка. Вывод сделан по структуре audit-JSON, фактический прогон после overrides не выполнялся.
- Все dev-only записи вокруг `@nestjs/cli@10`: чистятся только `@nestjs/cli@12` (major).

## 8. Что осталось неизвестным

- Достижимость multer/file-type/lodash определена поиском по `src/` и описанием advisory. Динамические импорты, внешние
  плагины и код, который не лежит в `src/`, не проверялись.
- Совместимость `express 4.22.3` / `body-parser 1.20.9` / `multer 2.5.0` с `@nestjs/platform-express@10.4.22` подтверждена
  только по `engines` и semver; запуск не выполнялся.
- Не проверено, шлёт ли какой-либо клиент (фронтенд, внешние вызовы) тела запросов со сжатием; от этого зависит безопасность `inflate: false`.
- Не проверено, как поведёт себя `@nestjs/config 4.x` на реальном `.env` прода.
- Поведение процесса при падении (время рестарта контейнера, потеря QR/сессии WhatsApp) не измерялось.
- Данные advisory получены 2026-10-30 из GitHub Advisory Database и `npm audit`; база меняется.

## 9. Финальная сверка

`git status --short -- backend` пуст; `shasum` у `backend/package.json` и `backend/package-lock.json` совпадает с значениями из раздела 1. Созданы только `docs/security/stage-24-backend-audit.md` и `docs/security/stage-24-backend/{audit-prod,audit-full}.json`.
