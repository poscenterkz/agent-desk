# Этап 24 — выкладка security-обновлений, 2026-10-30

## Результат

- Прод: https://aibot.poscenter.kz.
- Ветка mvp-baseline, коммит приложения a009e1e8066cb6020d438da3089e8b42d2a77cba.
- Backend/frontend healthy, оба RestartCount=0 на заключительной проверке.
- GitHub обновлён через настроенный HTTPS remote; VPS получил исходники через SSH deploy key.
- Образы собраны локально в Colima (Linux x86_64, node:20-alpine), переданы gzip-потоком через SSH docker load.
  Сборка на VPS не выполнялась из-за ограниченного свободного диска.
- Обновлены только backend/frontend; .env, Caddy, PostgreSQL/Redis и соседние приложения не менялись.

## Бэкапы и откат

- Первый дамп перед подготовкой: ~/agentdesk-pre-stage24-20261030-092522.sql.gz, 274168 байт.
- Новый дамп непосредственно перед переключением: ~/agentdesk-pre-stage24-20261030-104605.sql.gz, 207331 байт.
- Оба созданы с pipefail, umask 077, проверены gzip -t, права 600. Восстановление дампов не тестировалось.
- На VPS сохранены предыдущие работающие образы:
  - agentdesk-backend:pre-stage24-20261030;
  - agentdesk-frontend:pre-stage24-20261030.
- Новые образы на VPS сохранены под stage24-a009e1e и latest.
  При необходимости отката можно вернуть latest на сохранённые pre-stage24 теги и выполнить
  compose up --no-build --no-deps только для backend/frontend. Откат в этой выкладке не потребовался.

## Образы и версии

Проверены совпадение Image ID после передачи и label org.opencontainers.image.revision с коммитом приложения.

| Сервис | Image ID | Платформа |
|---|---|---|
| backend | b90126c0157fefc2906c86511f13c774bf2cda67387359cfacfcc9d9d273dcc8 | linux/amd64 |
| frontend | 4bec93e0ed5d0c7cacd88b8e68ed19738f3466a2f56b635938477c01748879db | linux/amd64 |

В работающем backend подтверждены express 4.22.3, body-parser 1.20.9, qs 6.16.2,
multer 2.5.0, @nestjs/config 3.3.0 и его lodash 4.18.1; Prisma остаётся 5.22.0.
Во frontend подтверждены Next 15.5.28, standalone и images.unoptimized=true.
Перед отправкой frontend-образа также проверен React 18.3.1.

## Сложности при подготовке

1. На VPS было около 2.8 ГБ, поэтому вместо сборочного кэша на сервере выбрана локальная сборка.
2. Backend собрался, но frontend остановился с I/O error containerd: на Mac осталось около 21 МБ.
   Прод продолжал работать на этапе 23 и не переключался на непроверенные образы.
3. После разрешения пользователя удалены ровно четыре временные копии стендов этапа 24:
   frontend isolated, backend, backend-old и backend-node20. Проверялись конкретные пути и отсутствие .env.
   Исходники репозитория, журналы, отчёты, чужие файлы и Docker-ресурсы не удалялись.
4. Освободилось около 4.1 ГБ. Colima находился в Stopped; выполнен colima start --runtime docker,
   без удаления или сброса профиля. После запуска backend-образ проверен запуском без сети.
5. Frontend успешно пересобран с production build на Next 15.5.28.
6. Образы переданы без промежуточного tar на дисках Mac/VPS. Перед переключением сделан свежий дамп.
7. Выполнен compose up -d --no-build --no-deps --wait для backend/frontend с двумя compose-файлами.
   Оба стали healthy с первого запуска, перезапусков не было.
8. После успешной доставки удалены только собственные локальные итоговые теги stage24-a009e1e
   и их неиспользуемые родительские слои, которые Docker удаляет при image rm. Общий prune не выполнялся.
   Итоговые образы и rollback-теги на VPS сохранены.

## Проверки после переключения

| URL/проверка | Результат |
|---|---|
| https://aibot.poscenter.kz/ | 200 |
| https://aibot.poscenter.kz/login | 200 |
| https://aibot.poscenter.kz/api/health | 200, status=ok, db=true, redis=true |
| https://aibot.poscenter.kz/_next/image | 404 — optimizer отключён |
| login с заведомо несуществующим аккаунтом | 401 |
| https://timetrack.kz | 200 |
| https://t-skills.kz | 200 |
| https://carwash.poscenter.kz | 200 |
| Prisma migrate deploy | No pending migrations to apply |
| ИИ | LIVE mode, tenant-provided credentials |
| WhatsApp | Baileys connected successfully |

HTTPS проверялся без отключения проверки сертификата. Настоящие пароли и токены не использовались.
WhatsApp-сообщения и реальные LLM-вызовы при проверке выкладки не отправлялись.

## Аудит и ограничения

- Принятые локальные проверки: backend 302/302 теста, tsc/build; frontend 7/7 регрессий и production build.
- Frontend audit=0 в принятом графе; backend production audit — 4 moderate, без high/critical.
  Полный backend audit с dev-зависимостями сохраняет 4 high. Они не объявляются исправленными.
- Эксплойт старого body-parser не воспроизведён; обновление основано на upstream advisory,
  HTTP-тесты — smoke/robustness, не доказанная CVE-регрессия.
- Браузерная приёмка обновлённого Next проведена до выкладки на изолированном standalone с моками API.
  Реальная успешная авторизация пользователя и повтор всех браузерных сценариев на проде не выполнялись.
- Сценарий browser-unmount BLOCKED, реальный background throttling PARTIAL, screen reader не использовался.
- После загрузки образов на VPS осталось около 2.0 ГБ (95% занято); на Mac тоже мало свободного места.
  Общая очистка, удаление чужих образов/кэша/данных не выполнялись и требуют отдельного согласования.
