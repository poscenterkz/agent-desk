# Этап 35 — минимальный исполняемый CI-кандидат

Исполнитель: Sonnet. Прочитай AGENTS.md, CLAUDE.md, отчёты 33/34.
Node 24 — основной кандидат для проверки, Node 22 — запасной; совместимость не доказана.

## Результат

Подготовь для review куратором workflow-кандидат. Не создавай активный root workflow.
Разрешены только новые файлы:
- backend/ops/ci/ci.candidate.yml
- backend/ops/ci/README.md
- backend/ops/reports/stage-35-ci-candidate.md

Нельзя менять приложение, тесты, dependencies/lockfile, Dockerfile, .github/** и другие существующие файлы.
Не запускай субагентов, коммиты/push/CI, npm install/ci, build, Docker/Colima и VPS.
Не читай секреты, не перезапускай пользовательские процессы. Не чисти диск.

## Workflow-кандидат

1. Он должен работать после переноса куратором в `.github/workflows/ci.yml`, с путями от корня repo.
   Триггеры: pull_request и workflow_dispatch; без pull_request_target, deployment и production secrets.
   permissions: contents: read; таймаут каждого job; concurrency без отмены чужих веток/PR.
2. Ubuntu runner. Независимые backend/frontend jobs, матрица Node 24 и 22.
   fail-fast: false; для диагностического сравнения не скрывать падения через continue-on-error/`|| true`.
   Оба результата видны; принятие Node 24/22 и выбор required checks — отдельное решение куратора.
3. Используй checkout/setup-node, закреплённые настоящими полными commit SHA проверенных upstream releases.
   Укажи версии и источники SHA в README. Не выдумывай SHA. Если upstream недоступен — BLOCKED.
   persist-credentials: false. Без cache на первом проходе — это исключает вопрос доверия к cache.
4. Backend:
   - npm ci по существующему lockfile, без его изменения;
   - фиктивный DATABASE_URL для generate/validate, без production адресов;
   - локальные бинарники Prisma generate/validate, tsc --noEmit --incremental false;
   - полный Jest --runInBand;
   - backend build (только когда workflow будет запущен в CI).
5. Frontend:
   - npm ci по существующему lockfile;
   - локальный tsc --noEmit --incremental false;
   - node scripts/auth-form-regression.cjs;
   - node scripts/agent-readiness-regression.cjs;
   - frontend build с отключённой telemetry.
   Проверь чтением кода, обращается ли build к API, требует ли сеть/секреты или test data.
   Не добавляй обхода обязательных проверок ради зелёного результата.
6. На первом проходе не добавляй реальные DB/Redis services: текущие suites их не требуют.
   Не выполняй migrate deploy/seed и не подключай внешний WhatsApp/LLM.
7. Выводи версии Node/npm и фактический summary тестов. Если сохраняешь отчёты, не загружай
   дерево repo/.env/node_modules и не добавляй upload action без необходимости.
8. Статические проверки и тесты должны предшествовать build: генерация .next/types во время build
   не должна неожиданно повлиять на первый tsc. Опиши ограничения такой последовательности.
9. Не добавляй фиктивный lint/format gate: инструментов нет. Secret scan/SCA, Alpine image/runtime,
   настоящие DB/Redis E2E, branch protection — следующие отдельные подэтапы, не «выполнено» этим YAML.

## README и отчёт

- Какие файлы кандидат ожидает в git (особенно untracked backend/ops, backup/monitoring tests/fixtures,
  readiness component и regression script). Не копируй и не коммить их самостоятельно.
- Точные команды для ручной сверки и список имеющихся/отсутствующих инструментов в Ubuntu.
  Проверь используемые backup shell-скриптами команды и возможные Linux/macOS различия.
  Не устанавливай aws/age/pg_dump ради mock suites без доказанной необходимости.
- Сводка ограничений: Ubuntu glibc != Alpine musl; YAML != successful CI; CI green != branch protection;
  mock-only != восстановление/живая интеграция.
- Порядок интеграции: review файлов и секретов → разрешённый коммит/push → запуск → фактические логи →
  решение по runtime → отдельный Alpine этап. Не предлагай `git add .`.
- Где возможен отказ из-за несовместимости Node, а где из-за runner/fixtures; не обещай PASS до запуска.

Проверь YAML существующим локальным parser/actionlint, только если он уже установлен.
Если инструмента нет — NOT RUN, без установки и без заявления «валидировано».
Повтори git diff --check, перечисли собственные новые файлы. Не повторяй tsc/Jest на Node 25
и не выдавай результаты 33 за испытания Node 24. В ответе приведи путь к отчёту и реальный статус проверок.
