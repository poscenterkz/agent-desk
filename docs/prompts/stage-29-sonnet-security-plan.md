# Этап 29 — поддерживаемый runtime и остаточные advisories (Sonnet, только план)

Прочитай AGENTS.md и docs/security/stage-24-acceptance.md. Код/lockfile/node_modules не менять.
Не коммить, не SSH, не выкладывай, не запускай npm install/update/audit fix или крупные сборки.
Разрешены read-only registry/официальные источники и отчёт docs/security/stage-29-plan.md.

1. Повтори audit prod/full, зафиксируй версии/дату/GHSA. Поиск в src — основание статической оценки,
   не доказательство отсутствия риска. Отдельно production, builder/CI и dev-сервер.
2. Проверь официальный календарь поддержки текущего Node 20 и кандидатов актуальной LTS.
   Выбери поддерживаемую stable LTS по фактам на дату проверки, не по памяти и не просто latest.
3. Построй матрицу Node/Nest/Next/Prisma/Baileys/BullMQ/ioredis/sharp для точных версий-кандидатов.
   Учитывай musl/OpenSSL/Prisma engine и Linux amd64, а не только engines.node.
4. Предложи минимальный безопасный путь для оставшихся core-SSE/file-type и dev-only high:
   совместимые patches/overrides, затем отдельный major-upgrade, если без него нельзя.
   Не предлагай override major file-type без проверки ESM/API; не скрывай риски overrides.
5. Для Nest major перечисли breaking changes, Express/body-parser отличия,
   восстановление авторизации/cookies/trust proxy/SSRF/очередей/WhatsApp и необходимые изменения тестов.
6. План раздели на независимые подэтапы с точными версиями, рисками, критериями, rollback и оценкой диска.
   Не совмещай Node/Nest/Prisma/React majors в одном неподтверждённом изменении.
7. Укажи, какие остаточные риски можно принять для ограниченного пилота и какие блокируют запуск,
   с источниками и явными оговорками. Сам риск за пользователя окончательно не принимай.

Отчёт: фактические audit/metadata, ссылки на official support/release notes/advisories,
матрица совместимости и рекомендованный первый подэтап. Приложение и production не должны измениться.
Реализация начинается только после проверки и нового задания куратора.
