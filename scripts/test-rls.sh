#!/usr/bin/env bash
# Applies the migration to a throwaway Postgres and proves the security rules hold.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1 || true); [ -n "$BIN" ] && PATH="$BIN:$PATH"
D=$(mktemp -d); RUN=(); if [ "$(id -u)" = 0 ]; then chown postgres "$D"; RUN=(runuser -u postgres --); fi
trap '"${RUN[@]}" env PATH="$PATH" pg_ctl -D "$D/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$D"' EXIT
cd /tmp
"${RUN[@]}" env PATH="$PATH" initdb -D "$D/db" -A trust -U postgres >/dev/null
"${RUN[@]}" env PATH="$PATH" pg_ctl -D "$D/db" -o "-p 54999 -k $D -c listen_addresses=''" -w -l "$D/log" start >/dev/null
cd - >/dev/null
P=(psql -h "$D" -p 54999 -U postgres -v ON_ERROR_STOP=1 -q)
"${P[@]}" -f tests/sql/supabase-stub.sql
"${P[@]}" -f supabase/migrations/0001_init.sql -f supabase/migrations/0003_guide.sql -f supabase/migrations/0004_autopilot.sql -f supabase/migrations/0005_assistant.sql -f supabase/migrations/0006_marketing.sql -f supabase/migrations/0008_shopify.sql -f supabase/migrations/0009_account.sql -f supabase/migrations/0010_health.sql -f supabase/migrations/0011_app_keys.sql -f supabase/migrations/0012_manager.sql -f supabase/migrations/0013_video_studio.sql -f supabase/migrations/0014_gemini_chat.sql
"${P[@]}" -f tests/sql/rls.sql
