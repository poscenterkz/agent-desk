# Этап 24.0 — аудит зависимостей frontend (Gemini)

Дата аудита: 2026-10-30
Исполнитель: Gemini frontend
Ветка: mvp-baseline
Git HEAD: d1d273d26b5a7af86a8dc7422909da36577d9e44
Статус: Read-only аудит завершён;
код, lockfile и зависимости не изменялись.

---

## 1. Окружение и исходные данные

- Node.js (хост): `v25.9.0`
- npm (хост): `11.12.1`
- Node.js (Docker runner): `node:20-alpine` (из `frontend/Dockerfile`)
- Текущие ключевые версии в `frontend/package-lock.json`:
  - `next`: `15.0.3` (direct dependency, `frontend/package.json`)
  - `react` / `react-dom`: `18.3.1` (direct dependency)
  - `sharp`: `0.33.5` (optionalDependency пакета `next`)
  - `postcss`: `8.4.31` (bundled dependency в `next/node_modules/postcss`)
  - `postcss` (корневой devDependency): `8.5.32`

### Выполненные команды аудита и коды завершения

1. `(cd frontend && npm audit --omit=dev --json > ../docs/security/stage-24-frontend/audit-prod.json)`
   - Код завершения: `1` (ожидаемый код при обнаружении уязвимостей).
   - Файл: `docs/security/stage-24-frontend/audit-prod.json`.
2. `(cd frontend && npm audit --json > ../docs/security/stage-24-frontend/audit-full.json)`
   - Код завершения: `1` (ожидаемый код при обнаружении уязвимостей).
   - Файл: `docs/security/stage-24-frontend/audit-full.json`.

### Сводные количества из npm audit metadata

| Метрика | Значение (prod) | Значение (full) |
|---|---|---|
| Зависимости prod | 23 | 23 |
| Зависимости dev | 0 | 85 |
| Зависимости optional | 38 | 38 |
| Зависимости total | 61 | 144 |
| Уязвимости critical | 1 | 1 |
| Уязвимости high | 2 | 2 |
| Уязвимости moderate | 0 | 0 |
| Уязвимости low | 0 | 0 |
| Уязвимости info | 0 | 0 |
| **Всего уязвимостей** | **3** | **3** |

Все 3 уязвимости (1 critical, 2 high) присутствуют как в prod,
так и в full аудите. Чистые `devDependencies` (Tailwind, TypeScript)
не содержат активных уязвимостей.

---

## 2. Таблица уязвимостей и advisories

В `npm audit` зафиксированы 3 проблемных пакета (источник — `next@15.0.3`):

| Пакет | Уровень | Уязвимый диапазон | Путь в дереве | Фикс в Next 15 |
|---|---|---|---|---|
| `next` | Critical | `9.3.4-canary.0 - 16.3.0-preview.10` | `next` (direct) | `15.5.28` |
| `postcss` | High | `<=8.5.22` | `next -> postcss` | `15.5.28` |
| `sharp` | High | `<=0.35.5-rc.1` | `next -> sharp` | `15.5.28` |

### Ключевые advisories для Next.js (всего 38 записей по next)

