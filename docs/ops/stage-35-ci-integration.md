# Этап 35 — интеграция диагностического CI

Дата: 2026-11-03. Пользователь разрешил проверку состава, коммит и push в mvp-baseline для запуска CI.
Выкладка на VPS, merge в master и изменение branch protection не разрешены и не выполняются.

## Состав

- `.github/workflows/ci.yml`: принятый кандидат 35.1; изменены только комментарии.
- Ранее проверенные кандидаты backup/monitoring, их тесты и fixtures; в root compose не подключены.
- Frontend readiness и исправления 27.4, login labels; readiness regression script.
- Отчёты и задания этапов 25–35.1, план завершения MVP и журнал AGENTS.md.
- Старые untracked задания этапов до 25 не включаются; пользовательские .env и сырые выгрузки не включаются.

Это фиксация исходников и диагностических проверок, НЕ заявление о готовности backup/monitoring к эксплуатации.

## Проверка перед коммитом

- Куратор прочитал workflow и изменённый frontend diff, основные backup/monitoring модули и fixtures.
- SHA checkout/setup-node подтверждены upstream tags, action.yml обоих SHA просмотрены ранее.
- YAML разобран существующим PyYAML BaseLoader; структура совпадает с кандидатом, кроме комментариев.
  Это не actionlint/GitHub schema validation: actionlint не установлен.
- `package-manager-cache: false`, `persist-credentials: false`, contents:read, push только mvp-baseline;
  нет production credentials, deploy, privilege escalation или загрузки артефактов.
- Проверены права исполнения всех девяти backup-bin mocks (755), bash syntax backup shell scripts.
- Выполнен ограниченный локальный поиск private keys, provider tokens, JWT, Telegram tokens и literal secret assignments
  в выбранных 61 файле (до добавления этого отчёта). Найденные совпадения рассмотрены: ссылки на env,
  синтетические test credentials и сообщения UI. Реальных секретов не обнаружено.
- Дополнительно программно сравнены пять достаточно длинных/различимых настроенных значений из локальных env
  с выбранными файлами: совпадений 0. Значения и имена переменных не выводились.
  Это не сканирование git history/переданного ZIP и не замена полноценного secret scanner.
  Gitleaks/TruffleHog не установлены; история утечки и необходимая ротация SEC-01 остаются отдельной задачей.
- Куратор повторил frontend tsc --noEmit --incremental false: exit 0; readiness 32/32, auth 7/7.
- Backend tsc и полный Jest повторены куратором на этапе 33: 22/22, 476/476, 117.726 с.
  С тех пор backend application/ops/test sources не менялись в рамках этих заданий.

## Ограничения

Локальные проверки выполнены на Node 25.9.0, не доказывают работу на Node 24/22.
Четыре jobs GitHub Actions должны отдельно подтвердить npm ci, проверки и build.
Frontend build загружает Manrope/JetBrains Mono через Google Fonts; сеть runner пока не проверена.
Ubuntu/glibc не подтверждает Alpine/musl, нативные движки и production runtime.
Реальные PostgreSQL/Redis/WhatsApp/LLM/offsite/restore/Telegram не проверены этим workflow.
Наличие YAML не означает включённую branch protection или пройденный CI.

Итоговые SHA/run URL/результаты запуска фиксируются после получения реальных логов, не заранее.
