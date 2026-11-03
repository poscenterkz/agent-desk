# Этап 35 / 35.1 — отчёт: CI-кандидат (Node 24/22)

## Что создано (только мои файлы)
- `backend/ops/ci/ci.candidate.yml` — workflow-кандидат (не в `.github`, не активен).
- `backend/ops/ci/README.md` — SHA, ожидаемые tracked-файлы, ручная сверка, ограничения, порядок интеграции.
- `backend/ops/reports/stage-35-ci-candidate.md` — этот отчёт.
Существующие файлы не менялись. Коммитов/push/CI/npm/build/Docker/VPS не было. HEAD `bd10b02`, дерево dirty (ранее существовавшие изменения).

## Закреплённые actions
- actions/checkout v7.0.1 = `3d3c42e5aac5ba805825da76410c181273ba90b1`; actions/setup-node v7.1.0 = `949feb2413d6458794dcd2491c4babbbce0c15c1`.
  Получены 2026-11-03: `gh api releases/latest`, `git ls-remote --tags`, `gh api repos/.../commits/<tag>` (SHA совпали). Код action'ов не читался.

## Проверки
| Проверка | Статус |
|---|---|
| YAML-разбор PyYAML 6.0.3 (имеющийся локально) | PASS: корректный YAML, jobs `backend`(9 шагов) и `frontend`(8 шагов). Не проверка схемы GitHub Actions. |
| actionlint / yamllint | NOT RUN: не установлены, установка запрещена. Схема workflow НЕ валидирована. |
| grep на `continue-on-error`, `|| true`, `pull_request_target`, `secrets.` | совпадений нет |
| Запуск workflow, npm ci, tsc, Jest, build на Node 24/22 | NOT RUN. Совместимость Node 24/22 не проверена. Результаты этапа 33 (Node 25.9.0) не относятся к ним. |
| Чтение кода frontend build | `lib/api.ts` — единственный fetch, вызывается из клиента; build-время сеть для шрифтов/SWC не подтверждена (NOT VERIFIED). |

## Замечания
- Три строки в YAML длиннее 120 символов (комментарии/DATABASE_URL); правило ≤120 относится к frontend-коду.
- `nest build` собирает и `backend/ops`/`scripts` (видно по `backend/dist/ops`), поэтому untracked ops-файлы влияют на build.
- Ограничение порядка: frontend `tsc` до build не видит `.next/types`; backend build после тестов.
- Не покрыто: secret scan, SCA, Alpine, DB/Redis E2E, branch protection, lint/format.

## Этап 35.1 — правки по замечаниям куратора (новые изменения)
Изменены только `ci/ci.candidate.yml`, `ci/README.md` и этот отчёт.
1. Триггеры: добавлен `push` с `branches: [mvp-baseline]` (default branch — master; `workflow_dispatch` требует workflow в
   default branch). `pull_request` и `workflow_dispatch` сохранены; merge в master/смена default branch не предлагаются.
   Пояснение в YAML и README. PR не создавался.
2. Оба `actions/setup-node`: `package-manager-cache: false`.
3. README: `frontend/app/layout.tsx:2,5-12` — `next/font/google`, build ходит за Google Fonts; доступность с runner не проверена.
4. README: порядок интеграции исправлен (review+secret scan -> перенос -> коммит/push с workflow -> запуск -> приёмка логов).

Новые проверки 35.1: разбор PyYAML 6.0.3 — PASS (триггеры `push/pull_request/workflow_dispatch`, `package-manager-cache: False`
в обоих setup-node; это не проверка схемы GitHub); grep на `continue-on-error`, `|| true`, `pull_request_target`, `secrets.` — пусто.
actionlint — NOT RUN (не установлен). Исходные результаты этапа 35 (выше) не менялись. tsc/Jest не повторялись;
workflow не запускался, успешный CI не заявляется.
