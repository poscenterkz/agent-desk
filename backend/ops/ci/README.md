# CI-кандидат (этап 35)

`ci.candidate.yml` — НЕ активный workflow. Куратор после review копирует его в `.github/workflows/ci.yml`.
Файл ничего не доказывает до реального запуска: YAML != успешный CI, зелёный CI != branch protection.

## Что делает
Триггеры `push` (только `mvp-baseline`), `pull_request`, `workflow_dispatch`; `permissions: contents: read`; без секретов и `pull_request_target`;
concurrency по PR/ref без отмены; таймаут 25 мин на job; `ubuntu-24.04`; матрица Node 24 и 22 (`fail-fast: false`),
падения не скрываются (`continue-on-error` и `|| true` нет). Какой Node принять и какие checks сделать required — решение куратора.

- backend: `npm ci` -> `prisma generate` -> `prisma validate` (фиктивный `DATABASE_URL` на 127.0.0.1) ->
  `tsc --noEmit --incremental false` -> `jest --runInBand` -> `npm run build` (после проверок).
- frontend: `npm ci` -> `tsc --noEmit --incremental false` -> `scripts/auth-form-regression.cjs` ->
  `scripts/agent-readiness-regression.cjs` -> `next build` (`NEXT_TELEMETRY_DISABLED=1`).
- Без cache (в обоих `setup-node` явно `package-manager-cache: false`: отсутствие input не запрещает авто-cache, если позже появится `packageManager`), без upload-artifact, без `services:` (DB/Redis), без migrate/seed, WhatsApp, LLM, lint/format.

## Триггеры и default branch
Default branch на GitHub — `master`, рабочая — `mvp-baseline`. `workflow_dispatch` доступен только для workflow,
который уже есть в default branch, поэтому одного push в `mvp-baseline` для ручного запуска мало. Merge в `master` и смена
default branch ради CI не предлагаются. Вместо этого добавлен `push` с `branches: [mvp-baseline]`: разрешённый
пользователем push, содержащий workflow, сам запустит проверки (без merge и деплоя). На других ветках первый запуск —
через PR; создавать PR сейчас не разрешено.

## Закреплённые actions (полные SHA, получены 2026-11-03 через `git ls-remote` и `gh api repos/.../commits/<tag>`)
| Action | Релиз | SHA |
|---|---|---|
| actions/checkout | v7.0.1 (последний release на дату; published 2026-07-20) | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| actions/setup-node | v7.1.0 (последний release; published 2026-10-08) | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
Источники: https://github.com/actions/checkout/releases, https://github.com/actions/setup-node/releases.
Содержимое action'ов не аудировалось. `persist-credentials: false` задан.

## Файлы, которые кандидат ожидает в git (сейчас часть untracked — CI их не увидит)
- backend: `backend/ops/**` (backups, monitoring), `backend/test/backups.spec.ts`, `backend/test/monitoring.spec.ts`,
  `backend/test/fixtures/{agentdesk-statustest.sh,backup-bin/*,monitor-lock-child.ts}`. Моки в `backup-bin` и `.sh`
  должны попасть в коммит с битом исполнения (`git ls-files -s` -> режим 100755), иначе тесты упадут из-за runner/fixtures.
- frontend: `frontend/components/agents/agent-readiness-card.tsx`, `frontend/scripts/agent-readiness-regression.cjs`;
  изменённые `login/page.tsx`, `agent-form.tsx`, `whatsapp-panel.tsx` должны быть закоммичены вместе с ними.
- Компиляция backend (`nest build`) покрывает и `ops/` (tsconfig без `include`).
Ничего не копировалось и не коммитилось исполнителем. `git add .` не использовать: пофайловый review + secret scan.

