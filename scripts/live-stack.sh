#!/usr/bin/env bash
# Runs signed-in mode against real Postgres + PostgREST, with a small stand-in for Supabase Auth.
# Needs: Postgres binaries, and POSTGREST=/path/to/postgrest
set -euo pipefail
cd "$(dirname "$0")/.."; ROOT=$PWD
BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1 || true); [ -n "$BIN" ] && PATH="$BIN:$PATH"
D=$(mktemp -d); RUN=(); if [ "$(id -u)" = 0 ]; then chown postgres "$D"; RUN=(runuser -u postgres --); fi
trap 'kill $(jobs -p) 2>/dev/null || true; "${RUN[@]}" env PATH="$PATH" pg_ctl -D "$D/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$D"' EXIT
cd /tmp
"${RUN[@]}" env PATH="$PATH" initdb -D "$D/db" -A trust -U postgres >/dev/null
"${RUN[@]}" env PATH="$PATH" pg_ctl -D "$D/db" -o "-p 54998 -k $D -c listen_addresses=127.0.0.1" -w -l "$D/log" start >/dev/null
cd "$ROOT"
P=(psql -h "$D" -p 54998 -U postgres -v ON_ERROR_STOP=1 -q)
"${P[@]}" -f tests/sql/supabase-stub.sql -f supabase/migrations/0001_init.sql -f supabase/migrations/0003_guide.sql -f supabase/migrations/0004_autopilot.sql -f supabase/migrations/0005_assistant.sql -f supabase/migrations/0006_marketing.sql -f supabase/migrations/0008_shopify.sql -f supabase/migrations/0009_account.sql -f supabase/migrations/0010_health.sql -f supabase/migrations/0011_app_keys.sql -f supabase/migrations/0012_manager.sql -f supabase/migrations/0013_video_studio.sql -f supabase/migrations/0014_gemini_chat.sql
"${P[@]}" -c "create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;" \
  -c "create or replace function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid \$\$;"
export JWT_SECRET=test-secret-that-is-at-least-32-characters DB_SOCKET="$D"
PGRST_DB_URI="postgres://authenticator@127.0.0.1:54998/postgres" PGRST_DB_SCHEMAS=public PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET=$JWT_SECRET PGRST_SERVER_PORT=54997 "${POSTGREST:-postgrest}" >/dev/null 2>"$D/pgrst.log" &
node scripts/live-test.mjs
