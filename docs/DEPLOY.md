# Руководство по продакшен-деплою AgentDesk (NextBot MVP)

Данная инструкция предназначена для развертывания сервиса AgentDesk на чистом виртуальном сервере (VPS) без предварительного опыта DevOps.

---

## 1. Системные требования и подготовка сервера

### Требования к серверу:
- **ОС:** Ubuntu 22.04 LTS или 24.04 LTS (x86_64).
- **Ресурсы:** Минимум 2 vCPU, 4 ГБ RAM, 20 ГБ NVMe/SSD.
- **Сеть:** Публичный IPv4-адрес с открытыми портами **80** (HTTP) и **443** (HTTPS).
- **Доменное имя:** Зарегистрированный домен или поддомен (например, `app.example.ru`). В панели DNS вашего регистратора создайте **A-запись**, указывающую на IP-адрес вашего сервера. Основной домен может по-прежнему вести на обычный хостинг с сайтом.
- **Страна сервера:** OpenAI и Anthropic не принимают запросы с российских IP. На VPS в России для живого ИИ нужен OpenRouter или прокси-шлюз (переменные `*_BASE_URL` в `.env`); иначе берите VPS за рубежом.

### Swap (если на сервере меньше 4 ГБ памяти)
Сборка фронтенда и бэкенда требует много памяти. На сервере с 2 ГБ сначала добавьте swap:

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### Установка Docker и Docker Compose на чистый Ubuntu:
Выполните на сервере от имени `root` или пользователя с `sudo`:

```bash
# Обновление пакетов
sudo apt update && sudo apt upgrade -y

# Установка зависимостей
sudo apt install -y ca-certificates curl gnupg lsb-release git

# Добавление официального репозитория Docker
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
sudo chmod a+r /etc/apt/keyrings/docker.gpg

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(lsb_release -cs) stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

# Установка Docker Engine и Compose plugin
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# Проверка установки
docker --version
docker compose version
```

---

## 2. Клонирование репозитория и настройка переменных окружения

Репозиторий приватный, поэтому серверу нужен доступ на чтение через deploy key:

```bash
# Создайте ключ на сервере и выведите публичную часть
ssh-keygen -t ed25519 -f ~/.ssh/agentdesk_deploy -N ""
cat ~/.ssh/agentdesk_deploy.pub
```

Добавьте выведенную строку в GitHub: репозиторий → **Settings → Deploy keys → Add deploy key** (без права записи). Затем:

```bash
# Клонируйте репозиторий в рабочую директорию
GIT_SSH_COMMAND="ssh -i ~/.ssh/agentdesk_deploy" \
  git clone -b mvp-baseline git@github.com:nurasss/agent-desk.git /opt/agentdesk
cd /opt/agentdesk
git config core.sshCommand "ssh -i ~/.ssh/agentdesk_deploy"

# Скопируйте шаблон переменных окружения
cp .env.example .env
```

### Генерация криптографических секретов:
Сгенерируйте уникальные безопасные ключи с помощью встроенной утилиты `openssl`:

```bash
echo "JWT_SECRET=$(openssl rand -hex 32)"
echo "APP_ENCRYPTION_KEY_HEX=$(openssl rand -hex 32)"
echo "POSTGRES_PASSWORD=$(openssl rand -hex 16)"
echo "REDIS_PASSWORD=$(openssl rand -hex 16)"
```

### Редактирование файла `.env`:
Откройте `.env` в текстовом редакторе (`nano .env`) и обязательно укажите:

1. **`DOMAIN`**: Ваше доменное имя, например `agentdesk.example.com`.
2. **`POSTGRES_PASSWORD`**: Сгенерированный пароль для БД.
3. **`REDIS_PASSWORD`**: Сгенерированный пароль для Redis.
4. **`JWT_SECRET`**: Сгенерированная 64-символьная строка (не менее 32 символов).
5. **`APP_ENCRYPTION_KEY_HEX`**: Сгенерированная строка ровно из 64 hex-символов.
6. **`DATABASE_URL`**: в Docker не используется — compose собирает строку подключения сам из `POSTGRES_USER`, `POSTGRES_PASSWORD` и `POSTGRES_DB`. Оставьте как есть.
7. **`FRONTEND_URL`**: впишите адрес полностью, например `https://app.example.ru` (подстановка `${DOMAIN}` в `.env` не работает).
8. **`LLM_PROVIDER`**: `live`. Ключи ИИ-провайдеров больше не хранятся в `.env` сервера: каждая компания добавляет свои ключи самостоятельно через веб-интерфейс в разделе «Провайдеры ИИ».
9. **`WHATSAPP_PROVIDER`**: Установите `baileys`.
10. **`SSRF_BLOCKED_IPS`**: Укажите публичный IP-адрес вашего VPS (через запятую, если несколько, или CIDR). Защищает от SSRF: предотвращает отправку исходящих запросов через провайдер «Другое» или вебхуки на внешние адреса самого сервера и доступ к его локальным портам.

