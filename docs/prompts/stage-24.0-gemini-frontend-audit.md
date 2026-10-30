# Этап 24.0 — аудит зависимостей frontend (Gemini)

## Цель

При production-сборке этапа 23 npm сообщил о 3 уязвимостях frontend (2 high, 1 critical)
и отдельно предупредил об уязвимой версии Next.js 15.0.3.
Нужны актуальные сведения и минимальный совместимый план обновления, без изменения приложения.

## Границы

- Прочитай AGENTS.md и CLAUDE.md; ты Gemini frontend, не тестер и не куратор.
- Только исследование: frontend/**, package*.json, lockfile и node_modules не изменять.
- Разрешено создать только docs/security/stage-24-frontend-audit.md и обезличенные JSON-результаты
  в docs/security/stage-24-frontend/ (явное исключение для отчёта вне frontend/**).
- Без npm install/update, audit fix, --force, --dry-run и без автоматических codemod.
- Не коммить, не выкладывай, не запускай/не перезапускай процессы пользователя и не подключайся к VPS.
- Backend, .env, сервер и конфигурация Caddy вне зоны задачи. Не меняй чужие файлы.

## Работа

1. Зафиксируй git HEAD/status, Node/npm и версии из frontend/package-lock.json.
2. Выполни из frontend npm audit --omit=dev --json и npm audit --json, сохрани фактические результаты.
   Код 1 при найденных уязвимостях ожидаем. Сетевую/registry-ошибку пометь BLOCKED, не выдумывай вывод.
3. Для каждой production high/critical укажи пакет/путь, advisory/GHSA/CVE, первоисточник,
   уязвимый диапазон и актуальную исправленную версию.
4. Определи, какие условия эксплуатации относятся к нашему приложению: Next App Router,
   React 18.3.1, standalone production-сборка, SSR, Server Actions, middleware, обработка изображений,
   внешние ресурсы. Наличие или отсутствие использования подтверждай файлами/поиском.
   Не объявляй приложение безопасным только потому, что явно не найдены Server Actions.
5. Read-only командами npm view и официальными release notes найди поддерживаемый безопасный кандидат
   в Next 15, проверь engines, peerDependencies, React/ReactDOM и особенности standalone.
   Не считай исправление одного CVE достаточным: проверь кандидата на все актуальные advisories.
   Если безопасного поддерживаемого варианта в Next 15 нет, обоснуй отдельный major-upgrade, но не выполняй его.
6. Отдели production-уязвимости от dev-only; объясни риск для сборки и dev-сервера.
7. Предложи минимальные изменения package/lockfile и возможные изменения исходников с причинами.
   Новые зависимости, major-upgrade React/Next и исправления кода пока только предложения.

## Отчёт

Создай docs/security/stage-24-frontend-audit.md:
- команды, коды завершения, точные текущие количества;
- таблица advisory/пакет/версия/применимость/исправление/источник;
- рекомендуемые точные версии и проверенная совместимость;
- план регрессии: production build, SSR/hydration, login/register, retry-countdown, refresh,
  защищённые страницы, landing, mobile, standalone в Docker;
- остаточные риски и что не удалось проверить.

Не включай .env, ключи, npm-токены или registry credentials. В конце сверь git status:
приложение и lockfile должны остаться без изменений. Верни отчёт куратору и жди задания на обновление.
