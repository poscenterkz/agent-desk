# Этап 24.1 — Next 15 security-обновление (Gemini frontend)

## Замечания к аудиту

Куратор сверил npm registry и фактические JSON:
- next@15.5.28 не попадает в диапазоны 38 next-advisories из приложенного audit.
- НО next@15.5.28 всё ещё требует postcss ТОЧНО 8.4.31: одного обновления next недостаточно.
- sharp у кандидата: ^0.34.3 || ^0.35.5. Нужна проверка фактически выбранной версии в lockfile,
  а не предположение, что optional dependency автоматически безопасна.
- next@16.4.3 peerDependencies допускают React ^18.2.0; тезис «обязательно требует React 19» неверен.
  Мы остаёмся на Next 15 ради меньшего объёма изменений, не из-за этого тезиса.
- Наличие /_next/image ещё не доказывает эксплуатируемость каждого CVE: важны доступный input,
  allowlists и ограничения формата. Отключение неиспользуемого оптимизатора полезно как defense in depth.

Внеси уточнения в свой docs/security/stage-24-frontend-audit.md (явное исключение вне frontend/**).
Не переписывай первоначальные audit JSON: это исторический снимок до обновления.

## Границы

Работай в frontend/**; разрешены package.json/package-lock.json и минимальная next.config.mjs.
Разрешено обновить существующие next/postcss/sharp в рамках ниже. Новые runtime-зависимости не добавляй.
Без major-upgrade React/Next/Tailwind, редизайна, коммитов, выкладки или SSH на VPS.
Без npm audit fix/update и --force. Не меняй backend, .env и чужие файлы.
Не останавливай и не перезапускай пользовательские процессы на :3002.

## Утверждённые изменения

1. next: точная версия 15.5.28; react/react-dom оставить 18.3.1 в lockfile.
2. Добавь scoped override для postcss внутри next: 8.5.32 (engines допускает Node 20).
   Корневой dev postcss уже 8.5.32; не меняй unrelated tooling.
3. Убедись, что sharp разрешён в 0.35.5 или более новый патч 0.35.x без известных advisory.
   Проверенная 0.35.5 требует Node >=20.9.0; production Node 20.20.2 удовлетворяет.
   Если resolver удерживает 0.34.x — разрешён scoped override sharp для next на 0.35.5.
   Не добавляй sharp в прямые зависимости только ради обхода lockfile.
4. В next.config.mjs добавь images: { unoptimized: true }, сохрани все существующие параметры и headers.
5. Бизнес-код, API формы, localStorage/sessionStorage, auth/refresh и React strict mode не менять.
   Если сборка нового Next требует правки исходников — остановись и опиши куратору точный блокер.

## Изоляция установки и сборки

Рабочий frontend использует .next и node_modules; сборка/переустановка поверх запущенного dev запрещена.
Обнови manifest/lockfile без lifecycle-скриптов и переустановки рабочих node_modules
(например, npm install --package-lock-only --ignore-scripts).
Для npm ci, tsc, regression и npm run build используй отдельную временную копию frontend
с итоговыми файлами, без .env, node_modules, .next и секретов. Установи зависимости по lockfile командой npm ci.
Рабочую .next и пользовательский dev-сервер не затрагивай.
Если scripts/auth-form-regression.cjs запускается из временной копии, укажи это явно.

## Проверки и критерии

- npm ls next react react-dom postcss sharp --all: целевые версии и отсутствие старой копии postcss у next.
- npm audit --omit=dev --json и полный audit: после обновления ожидаем отсутствие перечисленных advisory
  next/postcss/sharp. Если есть новые/оставшиеся — покажи точный вывод, не называй обновление полностью безопасным.
- npx --no-install tsc --noEmit --incremental false.
- node scripts/auth-form-regression.cjs: все 7 сценариев.
- npm run build: production standalone, артефакты server.js и static существуют.
- При возможности запусти ТОЛЬКО отдельный временный standalone на свободном динамическом порту,
  без backend и реальных аккаунтов. Не используй :3000, :3002 или :4000.
  GET / и /login — 200; /_next/image?... при unoptimized — 404, без обработки изображения.
  Учти размещение public/.next/static согласно Dockerfile для полноценного standalone smoke.
- Если локальный Docker доступен — проверь Node 20 в отдельном тестовом образе, без пользовательского стека.
  Если нет — отметь ограничение, не подключайся к VPS вместо локальной проверки.
- Изменённые исходные файлы frontend — строки <=120 символов. Lockfile не переформатируй вручную.

## Отчёт

Свои изменённые файлы из git status, точные версии, diff manifest/lockfile, audit до/после,
реальные команды/коды/вывод проверок, путь временной копии и ограничения.
Не называй preflight/build настоящей браузерной регрессией. После проверки куратором подключится отдельный тестер.
