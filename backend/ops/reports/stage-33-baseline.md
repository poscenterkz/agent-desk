# Этап 33 — backend baseline (проверка, без исправлений)

## 1. Контекст
- Ветка `mvp-baseline`, HEAD `bd10b0268ee4a7471da88f0cb7dbb70cc53c1b08`.
- Рабочее дерево **НЕ clean**: 42 строки `git status --short` (4 modified, остальное untracked: `backend/ops/`, новые тесты,
  фикстуры, docs/prompts, `agent-readiness-card.tsx` и др.). Результаты относятся к HEAD + этим незакоммиченным файлам.
- `git diff --check`: exit 0.
- Время: 2026-11-03 17:02 +05 (начало), прогоны ~17:03–17:08. ОС: Darwin x86_64.
- Node v25.9.0, npm 11.12.1 (Dockerfile используют Node 20 — расхождение с локальной средой).
- Диск: `df -h .` — 2.7Gi свободно, 98% занято.
- Установлены локально: TypeScript 5.9.3, Jest 29.7.0, Prisma / @prisma/client 5.22.0. `tsc`, `jest`, `prisma` в `backend/node_modules/.bin` есть.
- Побочное: `prisma --version` сообщил «Environment variables loaded from .env» (значения не читались и не выводились).
- Не выполнялось: build, npm install, docker, миграции, VPS, WhatsApp, LLM, Telegram, S3, браузер, CI.

## 2. Safety preflight тестов
- `backend/jest.config.js:1-13`: ts-jest, `testEnvironment: node`, `@whiskeysockets/baileys` подменён на `__mocks__/@whiskeysockets/baileys.js`. Setup/teardown и globalSetup нет.
- В `backend/test/*.spec.ts` нет `new PrismaClient`, `new Redis`, `createTestingModule`; Prisma/Redis — объектные моки (например `health.spec.ts:8-17`).
- `backups.spec.ts:2-5,13-14,37`: pg_dump/psql/aws/age/df/timeout — моки из `test/fixtures/backup-bin`; хост БД `db.test.invalid`, S3 — каталог.
- `monitoring.spec.ts:2,38,203-211`: fetch/Telegram/БД замоканы.
- `stage22.spec.ts:47,69-72`: сервер на `127.0.0.1:0`, `dns.lookup` замокан.
- `body-parser.spec.ts:20` + `fixtures/body-parser-server.ts:29`: дочерний Nest на `127.0.0.1:0`, без БД/Redis.
- Вывод: изоляция достаточна, полный прогон безопасен; BLOCKED не требуется. Исключений нет. Побочный эффект: временные каталоги и локальные порты 127.0.0.1 (динамические), :4000/:3002 не затрагивались.

## 3. Команды
| Команда (из `backend/`) | Exit | Длительность | Итог |
|---|---|---|---|
| `./node_modules/.bin/tsc --noEmit --incremental false` | 0 | 12 с | ошибок нет (tsconfig без `include` — покрывает также `ops/` и `test/`) |
| `./node_modules/.bin/jest --runInBand` | 0 | 104 с (Jest: 102.4 с) | Suites 22/22 passed; Tests 476/476 passed; fail 0; skipped не выведено (в summary нет) |
| `./node_modules/.bin/jest --runInBand test/backups.spec.ts` (повтор) | 0 | 62 с | 1/1 suite, 68/68 tests passed |

Команды запускались раздельно, не через `&&`. Таймаута не было.

## 4. Дефекты
- Воспроизведённых: **нет**. Три FAIL `backups.spec.ts` из прежнего аудита архива в этом прогоне не воспроизвелись (полный прогон и отдельный повтор зелёные).
- Гипотеза (не проверена): прежний FAIL мог быть зависимостью от среды/времени/нагрузки (тесты используют реальные подпроцессы bash, таймауты 60 с) либо от иной версии архива. Два PASS не исключают flaky-поведение.

## 5. Inventory
- Dockerfile: `backend/Dockerfile:2,16` и `frontend/Dockerfile:2,10,23` — `node:20-alpine`.
- CI: `.github/workflows` в рабочей копии отсутствует, `git ls-files .github` пуст → tracked CI в этой ветке нет.
- `backend/ops/` (всё untracked): `backups/` (agentdesk-backup.sh, agentdesk-restore.sh, lib.sh, integration-*.sh, Dockerfile), `monitoring/` (checks, cli, config, notify, prisma-db, runner, state, telegram, types .ts). Тесты: `backend/test/backups.spec.ts`, `monitoring.spec.ts`, фикстуры `test/fixtures/{backup-bin,agentdesk-statustest.sh,monitor-lock-child.ts}`.
- `backend/ops/backups/Dockerfile:1` сам указывает, что образ не собирался на этой машине.
- Подключение кандидатов 25/26 в конфигурацию: **не подключены**. `docker-compose.prod.yml:111-126` — сервис `backup` на `postgres:16-alpine` со старым `./scripts/backup.sh`; `deploy/shared-proxy.override.yml:34-35` лишь задаёт `mem_limit: 128m`. Ссылок на `backend/ops` в compose и `backend/Dockerfile` нет. Мониторинг в compose отсутствует. О реальном VPS выводов нет.
- `git ls-files -- .env backend/.env frontend/.env` → 0 файлов (не tracked; содержимое не читалось; история/архив не проверялись).

## 6. Вывод PLT-03 / DATA-01
- Локально: **PASS** для tsc и полного Jest на текущем рабочем дереве (Node 25.9.0, не Node 20 образа).
- До clean CI baseline не хватает: коммита текущих изменений (дерево dirty); tracked CI workflow; прогона на Node 20; проверки сборки образов и контейнерного запуска ops-скриптов; подключения 25/26 в compose; реальных restore/offsite/Telegram; проверки стабильности `backups.spec.ts` на нескольких прогонах.

## 7. Следующий минимальный шаг
Зафиксировать текущее дерево коммитом (по решению пользователя) и добавить минимальный CI-workflow: `tsc --noEmit` + `jest --runInBand` на Node 20 — без смены мажорных версий. Затем отдельно повторить `backups.spec.ts` в CI несколько раз для оценки стабильности.