---

## 3. Запуск продакшен-стека и проверка работоспособности

Запустите контейнеры в фоновом режиме со сборкой образов:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

### Проверка статуса сервисов:
```bash
docker compose -f docker-compose.prod.yml ps
```
Все контейнеры (`postgres`, `redis`, `backend`, `frontend`, `caddy`, `backup`) должны находиться в статусе `Up` / `healthy`.

### Проверка Healthcheck через HTTPS:
Caddy автоматически запросит и выпустит бесплатный SSL-сертификат Let's Encrypt для вашего домена. Проверьте статус API:

```bash
curl -I https://<ВАШ_ДОМЕН>/api/health
```

Ожидаемый ответ:
```http
HTTP/2 200
content-type: application/json; charset=utf-8
```

Тело ответа:
```json
{"status":"ok","db":true,"redis":true,"version":"1.0.0","uptimeSec":45}
```

---

### Вариант: на сервере уже есть общий Caddy

Если порты 80/443 занимает Caddy другого проекта, свой Caddy не запускайте:

1. Узнайте сеть общего Caddy: `docker network ls` → укажите её в `.env` как `EDGE_NETWORK`.
2. Запускайте стек с override-файлом (он отключает наш Caddy, ограничивает память и подключает бэкенд и фронтенд к сети прокси под именами `agentdesk-backend` и `agentdesk-frontend`):
   ```bash
   docker compose -f docker-compose.prod.yml -f deploy/shared-proxy.override.yml up -d --build
   ```
3. Сделайте копию общего Caddyfile, допишите в конец блок из `deploy/Caddyfile.shared` (с вашим доменом) и перезагрузите конфиг без остановки:
   ```bash
   docker exec <caddy-контейнер> caddy validate --config /etc/caddy/Caddyfile
   docker exec <caddy-контейнер> caddy reload --config /etc/caddy/Caddyfile
   ```

Все остальные команды из этой инструкции в этом варианте тоже выполняются с двумя `-f`.

---

## 4. Первый вход и первоначальная настройка

1. Откройте в браузере: `https://<ВАШ_ДОМЕН>`.
2. Зарегистрируйте аккаунт владельца (первый пользователь системы).
3. Перейдите в раздел **«Агенты»** и нажмите **«Создать агента»**:
   - Задайте имя (например, *«Квалификатор лидов»*).
   - Выберите LLM-модель (по умолчанию рекомендована `openai/gpt-4o-mini`).
   - Укажите системный промпт и приветственное сообщение.
4. В карточке созданного агента найдите блок **WhatsApp**:
   - Нажмите **«Подключить»**.
   - На экране отобразится QR-код (обновляется каждые ~20 секунд).
   - На мобильном телефоне откройте WhatsApp → **Связанные устройства** → **Привязка устройства** → отсканируйте QR-код.
   - Статус подключения сменится на **«Подключено» (`CONNECTED`)** с отображением номера телефона.

---

## 5. Обновление приложения

При выходе новых версий код обновляется без потери данных БД и WhatsApp-сессий:

```bash
cd /opt/agentdesk

# Загрузка свежего кода
git pull

# Пересборка и бесшовный перезапуск
docker compose -f docker-compose.prod.yml up -d --build
```

Миграции базы данных Prisma (`npx prisma migrate deploy`) запускаются **автоматически** внутри контейнера бэкенда перед стартом приложения.

---

## 6. Резервное копирование и восстановление (Бэкапы)

В стек включен сервис `backup`, который каждые 24 часа (настраивается через `BACKUP_INTERVAL_HOURS`) автоматически делает дамп базы данных PostgreSQL и архивирует его через gzip.

