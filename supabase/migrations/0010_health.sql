-- Health: when the clock last ran and what went wrong, and the name of a similar item found while comparing sellers.
alter table public.supplier_quotes add column if not exists label text;
comment on column public.supplier_quotes.label is 'Set on a similar item from another seller. It is never chosen automatically, because it may not be the same thing.';

-- About the whole app, not about one business, so only the server can see it.
create table if not exists public.system_health (
  id text primary key,
  at timestamptz not null default now(),
  detail jsonb not null default '{}'
);
alter table public.system_health enable row level security;
revoke all on public.system_health from anon, authenticated;
grant select, insert, update, delete on public.system_health to service_role;
