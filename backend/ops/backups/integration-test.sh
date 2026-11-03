#!/usr/bin/env bash
# Интеграционная проверка: синтетическая БД -> настоящие pg_dump+gzip+age -> (мок S3) -> настоящее восстановление в restore_*.
# Всё во ВРЕМЕННОМ контейнере postgres:16-alpine без публикации портов, без volume-mount; контейнер удаляется в конце.
# Не использует :3000/:3002/:4000, shared compose, .env и реальные данные. Нужен интернет только для `apk add bash age`.
set -u -o pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
NAME="adbk-it-$$"
trap 'docker rm -fv "$NAME" >/dev/null 2>&1' EXIT
STAGE=$(mktemp -d); trap 'docker rm -fv "$NAME" >/dev/null 2>&1; rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/work/ops" "$STAGE/work/bin"
cp -R "$ROOT/ops/backups" "$STAGE/work/ops/backups"; cp "$ROOT/test/fixtures/backup-bin/aws" "$STAGE/work/bin/aws"
docker create --name "$NAME" --network bridge --entrypoint sh postgres:16-alpine /work/ops/backups/integration-inner.sh >/dev/null || exit 91
docker cp "$STAGE/work" "$NAME:/work" || exit 91
docker start -a "$NAME"
