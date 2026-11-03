# Этап 34 — выбор Node LTS и минимальный CI plan (только исследование)

## 0. Среда и границы
- Дата доступа к источникам: **2026-11-03**. Ветка `mvp-baseline`, HEAD `bd10b02`, дерево **dirty** (43 строки `git status --short`,
  включая файл этого отчёта; backend/ops, тесты 25/26, frontend-регрессии — untracked).
- Выполнено: чтение файлов, чтение lockfiles Node-скриптом, `npm view` (метаданные registry, без загрузки пакетов), WebFetch официальных страниц.
- Не выполнялось: установки, сборки, контейнеры, tsc/Jest (цитируются результаты этапа 33: Node 25.9.0, tsc exit 0, Jest 22/22, 476/476 —
  это прежний результат, не новый), CI, VPS. Совместимость Node 22/24 **практически не проверялась**.

## 1. Расписание Node.js (источник: https://raw.githubusercontent.com/nodejs/Release/main/schedule.json, доступ 2026-11-03)
| Ветка | Active LTS с | Maintenance с | EOL | Статус на 2026-11-03 |
|---|---|---|---|---|
| 20 | 2023-10-24 | 2024-10-22 | **2026-04-30** | **EOL уже наступил**. Dockerfile используют именно её. |
| 22 | 2024-10-29 | 2025-10-21 | 2027-04-30 | Maintenance LTS; осталось ~6 месяцев |
| 24 | 2025-10-28 | 2026-10-20 | 2028-04-30 | Maintenance LTS (перешла 2026-10-20); ~17 месяцев |
| 26 | 2026-10-28 | 2027-10-20 | 2029-04-30 | Active LTS с 6 дней назад (вне сравнения задания; см. §6) |
| 25 | — | 2026-04-01 | 2026-06-01 | EOL, нечётная; прежние результаты этапа 33 получены на ней |

Последние релизы по https://nodejs.org/dist/index.json: v22.23.4 (2026-10-20), v24.22.2 (2026-10-27), v26.13.0 (2026-10-28).
Вывод: Node 20 — не целевая (EOL), годится только как помеченный исторический comparator. Node 22 даёт запас лишь до 2027-04-30
(для проекта с обновлениями это короткий мост). Node 24 даёт самый длинный запас из двух сравниваемых.

## 2. Точные версии из lockfiles (оба lockfileVersion 3; `backend/package-lock.json`, `frontend/package-lock.json`)
| Пакет | backend | frontend | engines (lockfile) |
|---|---|---|---|
| @nestjs/core / common / platform-express | 10.4.22 | — | нет engines; peer: rxjs ^7.1, reflect-metadata ^0.1.12\|\|^0.2 |
| @nestjs/jwt / config | 10.2.0 / 3.3.0 | — | нет |
| prisma / @prisma/client / @prisma/engines | 5.22.0 | — | `>=16.13` |
| @whiskeysockets/baileys | 6.7.24 | — | `>=20.0.0` (peer: sharp `*`, jimp, audio-decode, link-preview-js) |
| next | — | 15.5.28 | `^18.18.0 \|\| ^19.8.0 \|\| >=20.0.0` |
| react / react-dom | — | 18.3.1 | react `>=0.10.0` |
| sharp | 0.35.5 (+ @img/sharp-libvips-linuxmusl-x64 1.3.4, optional) | 0.35.5 (optional) | `>=20.9.0` |
| bcryptjs | 2.4.3 | — | нет (чистый JS) |
| typescript | 5.9.3 | 5.9.3 | `>=14.17` |
| jest / ts-jest / ts-node | 29.7.0 / 29.4.15 / 10.9.2 | — | jest `^14.15||^16.10||>=18`; ts-jest `...||>=20` |
| bullmq / ioredis | 5.81.5 / 5.11.1 | — | `>=12.22.0` |
| @types/node | 22.20.5 | 22.20.5 | типы только Node 22 API |
| tailwindcss | — | 3.4.19 | `>=14` |
| eslint / prettier | нет в lockfile | нет в lockfile | — |

## 3. Support matrix: три разных уровня
Уровни: **A** engines разрешает; **B** официально заявлено поставщиком; **C** реально протестировано (в этом проекте).

