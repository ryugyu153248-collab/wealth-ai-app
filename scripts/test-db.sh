#!/usr/bin/env bash
# รัน integration test ของฐานข้อมูลบน PostgreSQL ชั่วคราว (ไม่ต้องใช้ Docker)
# ถ้าเครื่องคุณมี Docker + Supabase CLI ให้ใช้: supabase start && TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres npx vitest run tests/db
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd)"
# ถ้ามี TEST_DATABASE_URL อยู่แล้ว (เช่น Postgres service ใน CI) ใช้อันนั้นแทนการสร้าง cluster ชั่วคราว
if [ -n "${TEST_DATABASE_URL:-}" ]; then
  psql_() { psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@"; }
  psql_ -c "drop schema if exists public cascade; create schema public; drop schema if exists auth cascade; drop schema if exists storage cascade;"
  psql_ -f tests/db/auth_shim.sql
  for f in supabase/migrations/*.sql; do echo "apply $f"; psql_ -f "$f"; done
  exec npx vitest run tests/db "$@"
fi
PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
PORT="${TEST_PG_PORT:-54329}"
DIR="$(mktemp -d /tmp/wealthai-pg.XXXXXX)"
chmod 755 "$DIR"
RUNAS=""
if [ "$(id -u)" = "0" ]; then chown postgres "$DIR"; RUNAS="runuser -u postgres --"; fi

cleanup() { $RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$DIR"; }
trap cleanup EXIT

$RUNAS "$PGBIN/initdb" -D "$DIR/data" -U postgres --auth=trust >/dev/null
$RUNAS "$PGBIN/pg_ctl" -D "$DIR/data" -o "-p $PORT -k $DIR -c listen_addresses=127.0.0.1" -l "$DIR/log" -w start >/dev/null

export TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:$PORT/postgres"
psql_() { psql "$TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@"; }
psql_ -f tests/db/auth_shim.sql
for f in supabase/migrations/*.sql; do echo "apply $f"; psql_ -f "$f"; done

npx vitest run tests/db "$@"