| GHSA | Уровень | Диапазон | Фикс | Описание |
|---|---|---|---|---|
| GHSA-9qr9-h5gf-34mp | Critical | `>=14.3.0-canary.77 <15.0.5` | `15.0.5` | RCE в React Flight protocol |
| GHSA-f82v-jwr5-mffw | Critical | `>=15.0.0 <15.2.3` | `15.2.3` | Auth Bypass в Middleware |
| GHSA-p293-qw3h-jr36 | Critical | `>=13.4.0 <15.5.24` | `15.5.24` | Unauthenticated RCE на Windows |
| GHSA-2xp9-vwfh-vxw4 | Critical | `>=10.0.0 <15.5.24` | `15.5.24` | RCE в Image Optimizer (AVIF) |
| GHSA-2464-fhr4-w9xw | Critical | `>=10.0.0 <=15.5.27` | `15.5.28` | RCE в Image Optimizer (SVG) |
| GHSA-p3m5-59mp-jv5r | High | `>=13.0.0 <=15.5.27` | `15.5.28` | DoS через Server Actions |
| GHSA-mwv6-3258-q52c | High | `>=15.0.0-canary.0 <15.0.6` | `15.0.6` | DoS в Server Components |
| GHSA-h25m-26qc-wcjf | High | `>=13.0.0 <15.0.8` | `15.0.8` | DoS десериализации RSC |
| GHSA-q4gf-8mx6-v5v3 | High | `>=13.0.0 <15.5.15` | `15.5.15` | DoS в Server Components |
| GHSA-8h8q-6873-q5fj | High | `>=13.0.0 <15.5.16` | `15.5.16` | DoS в Server Components |
| GHSA-mg66-mrh9-m8jx | High | `>=15.0.0 <15.5.16` | `15.5.16` | DoS исчерпания в Cache |
| GHSA-c4j6-fc7j-m34r | High | `>=13.4.13 <15.5.16` | `15.5.16` | SSRF в WebSocket upgrades |
| GHSA-36qx-fr4f-26g5 | High | `>=12.2.0 <15.5.16` | `15.5.16` | Bypass в i18n |
| GHSA-m99w-x7hq-7vfj | High | `>=13.0.0 <15.5.21` | `15.5.21` | DoS в Server Actions |
| GHSA-89xv-2m56-2m9x | High | `>=14.1.1 <15.5.21` | `15.5.21` | SSRF в Server Actions |
| GHSA-p9j2-gv94-2wf4 | High | `>=12.0.0 <15.5.21` | `15.5.21` | SSRF в rewrites |
| GHSA-4jqv-mc3x-m676 | Moderate | `>=15.0.0 <15.5.27` | `15.5.27` | Cache poisoning в SSG/ISR |
| GHSA-mcj8-r9mp-w47p | Moderate | `>=15.0.0 <15.5.27` | `15.5.27` | Cache poisoning контента |

### Вложенные зависимости PostCSS и Sharp

- **`postcss`**:
  - Advisories: `GHSA-6g55-p6wh-862q` (High, чтение файлов через sourceMappingURL в CSS),
    `GHSA-r28c-9q8g-f849` (High, path traversal в sourcemap), `GHSA-qx2v-qp2m-jg93` (Moderate),
    `GHSA-fxqj-rqcc-2cmp` (Moderate).
  - Уязвимая версия: `8.4.31` в `node_modules/next/node_modules/postcss`.
  - Важное замечание: `next@15.5.28` по-прежнему жёстко фиксирует `dependencies.postcss: "8.4.31"`.
    Поэтому простого обновления `next` недостаточно: требуется scoped override на `8.5.32`.
  - Верхнеуровневый `postcss` в `devDependencies` уже обновлён до `8.5.32`.
- **`sharp`**:
  - Advisories: `GHSA-f88m-g3jw-g9cj` (High, libvips), `GHSA-rgj7-g3m4-5g8c` (High, libheif),
    `GHSA-wq5f-xc86-pv6w` (High, librsvg).
  - Уязвимый диапазон: `<=0.35.5-rc.1` (установлена `0.33.5`).
  - В `next@15.5.28` опциональная зависимость — `"sharp": "^0.34.3 || ^0.35.5"`.
    Опциональная зависимость не безопасна автоматически: необходимо проверить фактическую
    версию в lockfile и при фиксации `0.34.x` задать scoped override на `0.35.5`.

---

## 3. Анализ применимости к приложению

| Архитектура | В коде | Файлы | Применимость рисков |
|---|---|---|---|
| **App Router** | **ДА** | `frontend/app/**` | **Высокая**: RSC / Flight активны |
| **React 18.3.1** | **ДА** | `package.json` | **Подтверждено**: совместимо с 15.5.28 |
| **Standalone** | **ДА** | `next.config.mjs`, `Dockerfile` | **Высокая**: self-hosted Node runner |
| **SSR / Гидрация** | **ДА** | `app/layout.tsx`, серверные страницы | **Высокая**: затронуто Flight RCE / DoS |
| **Server Actions** | **НЕТ** | `grep -rn "use server"` (0 совпадений) | **Средняя**: диспетчер активен в ядре |
| **Middleware** | **НЕТ** | `find frontend -name "middleware*"` (0) | **Низкая**: файл middleware отсутствует |
| **next/image** | **НЕТ** | Используются теги `<img>` и SVG | **Высокая**: `/_next/image` открыт |
| **Rewrites** | **НЕТ** | `next.config.mjs` | **Низкая**: rewrites отсутствуют |

### Детальное обоснование применимости

1. **RCE в React Flight Protocol (GHSA-9qr9-h5gf-34mp - Critical)**:
   Приложение целиком построено на App Router (`app/layout.tsx`, `app/page.tsx`, `app/dashboard/...`).
   Даже без явных Server Actions сервер Next.js парсит заголовки и пейлоады Flight Protocol
   для маршрутизации и рендеринга серверных компонентов. Уязвимость критична и доступна снаружи.
