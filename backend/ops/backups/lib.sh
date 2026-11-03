#!/usr/bin/env bash
# Общие функции backup/restore Agent Desk. Подключается через `source`, сам ничего не запускает.
# Требования: bash >= 3.2 (проверено на 3.2 и 5.x), без трассировки shell, секреты никогда не печатаются.
# shellcheck shell=bash

ad_now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
ad_stamp() { date -u +%Y%m%dT%H%M%SZ; }
ad_log() { printf '[%s] %s\n' "$(ad_now)" "$*" >&2; }

# ad_int_in NAME VALUE MIN MAX — проверка целого числа в диапазоне.
ad_int_in() {
  case "$2" in ''|*[!0-9]*) ad_log "CONFIG_INVALID: $1 must be an integer"; return 1 ;; esac
  if [ "$2" -lt "$3" ] || [ "$2" -gt "$4" ]; then
    ad_log "CONFIG_INVALID: $1 must be in range $3..$4"; return 1
  fi
}

ad_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  else shasum -a 256 "$1" | awk '{print $1}'; fi
}
ad_size() { wc -c < "$1" | tr -d ' '; }
ad_free_kb() { df -Pk "$1" | awk 'NR==2 {print $4}'; }

# Запуск с тайм-аутом: используем системный timeout (busybox/coreutils). Если его нет — без тайм-аута.
ad_timeout() {
  local secs=$1; shift
  if command -v timeout >/dev/null 2>&1; then timeout "$secs" "$@"; else "$@"; fi
}

# ad_retry N DELAY CMD... — повтор при любом ненулевом коде. Код последней попытки возвращается.
ad_retry() {
  local tries=$1 delay=$2 n=1 rc=0; shift 2
  while :; do
    "$@"; rc=$?
    [ "$rc" -eq 0 ] && return 0
    [ "$n" -ge "$tries" ] && return "$rc"
    ad_log "retry $n/$tries after exit code $rc"
    [ "$delay" -gt 0 ] && sleep "$delay"
    n=$((n + 1))
  done
}

# Имя дампа: agentdesk-<db>-<UTC>.sql.gz. Только такие файлы считаются «нашими» при ротации.
ad_name_regex() { printf '^agentdesk-%s-[0-9]{8}T[0-9]{6}Z\\.sql\\.gz$' "$1"; }

# --- блокировки -------------------------------------------------------------------------------
# Блокировка = символическая ссылка path -> "хост:PID". `ln -s` атомарен и сразу несёт владельца, поэтому состояния
# «lock есть, владелец ещё не записан» не существует. Живую блокировку по возрасту НЕ снимаем никогда.
# Устаревшей считается только та, чей владелец на ЭТОМ хосте заведомо мёртв. Владелец на другом хосте или
# нечитаемая запись — неопределённость: fail closed (блокировка не снимается). Вручную: `agentdesk-backup.sh unlock`.
AD_ME() { printf '%s:%s' "$(hostname)" "$$"; }
ad_holder_stale() { # holder [pattern] -> 0 если владелец заведомо мёртв
  local h=$1 pat=${2:-} host pid
  [[ "$h" =~ ^([A-Za-z0-9._-]+):([0-9]+)$ ]] || return 1
  host=${BASH_REMATCH[1]}; pid=${BASH_REMATCH[2]}
  [ "$host" = "$(hostname)" ] || return 1
  [ "$pid" = "$$" ] && return 0                      # мы сами не можем «держать» блокировку до её захвата
  kill -0 "$pid" 2>/dev/null || return 0
  if [ -n "$pat" ] && [ -r "/proc/$pid/cmdline" ] && ! tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null | grep -q -- "$pat"; then
    return 0                                         # PID переиспользован чужим процессом
  fi
  return 1
}
# 0 — захвачена; 1 — удерживается (или неопределённо).
ad_lock_try() { # path [pattern]
  local lk=$1 pat=${2:-} h rc
  [ -d "$lk" ] && [ ! -L "$lk" ] && return 1          # обычный каталог на месте блокировки: владелец неизвестен
  ln -sn -- "$(AD_ME)" "$lk" 2>/dev/null && return 0
  h=$(readlink "$lk" 2>/dev/null) || return 1
  ad_holder_stale "$h" "$pat" || return 1
  # Снятие устаревшей блокировки сериализуется guard-каталогом; внутри перечитываем владельца.
  mkdir "$lk.guard" 2>/dev/null || { ad_guard_gc "$lk.guard"; return 1; }
  if [ "$(readlink "$lk" 2>/dev/null)" = "$h" ]; then
    rm -f -- "$lk" && ln -sn -- "$(AD_ME)" "$lk" 2>/dev/null; rc=$?
  else rc=1; fi
  rmdir "$lk.guard" 2>/dev/null
  return $rc
}
# guard держится миллисекунды; если процесс умер внутри — убираем guard старше 120 с.
ad_guard_gc() {
  local g=$1 m now; now=$(date +%s)
  m=$(stat -c %Y "$g" 2>/dev/null || stat -f %m "$g" 2>/dev/null) || return 0
  [ $((now - m)) -gt 120 ] && rmdir "$g" 2>/dev/null
  return 0
}
ad_lock_wait() { # path seconds [pattern]
  local n=0 max=$(( $2 * 10 )) d; d=$(dirname -- "$1")
  [ -d "$d" ] && [ -w "$d" ] || return 1               # каталог недоступен для записи — ждать нечего
  while ! ad_lock_try "$1" "${3:-}"; do
    n=$((n + 1)); [ "$n" -ge "$max" ] && return 1; sleep 0.1
  done
}
ad_lock_release() { [ "$(readlink "$1" 2>/dev/null)" = "$(AD_ME)" ] && rm -f -- "$1"; return 0; }

