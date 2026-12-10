#!/usr/bin/env bash
# Локальна перевірка supabase/insights.sql на чистому Postgres 16 з заглушкою Supabase.
# Запуск: bash tools/db-test/run.sh   (потрібні initdb/pg_ctl/psql у PATH або PG_BIN)
set -euo pipefail
cd "$(dirname "$0")/../.."
PG_BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
TMP="$(mktemp -d)"
RUNAS=()
if [ "$(id -u)" = "0" ]; then
  id pgtest >/dev/null 2>&1 || useradd -M pgtest
  chown pgtest "$TMP"; chmod 755 "$TMP"
  RUNAS=(runuser -u pgtest --)
fi
"${RUNAS[@]}" "$PG_BIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
"${RUNAS[@]}" "$PG_BIN/pg_ctl" -D "$TMP/data" -o "-k $TMP -p 54329 -c listen_addresses=''" -w start >/dev/null
trap '"${RUNAS[@]}" "$PG_BIN/pg_ctl" -D "$TMP/data" -m fast stop >/dev/null; rm -rf "$TMP"' EXIT
PSQL=("$PG_BIN/psql" -h "$TMP" -p 54329 -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -f tools/db-test/stub-supabase.sql
"${PSQL[@]}" -f supabase/insights.sql
"${PSQL[@]}" -f supabase/insights.sql   # повторний запуск має пройти без помилок
"${PSQL[@]}" -o /dev/null -f tools/db-test/insights.test.sql
echo "insights.sql: OK"
