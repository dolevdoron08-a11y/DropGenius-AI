-- Full autopilot: finds products, checks them, writes the page, puts them in the store, and takes out what doesn't sell.
alter table public.autopilot_settings add column if not exists usd_rate_auto boolean not null default true, add column if not exists usd_rate_at timestamptz;
create table if not exists public.manager_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  enabled boolean not null default false,
  enabled_by uuid,
  enabled_at timestamptz,
  kinds text[] not null default '{}',
  products_target int not null default 5 check (products_target between 1 and 50),
  per_week int not null default 3 check (per_week between 1 and 20),
  max_price numeric(12,2) not null default 40 check (max_price > 0),
  min_profit numeric(12,2) not null default 5 check (min_profit >= 0),
  max_days int not null default 15 check (max_days between 1 and 60),
  swap_days int not null default 30 check (swap_days between 0 and 365),
  ask_first boolean not null default false,
  orders text not null default 'test' check (orders in ('off','test','live')),
  marketing boolean not null default true,
  orders_started timestamptz,
  marketing_started timestamptz,
  queue jsonb not null default '[]',
  pages jsonb not null default '{}',
  waiting text,
  last_tick_at timestamptz,
  last_find_at timestamptz,
  last_review_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.manager_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  ref text not null,
  title text not null,
  why text,
  stage text not null check (stage in ('write','link','publish','asking','live','skipped','removed','failed')),
  reason text,
  product_id uuid,
  vid text,
  label text,
  approval_id uuid,
  live_at timestamptz,
  tries int not null default 0,
  next_run_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, ref),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id) on delete set null (product_id)
);
create index if not exists manager_items_stage on public.manager_items (workspace_id, stage);
do $$ declare t text; begin
  foreach t in array array['manager_settings','manager_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('drop policy if exists member_read on public.%I', t);
    execute format('create policy member_read on public.%I for select to authenticated using (private.is_member(workspace_id))', t);
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
end $$;