# Остановка своего дерева процессов: TERM, затем KILL тем, кто не завершился за секунду.
ad_tree_pids() { local c; echo "$1"; for c in $(pgrep -P "$1" 2>/dev/null); do ad_tree_pids "$c"; done; }
ad_kill_tree() {
  local all p alive=""
  all=$(ad_tree_pids "$1")
  for p in $all; do kill -TERM "$p" 2>/dev/null; done
  sleep 0.3
  for p in $all; do kill -0 "$p" 2>/dev/null && alive="$alive $p"; done
  [ -n "$alive" ] && { sleep 1; for p in $alive; do kill -KILL "$p" 2>/dev/null; done; }
  return 0
}

# --- status.json (контракт: docs/ops/stage-25-backups.md) -------------------------------------
# Обновления сериализуются короткой блокировкой STATUS_FILE.lock (читаем актуальный файл ВНУТРИ блокировки и
# меняем только переданные поля), поэтому backup и restore не теряют поля друг друга. Блокировка не
# держится на время дампа/восстановления. Файл строго проверяется; повреждённый переименовывается в
# status.json.corrupt-<время> и не переносится в новый JSON.
AD_STATUS_KEYS="status errorCode offsite lastAttemptAt lastLocalSuccessAt lastOffsiteSuccessAt lastRestoreVerifiedAt file checksum sizeBytes"
AD_RE_TS='^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
AD_RE_FILE='^agentdesk-[A-Za-z0-9_]+-[0-9]{8}T[0-9]{6}Z\.sql\.gz$'
AD_RE_LINE='^  "([A-Za-z]+)": (null|"[^"\\]*"|[0-9]+),?$'
ad_status_valid() { # key value ("" допустим = null)
  local k=$1 v=$2
  [ -z "$v" ] && return 0
  case "$k" in
    status) [[ "$v" =~ ^(RUNNING|OK|LOCAL_ONLY|OFFSITE_FAILED|ROTATE_FAILED|FAILED)$ ]] ;;
    errorCode) [[ "$v" =~ ^[A-Z_]{3,32}$ ]] ;;
    offsite) [[ "$v" =~ ^(OK|FAILED|NOT_CONFIGURED)$ ]] ;;
    lastAttemptAt|lastLocalSuccessAt|lastOffsiteSuccessAt|lastRestoreVerifiedAt) [[ "$v" =~ $AD_RE_TS ]] ;;
    file) [[ "$v" =~ $AD_RE_FILE ]] ;;
    checksum) [[ "$v" =~ ^[0-9a-f]{64}$ ]] ;;
    sizeBytes) [[ "$v" =~ ^[0-9]{1,15}$ ]] ;;
    *) return 1 ;;
  esac
}
ad_status_reset() { local k; for k in $AD_STATUS_KEYS; do printf -v "ST_$k" '%s' ""; done; }
ad_status_read() { # заполняет ST_<ключ>; повреждённый файл убирается в сторону
  local line k v schema="" bad=0
  ad_status_reset
  [ -e "$STATUS_FILE" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in '{'|'}') continue ;; esac
    if [[ "$line" =~ $AD_RE_LINE ]]; then
      k=${BASH_REMATCH[1]}; v=${BASH_REMATCH[2]}; v=${v#\"}; v=${v%\"}; [ "$v" = null ] && v=""
      if [ "$k" = schemaVersion ]; then schema=$v
      elif [[ " $AD_STATUS_KEYS " == *" $k "* ]] && ad_status_valid "$k" "$v"; then printf -v "ST_$k" '%s' "$v"
      else bad=1; fi
    else bad=1; fi
  done < "$STATUS_FILE"
  if [ "$bad" = 1 ] || [ "$schema" != 1 ]; then
    ad_log "STATUS_CORRUPT: status.json is invalid, moved aside; starting from an empty status"
    mv -f -- "$STATUS_FILE" "$STATUS_FILE.corrupt-$(ad_stamp)" 2>/dev/null || rm -f -- "$STATUS_FILE"
    ad_status_reset
  fi
  return 0
}
ad_jstr() { if [ -z "$1" ]; then printf 'null'; else printf '"%s"' "$1"; fi; }
ad_jnum() { if [ -z "$1" ]; then printf 'null'; else printf '%s' "$1"; fi; }
ad_status_write() { # из ST_*
  local tmp="${STATUS_FILE}.tmp.$$"
  {
    printf '{\n  "schemaVersion": 1,\n'
    printf '  "status": %s,\n  "errorCode": %s,\n  "offsite": %s,\n' "$(ad_jstr "$ST_status")" "$(ad_jstr "$ST_errorCode")" "$(ad_jstr "$ST_offsite")"
    printf '  "lastAttemptAt": %s,\n  "lastLocalSuccessAt": %s,\n' "$(ad_jstr "$ST_lastAttemptAt")" "$(ad_jstr "$ST_lastLocalSuccessAt")"
    printf '  "lastOffsiteSuccessAt": %s,\n  "lastRestoreVerifiedAt": %s,\n' "$(ad_jstr "$ST_lastOffsiteSuccessAt")" "$(ad_jstr "$ST_lastRestoreVerifiedAt")"
    printf '  "file": %s,\n  "checksum": %s,\n  "sizeBytes": %s\n}\n' "$(ad_jstr "$ST_file")" "$(ad_jstr "$ST_checksum")" "$(ad_jnum "$ST_sizeBytes")"
  } > "$tmp" && mv -f -- "$tmp" "$STATUS_FILE"
}
# ad_status_set key=value ... — меняет только перечисленные поля. Код 1 — НЕ записано (вызывающий обязан это обработать).
ad_status_set() {
  local kv k v rc=0
  for kv in "$@"; do
    k=${kv%%=*}; v=${kv#*=}
    ad_status_valid "$k" "$v" || { ad_log "WRITE_FAILED: invalid status field $k"; return 1; }
  done
  ad_lock_wait "$STATUS_FILE.lock" 15 agentdesk- || { ad_log "WRITE_FAILED: status lock is busy"; return 1; }
  ad_status_read
  for kv in "$@"; do k=${kv%%=*}; v=${kv#*=}; printf -v "ST_$k" '%s' "$v"; done
  ad_status_write || { rc=1; rm -f -- "${STATUS_FILE}.tmp.$$"; ad_log "WRITE_FAILED: status.json"; }
  ad_lock_release "$STATUS_FILE.lock"
  return $rc
}

# --- проверка S3-параметров -------------------------------------------------------------------
# Возвращает: 0 — настроено и корректно; 2 — не настроено (нет credentials); 1 — настроено, но неверно.
# Устанавливает OFF_ERR (errorCode) и нормализованный OFF_PREFIX (с завершающим /).
ad_check_offsite_config() {
  OFF_ERR=""
  if [ -z "${AWS_ACCESS_KEY_ID:-}" ] || [ -z "${AWS_SECRET_ACCESS_KEY:-}" ]; then return 2; fi
  local ep=${BACKUP_S3_ENDPOINT:-} p=${BACKUP_S3_PREFIX:-}
  case "$ep" in https://*) ;; *) ad_log "CONFIG_INVALID: BACKUP_S3_ENDPOINT must start with https://"; OFF_ERR=CONFIG_INVALID; return 1 ;; esac
  case "$ep" in *@*|*' '*) ad_log "CONFIG_INVALID: BACKUP_S3_ENDPOINT must not contain credentials or spaces"; OFF_ERR=CONFIG_INVALID; return 1 ;; esac
  [ -n "${BACKUP_S3_REGION:-}" ] || { ad_log "CONFIG_INVALID: BACKUP_S3_REGION is empty"; OFF_ERR=CONFIG_INVALID; return 1; }
  [[ "${BACKUP_S3_BUCKET:-}" =~ ^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$ ]] || { ad_log "CONFIG_INVALID: BACKUP_S3_BUCKET invalid"; OFF_ERR=CONFIG_INVALID; return 1; }
  # prefix: непустой, без «..», без ведущего «/», только безопасные символы; «/» и пустой запрещены.
  p=${p#/}; p=${p%/}
  if [ -z "$p" ] || [ "$p" = "." ] || [[ "$p" == *..* ]] || [[ "$p" == *//* ]] || ! [[ "$p" =~ ^[A-Za-z0-9._/-]+$ ]]; then
    ad_log "CONFIG_INVALID: BACKUP_S3_PREFIX must be a non-empty safe path (root is forbidden)"; OFF_ERR=CONFIG_INVALID; return 1
  fi
  OFF_PREFIX="$p/"
  [ "${AD_SKIP_RECIPIENT:-0}" = 1 ] && return 0   # restore-скрипту публичный recipient не нужен
  if [ -z "${BACKUP_AGE_RECIPIENT:-}" ]; then
    ad_log "KEY_MISSING: BACKUP_AGE_RECIPIENT is empty — upload without encryption is forbidden"; OFF_ERR=KEY_MISSING; return 1
  fi
  if ! [[ "$BACKUP_AGE_RECIPIENT" =~ ^age1[0-9a-z]{40,100}$ ]]; then
    ad_log "CONFIG_INVALID: BACKUP_AGE_RECIPIENT must be a public age1... recipient (never a private key)"; OFF_ERR=KEY_MISSING; return 1
  fi
  ad_int_in BACKUP_OFFSITE_KEEP "${BACKUP_OFFSITE_KEEP:-14}" 3 365 || { OFF_ERR=CONFIG_INVALID; return 1; }
  ad_int_in BACKUP_S3_RETRIES "${BACKUP_S3_RETRIES:-3}" 1 5 || { OFF_ERR=CONFIG_INVALID; return 1; }
  ad_int_in BACKUP_RETRY_DELAY_SEC "${BACKUP_RETRY_DELAY_SEC:-5}" 0 60 || { OFF_ERR=CONFIG_INVALID; return 1; }
  ad_int_in BACKUP_S3_TIMEOUT_SEC "${BACKUP_S3_TIMEOUT_SEC:-300}" 5 3600 || { OFF_ERR=CONFIG_INVALID; return 1; }
  return 0
}

# aws с обязательной проверкой TLS-сертификата (отключать проверку нельзя; AWS_CA_BUNDLE можно задать снаружи).
ad_aws() {
  AWS_EC2_METADATA_DISABLED=true AWS_PAGER="" \
    ad_timeout "${BACKUP_S3_TIMEOUT_SEC:-300}" aws --endpoint-url "$BACKUP_S3_ENDPOINT" --region "$BACKUP_S3_REGION" \
    --cli-connect-timeout 10 --cli-read-timeout 60 "$@"
}