2. **RCE и DoS в Image Optimization API (GHSA-2464-fhr4-w9xw, GHSA-2xp9-vwfh-vxw4)**:
   Хотя в коде нет импорта `next/image`, стандартная сборка поднимает `/_next/image`
   на встроенном сервере (`node server.js`). Параметр `images.unoptimized: true` не задан.
   Сам факт наличия роута не доказывает эксплуатируемость каждой CVE (важны входные данные
   и allowlist-ограничения), однако отключение неиспользуемого оптимизатора необходимо
   как надёжная защита эшелонированной безопасности (defense in depth).
3. **Cache Poisoning в Self-Hosted Standalone (GHSA-4jqv-mc3x-m676, GHSA-mcj8-r9mp-w47p)**:
   Приложение работает в standalone-режиме за Caddy. Ошибки кэша SSG/ISR создают
   риск подмены контента между пользователями сервиса.
4. **PostCSS Arbitrary File Read / Path Traversal (GHSA-6g55-p6wh-862q, GHSA-r28c-9q8g-f849)**:
   PostCSS выполняется только во время `npm run build` для Tailwind CSS (`app/globals.css`).
   В рантайме серверных запросов PostCSS не участвует. Риск ограничен этапом сборки.

---

## 4. Рекомендуемый кандидат обновления и проверка совместимости

### Рекомендуемая версия: `next: 15.5.28`

Согласно `npm view next dist-tags`, версия `15.5.28` — официальный релиз
безопасности линейки Next 15 (`"backport": "15.5.28"`).

### Проверка совместимости Next 15.5.28

1. **peerDependencies**:
   `npm view next@15.5.28 peerDependencies`:
   - `"react": "^18.2.0 || 19.0.0-rc-de68d2f4-20241204 || ^19.0.0"`
   - `"react-dom": "^18.2.0 || 19.0.0-rc-de68d2f4-20241204 || ^19.0.0"`
   - Текущий `react` / `react-dom` в проекте: `18.3.1` — полная совместимость.
2. **engines**:
   `npm view next@15.5.28 engines`:
   - `"node": "^18.18.0 || ^19.8.0 || >= 20.0.0"`
   - Прод Docker: `node:20-alpine` (Node 20) — полная совместимость.
   - Локальная разработка: Node `v25.9.0` — полная совместимость.
3. **Standalone-сборка**:
   Формат `output: 'standalone'` сохраняет совместимость структуры `.next/standalone`.
   Правка `frontend/Dockerfile` не требуется.
4. **Покрытие advisories**:
   Все 38 advisories Next 15 имеют исправленные версии `<15.5.28` либо `<=15.5.27`.
   Версия `15.5.28` закрывает все известные уязвимости линейки Next 15.
5. **Оценка перехода на Next 16 (`16.4.3`)**:
   Хотя `peerDependencies` в `next@16.4.3` допускают React `^18.2.0` (то есть React 19
   не является строго обязательным по контракту зависимостей), переход на Next 16
   остаётся крупным major-обновлением. В Next 16 меняется поведение ряда серверных API
   (асинхронный доступ к `params`, `searchParams`, `headers()`).
   Мы остаёмся на Next 15 ради минимального объёма изменений и стабильности,
   поскольку `15.5.28` полностью закрывает все известные уязвимости.

---

## 5. Разделение Production vs Dev

- **Production-уязвимости**:
  Все 3 уязвимости (`next`, `postcss`, `sharp`) входят в prod, так как `next` является
  основным рантайм-сервером (`CMD ["node", "server.js"]`).
- **Dev-only зависимости**:
  Зависимости `devDependencies` (`tailwindcss`, `typescript`, `@types/*`)
  не содержат уязвимостей.
- **Влияние на dev-сервер (`next dev`)**:
  В `next@15.0.3` есть `GHSA-3h52-269p-cp9r` (утечка данных из dev-сервера без Origin check).
  Обновление до `15.5.28` исправляет данный дефект dev-сервера.

---

## 6. Предлагаемые изменения (план для следующего этапа)

### 6.1. Минимальные изменения в `frontend/package.json`
```json
{
  "dependencies": {
    "next": "15.5.28"
  }
}
```