## Сверка вручную (из корня repo; на Mac не запускать установку/сборку без решения пользователя)
```sh
cd backend && npm ci && ./node_modules/.bin/prisma generate && ./node_modules/.bin/prisma validate
./node_modules/.bin/tsc --noEmit --incremental false && ./node_modules/.bin/jest --runInBand && npm run build
cd ../frontend && npm ci && ./node_modules/.bin/tsc --noEmit --incremental false
node scripts/auth-form-regression.cjs && node scripts/agent-readiness-regression.cjs && ./node_modules/.bin/next build
```
(для `prisma` нужен `DATABASE_URL` из workflow; значение фиктивное.)

## Чтение кода: build и сеть
- `frontend/lib/api.ts:70-71,97,142`: единственный `fetch`; `NEXT_PUBLIC_API_URL` не задан -> пустой base; вызовы идут из
  клиентских компонентов во время работы, а не при `next build` (в `app/**/page.tsx` только `import { api }`; полный
  анализ prerender не делался — **проверит реальный запуск**). Секреты и test data для сборки не требуются.
  `frontend/app/layout.tsx:2,5-12` использует `next/font/google` (Manrope, JetBrains_Mono): `next build` загружает Google Fonts
  по сети — зависимость подтверждена кодом. Доступ к ней с CI-runner не проверялся; при отказе build упадёт из-за сети/runner,
  а не из-за Node. Шрифты и приложение не менялись.
- `frontend/tsconfig.json:25` включает `.next/types/**`; tsc выполняется до build. Ограничение: tsc не проверяет
  типы, которые генерирует build (route types).
- backend `npm run build` = `nest build`; результат кладётся в `backend/dist` (в `.gitignore`).

## Инструменты Ubuntu и скрипты backup
- Тесты backups используют bash-скрипты и моки `pg_dump, psql, aws, age, df, gzip, mv, rm, timeout` из
  `test/fixtures/backup-bin`; настоящие aws/age/pg_dump не устанавливались и не требуются для mock-наборов.
  Наличие остальных утилит (`sha256sum`, `stat`, `awk`, `readlink`, `gzip`) на образе ubuntu-24.04 по официальному
  списку образа **NOT VERIFIED** (не проверялось). Локально: bash 3.2 (macOS); на Ubuntu bash 5.x.
- Различия Linux/macOS: `lib.sh:19-20` (`sha256sum` с запасным `shasum -a 256`), `lib.sh:83` (`stat -c %Y` с запасным
  `stat -f %m`). Первый вариант на Linux GNU stat работает; остальные различия не исследовались.
- Ubuntu (glibc) != Alpine (musl) production: Prisma-engine и sharp-prebuilt там другие. Alpine image/runtime smoke — отдельный этап.

## Ограничения и вероятные причины отказа
- Несовместимость Node: `prisma generate`/`validate` (engine), `jest`/`ts-jest`, `nest build`, `next build`, загрузка sharp.
  Официальная поддержка Prisma 5.22/Nest 10.4 на Node 22/24 не подтверждена (этап 34).
- Runner/fixtures: права исполнения моков, отсутствие утилит, часовой пояс/локаль в тестах времени, пути, непокрытые
  untracked-файлы, сетевой доступ `next build`, 60-секундные таймауты `backups.spec.ts` на медленном runner.
- Mock-only: нет реальных PostgreSQL/Redis/BullMQ, restore, offsite S3, Telegram, WhatsApp; это не восстановление и не live-интеграция.
- Вне этого YAML (отдельные подэтапы): secret scan, SCA/audit, image scan, Alpine image/runtime, DB/Redis E2E, branch protection, lint/format
  (ESLint/Prettier в проекте не установлены; `next lint` без eslint — не gate).

## Порядок интеграции
1. Review файлов и secret scan.
2. Куратор переносит workflow в `.github/workflows/ci.yml` (локально, пока не в удалённом repo).
3. Согласованный пофайловый коммит и push (пользователь), **включающий сам workflow** и нужные untracked-файлы;
   после одного лишь переноса workflow в удалённом repo не появится — нужен коммит и push. `git add .` не использовать.
4. Запуск (push в `mvp-baseline` запускает его автоматически) -> приёмка фактических логов обоих Node.
5. Решение по runtime -> отдельный Alpine-этап -> branch protection (вручную в GitHub).
