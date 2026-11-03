#!/usr/bin/env bash
# Agent Desk: проверка и восстановление бэкапа в ОТДЕЛЬНУЮ тестовую БД.
#
#   agentdesk-restore.sh --source local:<файл.sql.gz>|s3:latest|s3:<имя.sql.gz.age> --target-db restore_xxx
#                        [--source-db <имя исходной БД>] [--age-identity <файл приватного ключа>] [--execute]
# Для s3:* --source-db ОБЯЗАТЕЛЕН: «latest» выбирается только среди объектов agentdesk-<эта БД>-<время>.sql.gz.age
# непосредственно в BACKUP_S3_PREFIX (вложенные пути и объекты других БД игнорируются).
#
# ЧТО проверяет эта команда: sha256 зашифрованного объекта (по manifest) и распакованного архива, конец дампа,
# успешное выполнение SQL в одной транзакции и совпадение числа таблиц public с manifest. Она НЕ сравнивает
# содержимое/число строк всех таблиц с источником (такую сверку делает только synthetic integration-test.sh).
#
# Без --execute — только проверка параметров (dry-run), ничего не скачивается и не создаётся.
# Целевой сервер: RESTORE_PGHOST (обязательно, без значения по умолчанию), RESTORE_PGPORT, RESTORE_PGUSER,
# RESTORE_PGPASSWORD. Боевые host/database запрещены (см. guard_target). Приватный ключ age хранится вне
# VPS, сюда передаётся только путь к файлу на время восстановления; в логи и status.json он не попадает.
set -u -o pipefail
umask 077
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

BACKUP_DIR="${BACKUP_DIR:-/backups}"
STATUS_FILE="${BACKUP_STATUS_FILE:-$BACKUP_DIR/status.json}"
SOURCE=""; TARGET_DB=""; IDENTITY=""; EXECUTE=0; ALLOW_KNOWN_HOST=0
WORK=""; CREATED_DB=0
SOURCE_DB=""

die() { ad_log "$1: $2"; exit "${3:-1}"; }
cleanup() {
  [ -n "$WORK" ] && rm -rf "$WORK"
  if [ "$CREATED_DB" = 1 ] && [ "${KEEP_DB:-0}" != 1 ]; then
    psql_t -d postgres -qc "DROP DATABASE IF EXISTS \"$TARGET_DB\"" >/dev/null 2>&1
  fi
}
trap cleanup EXIT
trap 'exit 143' INT TERM

while [ $# -gt 0 ]; do
  case "$1" in
    --source) SOURCE="${2:-}"; shift 2 ;;
    --target-db) TARGET_DB="${2:-}"; shift 2 ;;
    --source-db) SOURCE_DB="${2:-}"; shift 2 ;;
    --age-identity) IDENTITY="${2:-}"; shift 2 ;;
    --execute) EXECUTE=1; shift ;;
    --allow-known-host) ALLOW_KNOWN_HOST=1; shift ;;   # только по отдельному решению куратора
    *) die USAGE "unknown argument $1" 2 ;;
  esac
done

psql_t() { PGPASSWORD="${RESTORE_PGPASSWORD:-}" psql -w -v ON_ERROR_STOP=1 -h "$RESTORE_PGHOST" -p "${RESTORE_PGPORT:-5432}" -U "${RESTORE_PGUSER:-}" "$@"; }

guard_target() {
  [ -n "${RESTORE_PGHOST:-}" ] && [ -n "${RESTORE_PGUSER:-}" ] || die CONFIG_INVALID "RESTORE_PGHOST and RESTORE_PGUSER are required (no defaults)" 2
  [[ "$TARGET_DB" =~ ^restore_[a-z0-9_]{1,50}$ ]] || die CONFIG_INVALID "--target-db must match restore_[a-z0-9_]+ (production names are impossible by construction)" 2
  [ "$TARGET_DB" != "${POSTGRES_DB:-}" ] || die CONFIG_INVALID "target db equals POSTGRES_DB" 2
  # Известные боевые хосты: имя сервиса compose, значение POSTGRES_HOST, домен прода.
  case "$RESTORE_PGHOST" in
    postgres|aibot.poscenter.kz|"${POSTGRES_HOST:-__none__}")
      [ "$ALLOW_KNOWN_HOST" = 1 ] || die CONFIG_INVALID "RESTORE_PGHOST points to a known production host; separate explicit permission required" 2 ;;
  esac
}