### 6.2. Рекомендуемое усиление в `frontend/next.config.mjs`
Так как проект использует теги `<img>` и SVG без `next/image`,
целесообразно отключить Image Optimizer для закрытия вектора атак:
```javascript
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  reactStrictMode: false,
  images: {
    unoptimized: true,
  },
  // ... headers ...
};
```

---

## 7. План регрессионного тестирования после обновления

1. **Production build**:
   - `npm ci` и `npm run build` в `frontend/`.
   - Проверка артефактов `.next/standalone/server.js` и `.next/static`.
2. **Docker-контейнер**:
   - Сборка образа `docker build -t agentdesk-frontend:stage24-test frontend/`.
   - Проверка запуска `node server.js` и ответа healthcheck `GET /` (200).
3. **SSR и гидрация React**:
   - Проверка отсутствия ошибок гидрации (React Error #418, #423).
   - Сверка контента начального HTML и первого клиентского рендера.
4. **Защита входа и регистрации (Этапы 23.0 - 23.2)**:
   - Проверка работы формы `/login` и `/register`.
   - Проверка блокировки отправки до восстановления `storageRef`.
   - Проверка обратного отсчёта при HTTP 429 (`Retry-After`).
   - Проверка независимости таймеров входа и регистрации.
5. **Защищённые страницы и навигация**:
   - Вход под учётной записью, проверка чтения токенов из cookie/localStorage.
   - Переходы по разделам: `/dashboard/agents`, `/dashboard/dialogs`, `/dashboard/analytics`.
6. **Лендинг и интерактивные элементы**:
   - Проверка главной страницы `/`: демо-чат, аккордеон FAQ.
7. **Мобильный интерфейс**:
   - Проверка таббара на экранах `< 768px`.
   - Проверка открытия и закрытия шторки профиля (bottom sheet).

---

## 8. Остаточные риски и ограничения

1. **Фоновые процессы разработчика**:
   Локальные dev-серверы на портах 4000 и 3002 не перезапускались.
2. **VPS KZ-VPS**:
   Подключение к серверу и изменения контейнеров не производились.
3. **Браузерная приёмка**:
   Preflight и smoke-проверки не заменяют полноценную браузерную регрессию тестером.

---

## 9. Фактические результаты применения исправлений (Этап 24.1)

В рамках этапа 24.1 применены утверждённые изменения:
- `frontend/package.json`:
  - `next`: обновлён с `15.0.3` до `15.5.28`.
  - Добавлен scoped override `"overrides": { "next": { "postcss": "8.5.32" } }`.
- `frontend/next.config.mjs`:
  - Добавлена опция `images: { unoptimized: true }` для блокировки вектора атак на оптимизатор.
- `frontend/package-lock.json`:
  - Обновлён в изоляции через `npm install --package-lock-only --ignore-scripts`
    без изменения рабочих `node_modules` и без прерывания пользовательского процесса на `:3002`.

### Результаты изолированной верификации (`/tmp/agentdesk-frontend-stage24-isolated`)

1. **Дерево зависимостей (`npm ls next react react-dom postcss sharp --all`)**:
   - `next@15.5.28`
   - `postcss@8.5.32` (deduped внутри next, старая версия 8.4.31 полностью устранена)
   - `react@18.3.1` / `react-dom@18.3.1` (без изменений)
   - `sharp@0.35.5` (актуальная безопасная версия без известных advisories)
2. **Аудит безопасности (`npm audit`)**:
   - `npm audit --omit=dev --json`: 0 vulnerabilities (было 3).
   - `npm audit --json`: 0 vulnerabilities (было 3).
3. **Проверка типов TypeScript**:
   - `npx --no-install tsc --noEmit --incremental false`: код завершения 0, ошибок нет.
4. **Регрессионное тестирование (`scripts/auth-form-regression.cjs`)**:
   - 7 из 7 сценариев PASS как на хосте (Node v25.9.0), так и в Docker (`node:20-alpine`, Node v20.20.2).
5. **Production Standalone сборка (`npm run build`)**:
   - Сборка Next.js 15.5.28 успешно завершена, артефакты `server.js` и `.next/static` сгенерированы.
6. **Smoke-тестирование Standalone на динамическом порту `:38472`**:
   - `GET /` -> HTTP 200;
   - `GET /login` -> HTTP 200;
   - `GET /_next/image?url=%2Ftest.png&w=128&q=75` -> HTTP 404 (обработка отключена через unoptimized).
   - Процесс standalone сервера немедленно остановлен.
