# Этап 35.1 — замечания к CI-кандидату

Sonnet: прочитай AGENTS.md. Только правки трёх собственных файлов этапа 35 в backend/ops/ci
и backend/ops/reports/stage-35-ci-candidate.md. Без .github, приложения, установок, сборок,
коммитов/push, CI, VPS и перезапуска процессов.

Куратор независимо подтвердил SHA checkout/setup-node через upstream git tags и прочитал action.yml.
Каркас принят, до интеграции исправить:

1. Реальный default branch GitHub — master, рабочая ветка — mvp-baseline.
   workflow_dispatch требует наличия workflow в default branch: одного push в mvp-baseline
   недостаточно для первого ручного запуска. Не предлагай ради CI merge в master или смену default branch.
   Добавь trigger push только branches: [mvp-baseline], сохрани pull_request/workflow_dispatch.
   Объясни: разрешённый пользователем push активирует проверки без merge/деплоя;
   на других ветках первый запуск через PR. Создавать PR сейчас не разрешено.
2. В обоих setup-node явно задай package-manager-cache: false (input существует в проверенном SHA).
   Отсутствие cache input само по себе не запрещает auto-cache, если packageManager появится позже.
3. frontend/app/layout.tsx:2,5-12 использует next/font/google (Manrope и JetBrains_Mono).
   Уточни README/отчёт: build использует сетевую загрузку Google Fonts; успешность доступа
   в CI не проверена, но сам источник зависимости уже подтверждён кодом. Не меняй шрифты/приложение.
4. Исправь порядок интеграции в README: review+secret scan → перенос workflow куратором →
   согласованный пофайловый коммит/push, включающий workflow → запуск → приёмка логов.
   Не обещай, что workflow появится в удалённом repo после переноса без второго коммита/push.

Повтори YAML parsing имеющимся parser (это не schema validation) и git diff --check.
В отчёте отдельно обозначь исходные результаты этапа 35 и новые проверки 35.1.
Не повторяй TypeScript/Jest и не заявляй успешный CI до запуска.