parse_source() {
  case "$SOURCE" in
    local:*) SRC_KIND=local; SRC_REF=${SOURCE#local:}
      [ -f "$SRC_REF" ] || die CONFIG_INVALID "local archive not found" 2 ;;
    s3:*) SRC_KIND=s3; SRC_REF=${SOURCE#s3:}
      [ -n "$SRC_REF" ] || die CONFIG_INVALID "empty s3 source" 2
      [[ "$SOURCE_DB" =~ ^[A-Za-z0-9_]{1,63}$ ]] || die CONFIG_INVALID "--source-db is required for s3 sources" 2
      AD_SKIP_RECIPIENT=1; ad_check_offsite_config; local rc=$?
      [ "$rc" = 0 ] || die CONFIG_INVALID "S3 settings are missing or invalid (${OFF_ERR:-NOT_CONFIGURED})" 2
      [ -n "$IDENTITY" ] || die KEY_MISSING "--age-identity is required for encrypted s3 backups" 2 ;;
    *) die CONFIG_INVALID "--source must be local:<file> or s3:<latest|name>" 2 ;;
  esac
  if [ -n "$IDENTITY" ]; then [ -f "$IDENTITY" ] || die KEY_MISSING "identity file not found" 2; fi
}

guard_target
parse_source
if [ "$EXECUTE" != 1 ]; then
  ad_log "DRY-RUN OK: source=$SRC_KIND target=$RESTORE_PGHOST/$TARGET_DB. Nothing was downloaded or created. Add --execute to restore."
  exit 0
fi

WORK=$(mktemp -d) || die WRITE_FAILED "mktemp" 1
ARCHIVE="$WORK/dump.sql.gz"; MANIFEST_JSON="$WORK/manifest.json"; EXPECT_SUM=""; EXPECT_TABLES=""

manifest_val() { sed -n "s/^  \"$1\": \"\{0,1\}\([^\",]*\)\"\{0,1\},\{0,1\}\$/\1/p" "$MANIFEST_JSON" | head -1; }