| Компонент | Node 22 | Node 24 | Источник / оговорка |
|---|---|---|---|
| Prisma 5.22.0 | A: да (`>=16.13`). B: **NOT VERIFIED** — официальной страницы поддержки именно для Prisma 5 найти не удалось (v5-документ вернул 404). C: нет | A: да. B: NOT VERIFIED. C: нет | `npm view prisma@5.22.0 engines` → `>=16.13`. Верхней границы нет → это не доказательство. Текущая страница https://www.prisma.io/docs/orm/reference/system-requirements описывает v7 (`^20.19 \|\| ^22.12 \|\| ^24`) и сообщает, что Prisma тестирует Active и Maintenance LTS; для v5 это не гарантия. |
| NestJS 10.4.22 | A: engines нет. B: на nestjs.com требований к Node не найдено. C: нет | то же | Нет верхней границы и нет заявления → NOT VERIFIED. Локально код запускался на Node 25.9.0 (этап 33) — это косвенный, не нормативный сигнал. |
| Baileys 6.7.24 | A: да (`>=20`). B/C: нет | A: да. B/C: нет | Только engines. Рантайм живого WhatsApp не проверялся. |
| Next 15.5.28 | A: да. B: engines Next явно допускает `>=20` | A: да | engines; сборка на 22/24 не проверялась. |
| sharp 0.35.5 | A: да (`>=20.9.0`). B: https://sharp.pixelplumbing.com/install — Node-API v9, prebuilt для linux-x64 musl `>=1.2.5` и glibc `>=2.28`, нужен SSE4.2. C: нет | то же | Для Alpine нужна проверка версии musl в выбранном образе (§4). |
| bcryptjs 2.4.3 | чистый JS, риск мал. C: тесты этапа 33 (Node 25) | то же | — |
| TypeScript 5.9.3 / Jest 29.7 / ts-jest 29.4.15 | A: да. C: только Node 25.9.0 (этап 33) | A: да | — |
| Prisma 5 + OpenSSL/Alpine | Prisma (страница system-requirements): OpenSSL 1.0.x/1.1.x/3.x, musl 1.2.x, Alpine с OpenSSL 1.1.x/3.x. Относится к текущей документации; для 5.22 — NOT VERIFIED | то же | Dockerfile уже ставит `openssl` в runner (`backend/Dockerfile:21-22`); `binaryTargets` в schema не задан (`grep` по schema.prisma — совпадений нет). |

Блокировка обеих веток Prisma/Nest **не доказана**: источника, запрещающего Node 22/24 для этих версий, не найдено; но и положительного
официального заявления для Prisma 5 / Nest 10 на этих ветках не найдено. Решение условное.

## 4. Рекомендация
- **Основной кандидат: Node 24 (Maintenance LTS, EOL 2028-04-30)** — только после снятия неопределённости ниже.
- **Запасной: Node 22 (EOL 2027-04-30)** — как короткий мост, если на 24 найдётся несовместимость (прежде всего нативные/Prisma-engine/sharp).
- Node 20 — только исторический comparator (EOL 2026-04-30), не нормативный gate.
- Node 26 (Active LTS с 2026-10-28) в задание не входит; для текущих версий зависимостей не рассматривается, вернуться после стабилизации.
- Не объединять с обновлением Nest/Prisma major; Prisma 5→6/7 — отдельный подэтап (v7 требует `^20.19||^22.12||^24`, это иной major).

Что снимет неопределённость (изолированно, в CI/временной директории, не поверх :4000/:3002 и не на Mac с 2.7Gi диска):
1. `node:24-alpine` и `node:22-alpine` (в виде digest-закреплённых образов): `node -v`, `apk info openssl`, версия musl (`ldd --version`).
2. `npm ci` по существующим lockfiles в каждом образе; `npx prisma generate`; `npx prisma validate` с фиктивным `DATABASE_URL`.
3. Backend: `tsc --noEmit`, `jest --runInBand`, `nest build`; запуск `node dist/src/main.js` с моками/тестовой БД до `/api/health`.
4. Frontend: `tsc`, `next build`, оба скрипта `frontend/scripts/*-regression.cjs`, запуск standalone-сервера, `/` и `/login` = 200.
5. Sharp: `node -e "require('sharp')"` в Alpine runner (оба package).
6. Baileys: импорт модуля и `docker run` без WhatsApp-соединения; реальное подключение — отдельное разрешение пользователя.

