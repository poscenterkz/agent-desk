#!/bin/sh
# Выполняется ВНУТРИ временного контейнера postgres:16-alpine (запускается integration-test.sh).
# Настоящие: pg_dump, gzip, age, psql, PostgreSQL 16. Мок: только aws (S3 = каталог), см. /work/bin/aws.
set -u
apk add --no-cache bash age >/dev/null 2>&1 || { echo "BLOCKED: apk add bash age failed (no network?)"; exit 90; }
exec su postgres -c "bash /work/ops/backups/integration-run.sh"