fetch_s3() {
  local key name
  local re="^agentdesk-${SOURCE_DB}-[0-9]{8}T[0-9]{6}Z\\.sql\\.gz\\.age\$" k b
  if [ "$SRC_REF" = latest ]; then
    local all; all=$(ad_aws s3api list-objects-v2 --bucket "$BACKUP_S3_BUCKET" --prefix "$OFF_PREFIX" --query 'Contents[].Key' --output text \
      | tr '\t' '\n' | sort) || die DOWNLOAD_FAILED "list failed" 1
    key=""
    while IFS= read -r k; do
      [ "${k#"$OFF_PREFIX"}" != "$k" ] || continue; b=${k#"$OFF_PREFIX"}
      [[ "$b" =~ $re ]] && key=$k
    done <<EOK
$all
EOK
    [ -n "$key" ] || die DOWNLOAD_FAILED "no backups of database $SOURCE_DB directly under the Agent Desk prefix" 1
  else
    [[ "$SRC_REF" =~ $re ]] || die CONFIG_INVALID "object name must be agentdesk-${SOURCE_DB}-<UTC>.sql.gz.age" 2
    key="$OFF_PREFIX$SRC_REF"
  fi
  name=${key#"$OFF_PREFIX"}
  ad_retry "${BACKUP_S3_RETRIES:-3}" "${BACKUP_RETRY_DELAY_SEC:-5}" ad_aws s3 cp "s3://$BACKUP_S3_BUCKET/$key" "$WORK/dump.age" --only-show-errors --no-progress \
    || die DOWNLOAD_FAILED "download failed" 1
  ad_aws s3 cp "s3://$BACKUP_S3_BUCKET/${key%.sql.gz.age}.manifest.json" "$MANIFEST_JSON" --only-show-errors --no-progress \
    || die DOWNLOAD_FAILED "manifest download failed" 1
  [ "$(manifest_val database)" = "$SOURCE_DB" ] || die CHECKSUM_MISMATCH "manifest belongs to a different database" 1
  # Контроль целостности ДО расшифровки: sha256 зашифрованного объекта из manifest.
  local want got; want=$(manifest_val encryptedSha256); got=$(ad_sha256 "$WORK/dump.age")
  [ -n "$want" ] && [ "$want" = "$got" ] || die CHECKSUM_MISMATCH "encrypted object checksum differs from manifest" 1
  age -d -i "$IDENTITY" -o "$ARCHIVE" "$WORK/dump.age" || die DECRYPT_FAILED "age could not decrypt (wrong key?)" 1
  rm -f "$WORK/dump.age"
  ad_log "downloaded and decrypted ${name}"
}

fetch_local() {
  cp "$SRC_REF" "$ARCHIVE" || die WRITE_FAILED "copy" 1
  [ -f "${SRC_REF%.sql.gz}.manifest.json" ] && cp "${SRC_REF%.sql.gz}.manifest.json" "$MANIFEST_JSON"
}

if [ "$SRC_KIND" = s3 ]; then fetch_s3; else fetch_local; fi

if [ -f "$MANIFEST_JSON" ]; then
  EXPECT_SUM=$(manifest_val sha256); EXPECT_TABLES=$(manifest_val tableCount)
  [ "$EXPECT_TABLES" = null ] && EXPECT_TABLES=""
fi
[ -n "$EXPECT_SUM" ] || die CHECKSUM_MISMATCH "manifest with sha256 is required to verify the archive" 1
[ "$(ad_sha256 "$ARCHIVE")" = "$EXPECT_SUM" ] || die CHECKSUM_MISMATCH "archive checksum differs from manifest" 1
gzip -dc "$ARCHIVE" | tail -c 4096 | grep -q 'PostgreSQL database dump complete' || die ARCHIVE_INVALID "archive is corrupt or truncated" 1

# Целевая БД не должна существовать — никогда не перезаписываем чужие данные.
exists=$(psql_t -d postgres -Atqc "select 1 from pg_database where datname='$TARGET_DB'") || die RESTORE_FAILED "cannot reach target server" 1
[ -z "$exists" ] || die CONFIG_INVALID "target database already exists; choose a new restore_* name" 2
psql_t -d postgres -qc "CREATE DATABASE \"$TARGET_DB\"" || die RESTORE_FAILED "create database failed" 1
CREATED_DB=1
gzip -dc "$ARCHIVE" | psql_t -d "$TARGET_DB" -q --single-transaction -o /dev/null >/dev/null || die RESTORE_FAILED "psql restore failed" 1

TABLES=$(psql_t -d "$TARGET_DB" -Atqc "select count(*) from information_schema.tables where table_schema='public'") || die VERIFY_FAILED "cannot query restored db" 1
[[ "$TABLES" =~ ^[0-9]+$ ]] && [ "$TABLES" -gt 0 ] || die VERIFY_FAILED "restored database has no tables" 1
if [ -n "$EXPECT_TABLES" ] && [ "$EXPECT_TABLES" != "$TABLES" ]; then
  die VERIFY_FAILED "table count $TABLES differs from manifest $EXPECT_TABLES" 1
fi
ad_log "RESTORE VERIFIED (checksums + SQL success + public table count only; row contents NOT compared): $TABLES tables in $TARGET_DB"

# lastRestoreVerifiedAt пишется только после настоящей проверки выше.
if [ -f "$STATUS_FILE" ]; then
  ad_status_set lastRestoreVerifiedAt="$(ad_now)" && ad_log "status.json: lastRestoreVerifiedAt updated" \
    || ad_log "WARN: restore verified, but status.json could not be updated"
fi
[ "${KEEP_DB:-0}" = 1 ] && ad_log "KEEP_DB=1: database $TARGET_DB left for manual inspection"
exit 0
