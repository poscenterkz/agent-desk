#!/bin/sh
set -e

BACKUP_DIR="/backups"
INTERVAL_HOURS="${BACKUP_INTERVAL_HOURS:-24}"
INTERVAL_SECONDS=$((INTERVAL_HOURS * 3600))
MAX_BACKUPS=7

mkdir -p "$BACKUP_DIR"

echo "=== Backup service started. Target: ${POSTGRES_HOST}:${POSTGRES_DB} every ${INTERVAL_HOURS}h ==="

while true; do
  TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
  BACKUP_FILE="${BACKUP_DIR}/backup_${POSTGRES_DB}_${TIMESTAMP}.sql.gz"

  echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Starting backup: ${BACKUP_FILE}..."

  export PGPASSWORD="${POSTGRES_PASSWORD}"
  if pg_dump -h "${POSTGRES_HOST}" -U "${POSTGRES_USER}" -d "${POSTGRES_DB}" | gzip > "${BACKUP_FILE}"; then
    echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Backup successful. Size: $(du -h "${BACKUP_FILE}" | cut -f1)"
  else
    echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] ERROR: pg_dump failed!"
    rm -f "${BACKUP_FILE}"
  fi
  unset PGPASSWORD

  # Keep only the last 7 backups
  TOTAL_COUNT=$(ls -1 "${BACKUP_DIR}"/backup_${POSTGRES_DB}_*.sql.gz 2>/dev/null | wc -l)
  if [ "$TOTAL_COUNT" -gt "$MAX_BACKUPS" ]; then
    TO_REMOVE=$((TOTAL_COUNT - MAX_BACKUPS))
    echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Rotating backups: removing oldest ${TO_REMOVE} file(s)..."
    ls -1tr "${BACKUP_DIR}"/backup_${POSTGRES_DB}_*.sql.gz 2>/dev/null | head -n "$TO_REMOVE" | while read -r old_file; do
      if [ -f "$old_file" ]; then
        echo "Deleted: $old_file"
        rm -f "$old_file"
      fi
    done
  fi

  echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Next backup in ${INTERVAL_HOURS}h (${INTERVAL_SECONDS}s)..."
  sleep "$INTERVAL_SECONDS" &
  wait $!
done