## 5. Минимальный CI plan (без workflow)
**Среда.** Ubuntu glibc runner — быстрые gates (tsc/Jest). Он **не доказывает** Alpine/musl: у Prisma другой engine-бинарь (linux-musl-openssl-3.0.x vs debian), у sharp другой prebuilt (linuxmusl vs linux). Поэтому PLT-01 не считать выполненным без отдельного Alpine image/runtime smoke.
**Матрица:** Node 24 (нормативная) и Node 22 (informational/запасная) на Ubuntu; Node 20 — по необходимости, помечена historical, не required.

**Первый узкий PR (required checks):**
1. backend: `npm ci`; `npx prisma generate` (фиктивный `DATABASE_URL`, соединение не нужно); `tsc --noEmit --incremental false`; `jest --runInBand`.
2. frontend: `npm ci`; `tsc --noEmit`; `node scripts/auth-form-regression.cjs`; `node scripts/agent-readiness-regression.cjs`.
3. Сборки (`nest build`, `next build`) — только в CI/изолированной среде, не поверх dev.

**Отдельными PR:** Alpine image build + runtime smoke (health, `prisma migrate deploy` на одноразовой БД); DB/Redis E2E (service containers); secret scan; SCA (`npm audit --omit=dev` как информирующая проверка, затем политика); image scan.
**Нужны ли реальные БД/Redis:** для 22 текущих suites — нет (все mock/локальный порт, см. этап 33 §2). Эти проверки остаются mock-only: Prisma-запросы/миграции, Redis-лимиты (Lua), BullMQ, Baileys, S3/age/pg_dump (моки), Telegram. Реальный restore и offsite — в `backend/ops/backups/integration-test.sh` (Docker, не запускался).
**Lint/format:** gate не добавлять. ESLint/Prettier не установлены (ни в package.json, ни в lockfiles, конфигов нет). В frontend есть скрипт `"lint": "next lint"` (`frontend/package.json`), но без eslint-зависимости и конфигурации — рабочим gate его считать нельзя.
**Безопасность CI:** триггеры `pull_request` (не `pull_request_target`) без привилегий; `permissions: contents: read` на уровне workflow; никаких production-секретов (`.env` не копировать; тесты не требуют ключей); actions закреплять полным commit SHA; docker-образы — по digest; fork-PR не получают секретов; кэш npm без записи из недоверенных PR.
**Branch protection:** появление YAML не равно защите; нужно включить required checks в настройках репозитория (действие пользователя) и проверить, что неудачный check блокирует merge.
**Untracked:** CI не увидит `backend/ops/`, новые тесты и frontend-скрипты, пока они не закоммичены. Тесты 25/26 и readiness-скрипт сейчас untracked, поэтому первый PR без их коммита был бы неполным.

## 6. Будущие файлы и владельцы (предложение; сейчас менять запрещено)
| Файл | Владелец |
|---|---|
| `.github/workflows/ci.yml` (новый), настройки branch protection | куратор / пользователь |
| `backend/Dockerfile` (тег Node, по результатам §4) | Sonnet (backend) — согласовать с куратором |
| `frontend/Dockerfile`, `frontend/**` (если смоук потребует правок) | Gemini |
| `backend/ops/**`, `backend/test/**` (коммит с проверкой каждого файла) | Sonnet |
| root `docker-compose*.yml`, `deploy/**`, `.nvmrc`/`engines` (если решат) | куратор |
Не коммитить всё дерево разом: пофайловый просмотр, secret scan (в первую очередь `docs/**`, `backend/test/fixtures/**`, `backend/ops/**`).

## 7. Блокеры и критерии приёмки следующего подэтапа
**Блокеры:** нет официального подтверждения Prisma 5.22/Nest 10.4 на Node 22/24; нет Alpine-прогона; дерево не закоммичено; на Mac мало диска (Docker-проверки — в CI или на VPS-независимом хосте по решению пользователя); `@types/node` 22.x не тождественен Node 24.
**Критерии приёмки (Node 24 принимается, если):** в чистой среде на `node:24-alpine` (digest) — `npm ci`, `prisma generate`, tsc, полный Jest (число suites/tests и их падения приведены дословно), оба build, оба frontend regression, backend запускается до `/api/health`, `require('sharp')` проходит; любой отказ → пробуется Node 22 с теми же шагами; если отказ в обеих, он подтверждается источником и выносится в отдельный узкий подэтап, а не в общий апгрейд.
