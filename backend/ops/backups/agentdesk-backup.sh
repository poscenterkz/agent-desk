#!/usr/bin/env bash
# Agent Desk: резервное копирование PostgreSQL (локально + зашифрованно во внешнее S3-совместимое хранилище).
# Использование: agentdesk-backup.sh [once|loop|unlock]   (по умолчанию BACKUP_MODE или once)
#
# Коды выхода (once; в loop цикл продолжается, код виден в status.json):
#   0   — комплект готов: status OK (offsite подтверждён) или LOCAL_ONLY (offsite НЕ настроен — нет credentials)
#   1   — локальный бэкап не получен (status FAILED)
#   2   — неверная конфигурация запуска
#   3   — локальный комплект готов, но offsite настроен и НЕ удался (status OFFSITE_FAILED); ротации не было
#   4   — комплект готов и подтверждён, но удаление старых копий не удалось (status ROTATE_FAILED)
#   75  — уже идёт другой запуск (ничего не менялось)
#   124 — превышен BACKUP_MAX_RUNTIME_SEC (процессы остановлены, status FAILED/TIMEOUT)
#   143 — прерван сигналом (status FAILED/INTERRUPTED)
# Ротация (локальная и удалённая) выполняется ТОЛЬКО после полного подтверждённого нового комплекта:
# при настроенном offsite — после проверенной загрузки; без credentials — после готового локального комплекта.
# Пока offsite сломан, старые копии не удаляются нигде (диск защищён проверкой свободного места).
# Секреты берутся только из окружения и нигде не печатаются.
set -u -o pipefail
umask 077
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=lib.sh
. "$HERE/lib.sh"

MODE="${1:-${BACKUP_MODE:-once}}"
BACKUP_DIR="${BACKUP_DIR:-/backups}"
STATUS_FILE="${BACKUP_STATUS_FILE:-$BACKUP_DIR/status.json}"
LOCK="$BACKUP_DIR/.agentdesk-backup.lock"
CHILD=""; WS=""; WD=""; LOCK_HELD=0; ABORTING=0; MAIN_PID=$$
F_CODE=""; OFF_PREFIX=""; OFF_ERR=""
NAME=""; FINAL=""; MANIFEST=""; SUM=""; SIZE=""; ENC_FILE=""; ENC_SUM=""; ENC_SIZE=""; ENC_OK=0

fail() { F_CODE="$1"; shift; ad_log "$F_CODE: $*"; return 1; }