- Директория с бэкапами на сервере: `/opt/agentdesk/backups/`.
- Ротация: автоматически сохраняются **7 последних бэкапов**, более старые удаляются.

### Список доступных бэкапов:
```bash
ls -lh /opt/agentdesk/backups/
```

### Восстановление базы данных из бэкапа:
Для восстановления базы данных из архива выполните следующую команду:

```bash
# 1. Остановите сервисы, работающие с БД
docker compose -f docker-compose.prod.yml stop backend

# 2. Восстановите дамп в контейнер postgres (замените имя файла на нужный бэкап)
gunzip -c /opt/agentdesk/backups/backup_nextbot_mvp_YYYYMMDD_HHMMSS.sql.gz | \
  docker compose -f docker-compose.prod.yml exec -T postgres \
  psql -U nextbot_admin -d nextbot_mvp

# 3. Запустите бэкенд обратно
docker compose -f docker-compose.prod.yml start backend
```

---

## 7. Мониторинг, логи и решение проблем

### Просмотр логов в реальном времени:
```bash
# Логи бэкенда (в продакшене выводятся в формате structured JSON)
docker compose -f docker-compose.prod.yml logs -f --tail=100 backend

# Логи веб-сервера Caddy (SSL, запросы)
docker compose -f docker-compose.prod.yml logs -f caddy

# Логи бэкапов
docker compose -f docker-compose.prod.yml logs -f backup
```

### Частые проблемы:

1. **Сертификат SSL не выпускается / Ошибка Caddy TLS-SNI:**
   - Убедитесь, что порты **80** и **443** открыты в брандмауэре (`sudo ufw allow 80/tcp && sudo ufw allow 443/tcp`).
   - Проверьте, что DNS A-запись для домена уже распространилась в сети (`dig +short A ваш-домен`).
   - Проверьте логи Caddy: `docker compose -f docker-compose.prod.yml logs caddy`.

2. **Ошибка 502 Bad Gateway в браузере:**
   - Бэкенд еще запускается или выполняет миграции БД. Подождите 10-15 секунд.
   - Проверьте логи: `docker compose -f docker-compose.prod.yml logs backend`. Если в `.env` указаны дефолтные пароли, бэкенд завершит работу с предупреждением защиты.

3. **Docker не скачивает образы (`403` / `toomanyrequests` от Docker Hub):**
   - Из некоторых стран Docker Hub ограничен. Добавьте зеркало в `/etc/docker/daemon.json`:
     ```json
     { "registry-mirrors": ["https://mirror.gcr.io"] }
     ```
   - Перезапустите Docker: `sudo systemctl restart docker`.

4. **ИИ не отвечает, в карточке диалога «Неверный API-ключ» или «отклонил запрос» с `unsupported_country`:**
   - Провайдер блокирует страну сервера. Используйте OpenRouter или укажите шлюз в `OPENAI_BASE_URL` / `ANTHROPIC_BASE_URL`, затем `docker compose -f docker-compose.prod.yml up -d`.

5. **WhatsApp отключился (`DISCONNECTED`) со статусом 401 / 403:**
   - Сессия была завершена на мобильном телефоне («Выйти со всех устройств») либо сокет закрыт.
   - В интерфейсе нажмите «Подключить» и заново отсканируйте QR-код.

---

## 8. Архитектурные особенности и ограничения

1. **Один экземпляр бэкенда (`replicas: 1`):**
   - Библиотека Baileys держит активные WebSocket-соединения с серверами WhatsApp в памяти процесса (`BaileysSessionManager`). Горизонтальное масштабирование бэкенда на несколько контейнеров без внешнего шлюза сообщений не поддерживается.
2. **Неофициальный клиент WhatsApp (Baileys):**
   - Baileys использует протокол WhatsApp Web. Это неофициальное подключение.
   - **Риск блокировки:** Соблюдайте лимиты рассылок и интервалы между сообщениями. Интенсивный спам по холодным базам может привести к блокировке номера со стороны WhatsApp/Meta. Рекомендуется использовать проверенные номера с историей и прогревом.
3. **Безопасность сессий:**
   - Ключи авторизации WhatsApp шифруются в базе данных алгоритмом AES-256-GCM с использованием мастер-ключа `APP_ENCRYPTION_KEY_HEX`. Никогда не меняйте и не теряйте этот ключ после запуска, иначе все подключенные сессии WhatsApp станут недоступны.
