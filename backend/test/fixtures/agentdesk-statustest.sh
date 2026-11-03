#!/usr/bin/env bash
# Вспомогательный скрипт теста: имя содержит "agentdesk-", чтобы проверка владельца блокировки по /proc его узнавала.
# usage: agentdesk-statustest.sh <status-file> <repeat> key=value...
set -u
. "$(dirname "${BASH_SOURCE[0]}")/../../ops/backups/lib.sh"
STATUS_FILE=$1; n=$2; shift 2
i=0; rc=0
while [ "$i" -lt "$n" ]; do ad_status_set "$@" || rc=1; i=$((i + 1)); done
exit $rc