load_config() {
  PGHOST="${POSTGRES_HOST:-}"; PGUSER="${POSTGRES_USER:-}"; DB="${POSTGRES_DB:-}"; PGPORT="${POSTGRES_PORT:-5432}"
  [ -n "$PGHOST" ] && [ -n "$PGUSER" ] || { ad_log "CONFIG_INVALID: POSTGRES_HOST/POSTGRES_USER required"; return 1; }
  [[ "$DB" =~ ^[A-Za-z0-9_]{1,63}$ ]] || { ad_log "CONFIG_INVALID: POSTGRES_DB must be [A-Za-z0-9_]{1,63}"; return 1; }
  [ -n "${POSTGRES_PASSWORD:-}" ] && export PGPASSWORD="$POSTGRES_PASSWORD"
  export PGHOST PGUSER PGPORT
  INTERVAL_H="${BACKUP_INTERVAL_HOURS:-24}"; KEEP="${BACKUP_LOCAL_KEEP:-7}"; MIN_FREE_MB="${BACKUP_MIN_FREE_MB:-512}"
  MAX_RUNTIME="${BACKUP_MAX_RUNTIME_SEC:-7200}"
  ad_int_in BACKUP_INTERVAL_HOURS "$INTERVAL_H" 1 168 || return 1
  ad_int_in BACKUP_LOCAL_KEEP "$KEEP" 2 60 || return 1
  ad_int_in BACKUP_MIN_FREE_MB "$MIN_FREE_MB" 1 1048576 || return 1
  ad_int_in BACKUP_MAX_RUNTIME_SEC "$MAX_RUNTIME" 5 86400 || return 1
  case "$MODE" in once|loop|unlock) ;; *) ad_log "CONFIG_INVALID: mode must be once|loop|unlock"; return 1 ;; esac
  case "$BACKUP_DIR" in /*) ;; *) ad_log "CONFIG_INVALID: BACKUP_DIR must be absolute"; return 1 ;; esac
  command -v pkill >/dev/null 2>&1 && command -v pgrep >/dev/null 2>&1 || { ad_log "CONFIG_INVALID: pgrep/pkill are required to enforce the runtime limit"; return 1; }
  NAME_RE=$(ad_name_regex "$DB")
}

# --- реальное ограничение времени: watchdog шлёт USR1 главному процессу; тот гасит всё своё дерево ---
start_watchdog() {
  ( trap 'kill "$SP" 2>/dev/null; exit 0' TERM; sleep "$MAX_RUNTIME" & SP=$!; wait "$SP"; kill -USR1 "$MAIN_PID" 2>/dev/null ) &
  WD=$!
}
stop_watchdog() { [ -n "$WD" ] && { kill -TERM "$WD" 2>/dev/null; wait "$WD" 2>/dev/null; }; WD=""; return 0; }

cleanup_ws() { [ -n "$WS" ] && rm -rf -- "$WS"; WS=""; }
lock_release() { [ "$LOCK_HELD" = 1 ] && ad_lock_release "$LOCK"; LOCK_HELD=0; return 0; }

on_abort() { # code exit
  [ "$ABORTING" = 1 ] && return; ABORTING=1
  if [ "$LOCK_HELD" != 1 ]; then [ -n "$CHILD" ] && ad_kill_tree "$CHILD"; stop_watchdog; exit "$2"; fi
  ad_log "$1: stopping own child processes and removing own temporary files"
  [ -n "$CHILD" ] && ad_kill_tree "$CHILD"
  stop_watchdog
  cleanup_ws
  ad_status_set status=FAILED errorCode="$1" >/dev/null 2>&1
  lock_release
  exit "$2"
}

bgrun() { "$@" & CHILD=$!; wait "$CHILD"; local rc=$?; CHILD=""; return $rc; }

dump_pipeline() {
  pg_dump --no-password --format=plain -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$DB" 2>"$WS/pg_dump.err" | gzip -c >"$WS/dump.partial"
  echo "${PIPESTATUS[0]} ${PIPESTATUS[1]}" >"$WS/dump.rc"
}
sum_to() { ad_sha256 "$1" > "$2"; }
verify_archive() { gzip -dc "$1" | tail -c 4096 | grep -q 'PostgreSQL database dump complete'; }

check_space() {
  local free need last_kb=0
  free=$(ad_free_kb "$BACKUP_DIR") || { fail WRITE_FAILED "cannot read free space"; return 1; }
  ad_status_read; [ -n "$ST_sizeBytes" ] && last_kb=$(( ST_sizeBytes / 1024 + 1 ))
  need=$(( MIN_FREE_MB * 1024 > last_kb * 3 ? MIN_FREE_MB * 1024 : last_kb * 3 ))
  [ "${free:-0}" -ge "$need" ] || { fail DISK_SPACE "free ${free}KB < required ${need}KB"; return 1; }
}

do_dump() {
  local rc0 rc1
  : > "$WS/dump.partial" || { fail WRITE_FAILED "cannot create partial file"; return 1; }
  bgrun dump_pipeline
  [ -f "$WS/dump.rc" ] && read -r rc0 rc1 < "$WS/dump.rc" || { rc0=1; rc1=1; }
  if [ "${rc0:-1}" != 0 ]; then ad_log "pg_dump stderr: $(tail -n 3 "$WS/pg_dump.err" 2>/dev/null | tr '\n' ' ')"; fail PG_DUMP_FAILED "pg_dump exit $rc0"; return 1; fi
  if [ "${rc1:-1}" != 0 ]; then fail GZIP_FAILED "gzip exit $rc1"; return 1; fi
  [ -s "$WS/dump.partial" ] || { fail ARCHIVE_INVALID "empty archive"; return 1; }
  bgrun verify_archive "$WS/dump.partial" || { fail ARCHIVE_INVALID "archive failed integrity/completeness check"; return 1; }
  bgrun sum_to "$WS/dump.partial" "$WS/dump.sum" && SUM=$(cat "$WS/dump.sum") && [[ "$SUM" =~ ^[0-9a-f]{64}$ ]] || { fail WRITE_FAILED "checksum calculation failed"; return 1; }
  SIZE=$(ad_size "$WS/dump.partial") && [ -n "$SIZE" ] || { fail WRITE_FAILED "size calculation failed"; return 1; }
}

write_manifest() { # $1 путь; использует SUM/SIZE и (если ENC_OK) ENC_SUM/ENC_SIZE
  local tables ver
  tables=$(ad_timeout 30 psql -Atq -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$DB" -w \
    -c "select count(*) from information_schema.tables where table_schema='public'" 2>/dev/null | head -1)
  [[ "$tables" =~ ^[0-9]+$ ]] || tables=""
  ver=$(pg_dump --version 2>/dev/null | head -1 | tr -cd 'A-Za-z0-9 ._()-')
  {
    printf '{\n  "schemaVersion": 1,\n  "name": "%s",\n  "createdAt": "%s",\n  "database": "%s",\n' "$NAME" "$ATTEMPT" "$DB"
    printf '  "format": "pg_dump-plain+gzip",\n  "sizeBytes": %s,\n  "sha256": "%s",\n' "$SIZE" "$SUM"
    printf '  "tableCount": %s,\n  "pgDump": "%s"' "$(ad_jnum "$tables")" "$ver"
    if [ "$ENC_OK" = 1 ]; then printf ',\n  "encryption": "age",\n  "encryptedSizeBytes": %s,\n  "encryptedSha256": "%s"' "$ENC_SIZE" "$ENC_SUM"; fi
    printf '\n}\n'
  } > "$1"
}

encrypt() {
  ENC_FILE="$WS/dump.age"
  bgrun age -r "$BACKUP_AGE_RECIPIENT" -o "$ENC_FILE" "$WS/dump.partial" || { fail ENCRYPT_FAILED "age failed"; return 1; }
  [ -s "$ENC_FILE" ] || { fail ENCRYPT_FAILED "empty encrypted file"; return 1; }
  bgrun sum_to "$ENC_FILE" "$WS/enc.sum" && ENC_SUM=$(cat "$WS/enc.sum") && [[ "$ENC_SUM" =~ ^[0-9a-f]{64}$ ]] || { fail ENCRYPT_FAILED "checksum of encrypted file failed"; return 1; }
  ENC_SIZE=$(ad_size "$ENC_FILE") || { fail ENCRYPT_FAILED "size of encrypted file failed"; return 1; }
  ENC_OK=1
}

# Полный локальный комплект: .sha256 и manifest, затем сам дамп (он последний). Любая ошибка = комплект не считается готовым.
finalize_local() {
  [ -e "$FINAL" ] && { fail WRITE_FAILED "target already exists, refusing to overwrite"; return 1; }
  printf '%s  %s\n' "$SUM" "$NAME" > "$WS/set.sha256" || { fail WRITE_FAILED "cannot write checksum file"; return 1; }
  write_manifest "$WS/set.manifest.json" && [ -s "$WS/set.manifest.json" ] || { fail WRITE_FAILED "cannot write manifest"; return 1; }
  mv -- "$WS/set.sha256" "$FINAL.sha256" || { fail WRITE_FAILED "cannot place checksum file"; return 1; }
  if ! mv -- "$WS/set.manifest.json" "$MANIFEST"; then rm -f -- "$FINAL.sha256"; fail WRITE_FAILED "cannot place manifest"; return 1; fi
  if ! mv -- "$WS/dump.partial" "$FINAL"; then rm -f -- "$FINAL.sha256" "$MANIFEST"; fail WRITE_FAILED "cannot place dump"; return 1; fi
}

s3_put() { ad_aws s3 cp "$1" "s3://$BACKUP_S3_BUCKET/$2" --metadata "sha256=$3" --only-show-errors --no-progress; }
# ГАРАНТИЯ: HEAD подтверждает, что объект существует, его ContentLength равен локальному размеру и метаданные sha256
# совпадают с тем, что мы записали. Это НЕ независимое хеширование удалённых байтов (для этого нужен download + hash,
# что делает только restore).
s3_verify() { # key size sha
  local out
  out=$(ad_aws s3api head-object --bucket "$BACKUP_S3_BUCKET" --key "$1" --query '[ContentLength,Metadata.sha256]' --output text) || return 1
  [ "$out" = "$(printf '%s\t%s' "$2" "$3")" ]
}
s3_put_verified() { # file key
  local sum size; sum=$(ad_sha256 "$1"); size=$(ad_size "$1")
  ad_retry "$S3_RETRIES" "$S3_DELAY" s3_put "$1" "$2" "$sum" || return 11
  ad_retry "$S3_RETRIES" "$S3_DELAY" s3_verify "$2" "$size" "$sum" || return 12
}

do_offsite() {
  local rc
  S3_RETRIES="${BACKUP_S3_RETRIES:-3}"; S3_DELAY="${BACKUP_RETRY_DELAY_SEC:-5}"
  bgrun s3_put_verified "$ENC_FILE" "$OFF_PREFIX$NAME.age"; rc=$?
  [ "$rc" = 11 ] && { fail UPLOAD_FAILED "upload of encrypted dump failed"; return 1; }
  [ "$rc" != 0 ] && { fail VERIFY_FAILED "uploaded object size/metadata do not match local values"; return 1; }
  bgrun s3_put_verified "$MANIFEST" "$OFF_PREFIX${NAME%.sql.gz}.manifest.json"; rc=$?
  [ "$rc" = 11 ] && { fail UPLOAD_FAILED "manifest upload failed"; return 1; }
  [ "$rc" != 0 ] && { fail VERIFY_FAILED "manifest object does not match local size/metadata"; return 1; }
  return 0
}

# Ротация: возвращает 1, если хоть одно удаление не удалось (это НЕ маскируется — см. status ROTATE_FAILED).
rotate_local() {
  local f base count=0 i=0 remove rc=0
  for f in "$BACKUP_DIR"/agentdesk-*.sql.gz; do [ -f "$f" ] || continue; base=${f##*/}; [[ "$base" =~ $NAME_RE ]] && count=$((count + 1)); done
  remove=$((count - KEEP)); [ "$remove" -gt 0 ] || return 0
  for f in "$BACKUP_DIR"/agentdesk-*.sql.gz; do
    [ -f "$f" ] || continue; base=${f##*/}; [[ "$base" =~ $NAME_RE ]] || continue
    [ "$i" -lt "$remove" ] || break
    [ "$f" = "$FINAL" ] && continue
    ad_log "rotate local: removing ${base}"
    rm -f -- "$f" "${f%.sql.gz}.manifest.json" "$f.sha256" || { ad_log "ROTATE_FAILED: cannot remove ${base}"; rc=1; }
    i=$((i + 1))
  done
  return $rc
}
rotate_offsite() {
  local keys key base count=0 remove i=0 off_re rc=0
  off_re="^agentdesk-${DB}-[0-9]{8}T[0-9]{6}Z\\.sql\\.gz\\.age\$"
  keys=$(ad_retry "$S3_RETRIES" "$S3_DELAY" ad_aws s3api list-objects-v2 --bucket "$BACKUP_S3_BUCKET" \
    --prefix "$OFF_PREFIX" --query 'Contents[].Key' --output text) || { ad_log "ROTATE_FAILED: cannot list remote objects"; return 1; }
  keys=$(printf '%s' "$keys" | tr '\t' '\n' | sort)
  while IFS= read -r key; do
    [ "${key#"$OFF_PREFIX"}" != "$key" ] || continue; base=${key#"$OFF_PREFIX"}
    [[ "$base" =~ $off_re ]] && count=$((count + 1))
  done <<EOK
$keys
EOK
  remove=$((count - ${BACKUP_OFFSITE_KEEP:-14})); [ "$remove" -gt 0 ] || return 0
  [ "$remove" -gt 10 ] && remove=10   # предохранитель: не больше 10 удалений за запуск
  while IFS= read -r key; do
    [ "${key#"$OFF_PREFIX"}" != "$key" ] || continue; base=${key#"$OFF_PREFIX"}
    [[ "$base" =~ $off_re ]] || continue
    [ "$i" -lt "$remove" ] || break
    [ "$key" = "$OFF_PREFIX$NAME.age" ] && continue
    ad_log "rotate offsite: removing ${base}"
    if ad_retry "$S3_RETRIES" "$S3_DELAY" ad_aws s3api delete-object --bucket "$BACKUP_S3_BUCKET" --key "$key" >/dev/null \
       && ad_retry "$S3_RETRIES" "$S3_DELAY" ad_aws s3api delete-object --bucket "$BACKUP_S3_BUCKET" --key "${key%.sql.gz.age}.manifest.json" >/dev/null; then :
    else ad_log "ROTATE_FAILED: cannot delete ${base}"; rc=1; fi
    i=$((i + 1))
  done <<EOK
$keys
EOK
  return $rc
}

# Рабочие каталоги упавших запусков удаляем, только если владелец на ЭТОМ хосте заведомо мёртв. Чужие файлы не трогаем.
gc_dead_workspaces() {
  local d o
  for d in "$BACKUP_DIR"/.agentdesk-tmp.*; do
    [ -d "$d" ] && [ "$d" != "$WS" ] || continue
    o=$(cat "$d/owner" 2>/dev/null) || continue
    ad_holder_stale "$o" agentdesk-backup && { ad_log "removing workspace of a dead run: ${d##*/}"; rm -rf -- "$d"; }
  done
  return 0
}

# finish STATUS ERRORCODE OFFSITE EXIT — записывает итог; если запись невозможна, запуск считается неуспешным (код 1).
finish() {
  stop_watchdog; cleanup_ws
  if ! ad_status_set status="$1" errorCode="$2" offsite="$3"; then lock_release; return 1; fi
  lock_release
  ad_log "done: status=$1 errorCode=${2:-none} offsite=${3:-none} size=${SIZE:-0}B sha256=${SUM:-none}"
  return "$4"
}

run_once() {
  ATTEMPT=$(ad_now); F_CODE=""; SUM=""; SIZE=""; ENC_OK=0; ENC_FILE=""
  mkdir -p "$BACKUP_DIR" || { ad_log "WRITE_FAILED: BACKUP_DIR"; return 1; }
  if ! ad_lock_try "$LOCK" agentdesk-backup; then
    ad_log "LOCKED: another backup holds the lock (or the owner cannot be verified); exiting without changes"; return 75
  fi
  LOCK_HELD=1; ABORTING=0
  start_watchdog
  WS=$(mktemp -d "$BACKUP_DIR/.agentdesk-tmp.XXXXXX") && printf '%s\n' "$(AD_ME)" > "$WS/owner" || { fail WRITE_FAILED "cannot create workspace"; finish FAILED WRITE_FAILED "" 1; return $?; }
  gc_dead_workspaces
  ad_status_set status=RUNNING errorCode= lastAttemptAt="$ATTEMPT" || { ad_log "WRITE_FAILED: status.json is not writable, aborting"; stop_watchdog; cleanup_ws; lock_release; return 1; }
  NAME="agentdesk-${DB}-$(ad_stamp).sql.gz"; FINAL="$BACKUP_DIR/$NAME"; MANIFEST="$BACKUP_DIR/${NAME%.sql.gz}.manifest.json"

  check_space && do_dump || { finish FAILED "${F_CODE:-FAILED}" "" 1; return $?; }

  local off_rc=0; ad_check_offsite_config; off_rc=$?
  if [ "$off_rc" = 0 ]; then encrypt || true; fi          # ошибка шифрования не отменяет локальный комплект
  finalize_local || { finish FAILED "${F_CODE:-WRITE_FAILED}" "" 1; return $?; }
  # Факт локального успеха фиксируем сразу (не теряется при последующем отказе offsite).
  ad_status_set lastLocalSuccessAt="$(ad_now)" file="$NAME" checksum="$SUM" sizeBytes="$SIZE" \
    || { ad_log "WRITE_FAILED: cannot record local success"; stop_watchdog; cleanup_ws; lock_release; return 1; }

  if [ "$off_rc" = 2 ]; then
    ad_log "offsite=NOT_CONFIGURED (no S3 credentials): local-only policy, local rotation runs after the complete local set"
    rotate_local || { finish ROTATE_FAILED ROTATE_FAILED NOT_CONFIGURED 4; return $?; }
    finish LOCAL_ONLY "" NOT_CONFIGURED 0; return $?
  fi
  if [ "$off_rc" = 1 ]; then
    ad_log "offsite configured but invalid: no rotation performed"
    finish OFFSITE_FAILED "$OFF_ERR" FAILED 3; return $?
  fi
  if [ "$ENC_OK" != 1 ]; then finish OFFSITE_FAILED "${F_CODE:-ENCRYPT_FAILED}" FAILED 3; return $?; fi
  if ! do_offsite; then ad_log "offsite failed: no rotation performed, old copies are kept"; finish OFFSITE_FAILED "${F_CODE:-UPLOAD_FAILED}" FAILED 3; return $?; fi
  ad_status_set lastOffsiteSuccessAt="$(ad_now)" || { ad_log "WRITE_FAILED: cannot record offsite success"; stop_watchdog; cleanup_ws; lock_release; return 1; }
  local rot=0
  rotate_local || rot=1
  rotate_offsite || rot=1
  if [ "$rot" = 1 ]; then finish ROTATE_FAILED ROTATE_FAILED OK 4; return $?; fi
  finish OK "" OK 0
}

unlock_cmd() {
  [ "${BACKUP_UNLOCK_CONFIRM:-}" = yes ] || { ad_log "CONFIG_INVALID: set BACKUP_UNLOCK_CONFIRM=yes after verifying that no backup is running"; return 2; }
  rm -f -- "$LOCK" && ad_log "lock removed manually"; return 0
}

main() {
  load_config || exit 2
  trap 'on_abort INTERRUPTED 143' INT TERM
  trap 'on_abort TIMEOUT 124' USR1
  if [ "$MODE" = unlock ]; then unlock_cmd; exit $?; fi
  if [ "$MODE" = once ]; then run_once; exit $?; fi
  ad_log "loop mode: every ${INTERVAL_H}h, keep ${KEEP} local, max runtime ${MAX_RUNTIME}s"
  while :; do
    run_once || ad_log "run finished with a non-zero code (see status.json)"
    sleep $((INTERVAL_H * 3600)) & CHILD=$!; wait "$CHILD"; CHILD=""
  done
}
main
