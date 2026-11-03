# ПРОЕКТ образа backup-сервиса (не собирался на этой машине — см. docs/ops/stage-25-backups.md, раздел BLOCKED).
# Основа та же, что у сервиса postgres в compose (pg_dump/psql мажорной версии 16 совпадают с сервером),
# поэтому слои основы уже есть на VPS. Добавляется: bash 5 (pipefail), age (шифрование), aws-cli v2 (S3).
# Закрепить тег так же, как у сервиса postgres в docker-compose.prod.yml.
FROM postgres:16-alpine
RUN apk add --no-cache bash age aws-cli
COPY lib.sh agentdesk-backup.sh agentdesk-restore.sh /opt/agentdesk-backup/
RUN chmod 0555 /opt/agentdesk-backup/*.sh
# bash вызывается явно (в образе по умолчанию только busybox sh); режим loop = периодический запуск.
ENTRYPOINT ["/usr/bin/env", "bash", "/opt/agentdesk-backup/agentdesk-backup.sh"]
CMD ["loop"]
