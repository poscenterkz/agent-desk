#!/bin/bash
set -u -o pipefail
PGDATA=/tmp/pgdata; export PATH=/work/bin:$PATH
fail() { echo "FAIL: $*"; exit 1; }
initdb -D "$PGDATA" -A trust >/dev/null && pg_ctl -D "$PGDATA" -o "-p 5433 -c listen_addresses=127.0.0.1" -w -l /tmp/pg.log start >/dev/null || fail "postgres start"
P="psql -h 127.0.0.1 -p 5433 -U postgres -v ON_ERROR_STOP=1 -qAt"
$P -d postgres -c "create database agentdesk_synth" || fail createdb
$P -d agentdesk_synth <<'SQL' || fail seed
create table companies(id serial primary key, name text not null);
create table messages(id serial primary key, company_id int references companies(id), body text, created timestamptz default '2020-01-01');
insert into companies(name) select 'company ' || g || ' ёжик' from generate_series(1,50) g;
insert into messages(company_id, body) select (g % 50) + 1, repeat('синтетика ', 20) || g from generate_series(1,2000) g;
SQL
age-keygen -o /tmp/key.txt 2>/dev/null; REC=$(grep -o 'age1[0-9a-z]*' /tmp/key.txt | head -1)
age-keygen -o /tmp/wrongkey.txt 2>/dev/null
mkdir -p /tmp/backups /tmp/s3
COMMON="POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=5433 POSTGRES_USER=postgres POSTGRES_DB=agentdesk_synth BACKUP_DIR=/tmp/backups BACKUP_MIN_FREE_MB=10"
env $COMMON FAKE_S3_DIR=/tmp/s3 AWS_ACCESS_KEY_ID=AKIAFAKEFAKE AWS_SECRET_ACCESS_KEY=fake BACKUP_S3_ENDPOINT=https://s3.example.invalid \
  BACKUP_S3_REGION=r BACKUP_S3_BUCKET=test-bucket BACKUP_S3_PREFIX=agentdesk-it BACKUP_AGE_RECIPIENT="$REC" bash /work/ops/backups/agentdesk-backup.sh once \
  || fail "backup exit code"
grep -q '"status": "OK"' /tmp/backups/status.json || { cat /tmp/backups/status.json; fail "status not OK"; }
OBJ=$(ls /tmp/s3/test-bucket/agentdesk-it/*.sql.gz.age); head -c 40 "$OBJ" | grep -q 'age-encryption.org' || fail "object is not an age file"
echo "uploaded encrypted object: $(basename "$OBJ") $(wc -c < "$OBJ") bytes"
RENV="$COMMON RESTORE_PGHOST=localhost RESTORE_PGPORT=5433 RESTORE_PGUSER=postgres FAKE_S3_DIR=/tmp/s3 AWS_ACCESS_KEY_ID=AKIAFAKEFAKE AWS_SECRET_ACCESS_KEY=fake \
  BACKUP_S3_ENDPOINT=https://s3.example.invalid BACKUP_S3_REGION=r BACKUP_S3_BUCKET=test-bucket BACKUP_S3_PREFIX=agentdesk-it"
# 1) неправильный ключ -> отказ, БД не создаётся
env $RENV bash /work/ops/backups/agentdesk-restore.sh --source s3:latest --source-db agentdesk_synth --age-identity /tmp/wrongkey.txt --target-db restore_wrong --execute && fail "wrong key accepted"
[ -z "$($P -d postgres -c "select 1 from pg_database where datname='restore_wrong'")" ] || fail "db created with wrong key"
# 2) повреждённый объект -> CHECKSUM_MISMATCH
cp "$OBJ" /tmp/obj.bak; printf 'X' >> "$OBJ"
OUT=$(env $RENV bash /work/ops/backups/agentdesk-restore.sh --source s3:latest --source-db agentdesk_synth --age-identity /tmp/key.txt --target-db restore_bad --execute 2>&1)
echo "$OUT" | grep -q CHECKSUM_MISMATCH || { echo "$OUT"; fail "tampered object not detected"; }
cp /tmp/obj.bak "$OBJ"
# 3) настоящее восстановление
KEEP_DB=1 env $RENV bash /work/ops/backups/agentdesk-restore.sh --source s3:latest --source-db agentdesk_synth --age-identity /tmp/key.txt --target-db restore_synth --execute || fail "restore"
grep -q '"lastRestoreVerifiedAt": "20' /tmp/backups/status.json || fail "lastRestoreVerifiedAt not set"
for q in "select count(*) from companies" "select count(*) from messages" "select md5(string_agg(name,',' order by id)) from companies" \
         "select md5(string_agg(body,',' order by id)) from messages"; do
  a=$($P -d agentdesk_synth -c "$q"); b=$($P -d restore_synth -c "$q"); [ "$a" = "$b" ] && echo "match: $q -> $a" || fail "mismatch: $q ($a vs $b)"
done
echo "INTEGRATION OK"
pg_ctl -D "$PGDATA" -m fast stop >/dev/null
