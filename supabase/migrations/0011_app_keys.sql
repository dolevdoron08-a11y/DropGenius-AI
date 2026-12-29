-- Keys for outside services, saved from "Check my setup". Encrypted by the server before they get here. Only the server can read them.
create table if not exists public.app_keys (
  name text primary key,
  secret_encrypted text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_keys enable row level security;
revoke all on public.app_keys from anon, authenticated;
grant select, insert, update, delete on public.app_keys to service_role;
