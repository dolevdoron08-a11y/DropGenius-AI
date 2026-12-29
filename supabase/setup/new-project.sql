-- DropGenius AI: complete database setup for a NEW Supabase project.
-- Paste all of this into Supabase > SQL Editor and press Run, once. If anything fails, nothing is changed.
begin;

-- ==== 0001_init.sql
-- DropGenius AI: core schema, Row Level Security and server-only functions.
-- Rule of thumb: members can read everything in their workspace and edit drafts.
-- Approvals, plans, audit logs, credentials and "it happened in the outside world"
-- columns can only be written by the server (service_role).

create schema if not exists private;

-- ---------------------------------------------------------------- tables
create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  created_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  owner_id uuid not null references public.users(id) on delete cascade,
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  target_market text not null default 'United States',
  emergency_stop boolean not null default false,
  emergency_reason text,
  emergency_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','admin','member')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on public.workspace_members (user_id);

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  platform text not null default 'shopify',
  name text not null,
  domain text not null,
  status text not null default 'connected' check (status in ('connected','disconnected','error')),
  scopes text,
  last_synced_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);
-- one live connection per shop, so webhooks always resolve to a single workspace
create unique index stores_live_domain on public.stores (platform, domain) where status = 'connected' and not is_demo;

create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  platform text not null default 'manual',
  url text,
  country text,
  contact_email text,
  notes text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, id)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null,
  niche text,
  market text,
  description text,
  page jsonb,
  seo_title text,
  seo_description text,
  tags text[] not null default '{}',
  image_urls text[] not null default '{}',
  price numeric(12,2) not null default 0 check (price >= 0),
  unit_cost numeric(12,2) not null default 0 check (unit_cost >= 0),
  shipping_cost numeric(12,2) not null default 0 check (shipping_cost >= 0),
  fee_percent numeric(5,2) not null default 2.9 check (fee_percent between 0 and 100),
  fee_fixed numeric(12,2) not null default 0.30 check (fee_fixed >= 0),
  ad_cost numeric(12,2) not null default 0 check (ad_cost >= 0),
  ship_days_min int,
  ship_days_max int,
  supplier_id uuid,
  competitors jsonb not null default '[]',
  evidence jsonb not null default '{}',
  source text not null default 'manual' check (source in ('manual','demo','ai_estimate','supplier_api','shopify')),
  status text not null default 'draft' check (status in ('draft','ready','published','simulated','archived')),
  external_id text,
  external_url text,
  published_at timestamptz,
  inventory_qty int,
  reorder_point int not null default 10,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, supplier_id) references public.suppliers(workspace_id, id) on delete set null (supplier_id)
);
create index on public.products (workspace_id, created_at desc);

create table public.supplier_quotes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid not null,
  supplier_id uuid not null,
  unit_cost numeric(12,2) not null check (unit_cost >= 0),
  shipping_cost numeric(12,2) not null default 0 check (shipping_cost >= 0),
  shipping_known boolean not null default true,
  days_min int,
  days_max int,
  moq int not null default 1,
  source text not null default 'manual',
  external_ref text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id) on delete cascade,
  foreign key (workspace_id, supplier_id) references public.suppliers(workspace_id, id) on delete cascade
);
create index on public.supplier_quotes (workspace_id, product_id);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  store_id uuid,
  external_id text,
  order_number text not null,
  customer_name text,
  customer_email text,
  shipping_country text,
  product_id uuid,
  supplier_id uuid,
  line_items jsonb not null default '[]',
  quantity int not null default 1 check (quantity > 0),
  total numeric(12,2) not null default 0,
  refunded_total numeric(12,2) not null default 0,
  cost_total numeric(12,2),
  currency text not null default 'USD',
  status text not null default 'new' check (status in ('new','supplier_approved','supplier_ordered','shipped','delivered','cancelled','refunded')),
  tracking_number text,
  carrier text,
  supplier_order_ref text,
  exception text,
  source text not null default 'manual',
  placed_at timestamptz not null default now(),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, external_id),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id) on delete set null (product_id),
  foreign key (workspace_id, supplier_id) references public.suppliers(workspace_id, id) on delete set null (supplier_id),
  foreign key (workspace_id, store_id) references public.stores(workspace_id, id) on delete set null (store_id)
);
create index on public.orders (workspace_id, placed_at desc);

create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid,
  name text not null,
  platform text not null default 'meta',
  objective text not null default 'OUTCOME_SALES',
  daily_budget numeric(12,2) not null default 0 check (daily_budget >= 0),
  days int not null default 7 check (days between 1 and 90),
  audience text,
  copy jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft','created_paused','simulated','ended')),
  external_id text,
  spend numeric(12,2) not null default 0,
  impressions int not null default 0,
  clicks int not null default 0,
  conversions int not null default 0,
  revenue numeric(12,2) not null default 0,
  metrics_synced_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id) on delete set null (product_id)
);
create index on public.campaigns (workspace_id, created_at desc);

create table public.ai_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_by uuid references public.users(id) on delete set null,
  title text not null,
  command text not null,
  reply text,
  provider text not null default 'demo',
  steps jsonb not null default '[]',
  context jsonb not null default '{}',
  status text not null default 'planned' check (status in ('answered','planned','running','completed','failed','cancelled')),
  version int not null default 0,
  locked_until timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create index on public.ai_tasks (workspace_id, created_at desc);

create table public.generated_assets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid,
  task_id uuid,
  kind text not null check (kind in ('video','social_post','product_page','insight')),
  title text not null,
  content jsonb not null default '{}',
  channel text,
  scheduled_for date,
  provider text not null default 'demo',
  model text,
  external_job_id text,
  external_status text,
  output_url text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id) on delete set null (product_id),
  foreign key (workspace_id, task_id) references public.ai_tasks(workspace_id, id) on delete set null (task_id)
);
create index on public.generated_assets (workspace_id, kind, created_at desc);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  task_id uuid,
  action_type text not null check (action_type in ('publish_product','launch_campaign','place_supplier_order','issue_refund','send_customer_message')),
  title text not null,
  summary text not null,
  payload jsonb not null,
  payload_hash text not null,
  entity_table text,
  entity_id uuid,
  amount numeric(12,2),
  currency text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','executing','executed','failed','unknown','cancelled','expired')),
  requested_by uuid references public.users(id) on delete set null,
  requested_via text not null default 'user' check (requested_via in ('user','assistant')),
  decided_by uuid references public.users(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  executed_at timestamptz,
  result jsonb,
  error text,
  idempotency_key text not null,
  expires_at timestamptz not null default now() + interval '7 days',
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, idempotency_key),
  foreign key (workspace_id, task_id) references public.ai_tasks(workspace_id, id) on delete set null (task_id)
);
create index on public.approvals (workspace_id, status, created_at desc);
-- the same thing can't be waiting for approval twice
create unique index approvals_one_open on public.approvals (workspace_id, action_type, entity_id)
  where status in ('pending','approved','executing') and entity_id is not null;

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','growth','scale')),
  status text not null default 'active',
  stripe_customer_id text,
  stripe_subscription_id text unique,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_id uuid,
  actor_type text not null default 'user' check (actor_type in ('user','assistant','system','webhook')),
  action text not null,
  summary text not null,
  entity_table text,
  entity_id uuid,
  metadata jsonb not null default '{}',
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.activity_logs (workspace_id, created_at desc);

-- server-only tables ------------------------------------------------------
create table public.integration_credentials (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  provider text not null,
  account_ref text,
  secret_encrypted text not null,
  expires_at timestamptz,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, provider)
);

create table public.webhook_events (
  provider text not null,
  event_id text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

create table public.usage_counters (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  period text not null,
  metric text not null,
  used int not null default 0,
  primary key (workspace_id, period, metric)
);

create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  hits int not null default 0
);

-- ---------------------------------------------------------------- functions
create function private.member_role(ws uuid) returns text
language sql stable security definer set search_path = '' as
$$ select role from public.workspace_members where workspace_id = ws and user_id = (select auth.uid()) $$;

create function private.is_member(ws uuid) returns boolean
language sql stable security definer set search_path = '' as
$$ select private.member_role(ws) is not null $$;

create function private.touch() returns trigger language plpgsql set search_path = '' as
$$ begin new.updated_at := now(); return new; end $$;

-- New sign-up: profile + workspace + ownership + free plan, in one transaction.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare ws uuid; display text;
begin
  display := left(coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1)), 60);
  insert into public.users (id, email, full_name) values (new.id, new.email, display);
  insert into public.workspaces (name, owner_id) values (display || '''s workspace', new.id) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, new.id, 'owner');
  insert into public.subscriptions (workspace_id) values (ws);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Browser sessions can edit drafts, but can never claim that something was
-- published, ordered, refunded or launched. Only the server records that.
create function private.guard_external_state() returns trigger
language plpgsql set search_path = '' as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  col text; locked text[] := case tg_table_name
    when 'products'  then array['external_id','external_url','published_at']
    when 'campaigns' then array['external_id','spend','impressions','clicks','conversions','revenue','metrics_synced_at']
    when 'orders'    then array['external_id','refunded_total']
    when 'generated_assets' then array['external_job_id','external_status','output_url'] end;
  s_new text := n->>'status'; s_old text := o->>'status';
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  foreach col in array locked loop
    if tg_op = 'UPDATE' and (n->col) is distinct from (o->col)
       or tg_op = 'INSERT' and coalesce(n->>col,'0') not in ('0','0.00') then
      raise exception 'Column % is set by the server only', col using errcode = '42501';
    end if;
  end loop;
  if s_new is distinct from s_old and (
       (tg_table_name = 'products'  and (s_new in ('published','simulated')))
    or (tg_table_name = 'campaigns' and (s_new in ('created_paused','simulated')))
    or (tg_table_name = 'orders'    and (s_new in ('supplier_approved','refunded')))
    -- a supplier order can only be recorded once the approval was granted
    or (tg_table_name = 'orders' and s_new = 'supplier_ordered' and s_old is distinct from 'supplier_approved')
  ) then
    raise exception 'Status % needs an approved request', s_new using errcode = '42501';
  end if;
  return new;
end $$;

-- Approvals: what was approved is what runs, and no one skips a step (not even the server).
create function private.guard_approval() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'pending' then raise exception 'Approvals start as pending'; end if;
    return new;
  end if;
  if (new.payload, new.payload_hash, new.action_type, new.amount, new.entity_id, new.workspace_id, new.idempotency_key)
     is distinct from
     (old.payload, old.payload_hash, old.action_type, old.amount, old.entity_id, old.workspace_id, old.idempotency_key) then
    raise exception 'An approval request cannot be edited after it is created';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'pending'   and new.status in ('approved','rejected','cancelled','expired'))
    or (old.status = 'approved'  and new.status in ('executing','cancelled'))
    or (old.status = 'executing' and new.status in ('executed','failed','unknown'))
    or (old.status = 'failed'    and new.status in ('executing','cancelled'))
    or (old.status = 'unknown'   and new.status = 'cancelled')) then
    raise exception 'Approval cannot go from % to %', old.status, new.status;
  end if;
  if new.status = 'approved' and new.decided_by is null then raise exception 'An approval needs a person'; end if;
  return new;
end $$;

create function private.no_update() returns trigger language plpgsql set search_path = '' as
$$ begin raise exception 'Activity logs are append-only'; end $$;

create trigger guard before insert or update on public.products  for each row execute function private.guard_external_state();
create trigger guard before insert or update on public.campaigns for each row execute function private.guard_external_state();
create trigger guard before insert or update on public.orders    for each row execute function private.guard_external_state();
create trigger guard before insert or update on public.generated_assets for each row execute function private.guard_external_state();
create trigger guard before insert or update on public.approvals for each row execute function private.guard_approval();
create trigger append_only before update on public.activity_logs for each row execute function private.no_update();
do $$ declare t text; begin
  foreach t in array array['products','orders','campaigns','ai_tasks','generated_assets','approvals','subscriptions','integration_credentials'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
end $$;

-- Atomic fixed-window rate limit. True = allowed.
create function public.consume_rate_limit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql set search_path = '' as $$
declare h int;
begin
  insert into public.rate_limits as r (key, window_start, hits) values (p_key, now(), 1)
  on conflict (key) do update set
    hits = case when r.window_start < now() - make_interval(secs => p_window_seconds) then 1 else r.hits + 1 end,
    window_start = case when r.window_start < now() - make_interval(secs => p_window_seconds) then now() else r.window_start end
  returning hits into h;
  return h <= p_limit;
end $$;

-- Atomic monthly quota. True = reserved. Use a negative amount to give it back.
create function public.consume_usage(p_workspace uuid, p_metric text, p_amount int, p_limit int) returns boolean
language plpgsql set search_path = '' as $$
declare p text := to_char(now() at time zone 'utc', 'YYYY-MM'); ok int;
begin
  insert into public.usage_counters values (p_workspace, p, p_metric, 0) on conflict do nothing;
  update public.usage_counters set used = greatest(0, used + p_amount)
   where workspace_id = p_workspace and period = p and metric = p_metric
     and (p_amount < 0 or used + p_amount <= p_limit)
  returning used into ok;
  return ok is not null;
end $$;

-- ---------------------------------------------------------------- access
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on function private.member_role(uuid), private.is_member(uuid) to authenticated;
grant all on all tables in schema public to service_role;
grant execute on function public.consume_rate_limit(text,int,int), public.consume_usage(uuid,text,int,int) to service_role;

do $$ declare t text; begin
  foreach t in array array['users','workspaces','workspace_members','stores','suppliers','products','supplier_quotes','orders','campaigns','ai_tasks','generated_assets','approvals','subscriptions','activity_logs','integration_credentials','webhook_events','usage_counters','rate_limits'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  -- members can read
  foreach t in array array['workspace_members','stores','suppliers','products','supplier_quotes','orders','campaigns','ai_tasks','generated_assets','approvals','subscriptions','activity_logs','usage_counters'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy member_read on public.%I for select to authenticated using (private.is_member(workspace_id))', t);
  end loop;
  -- members can edit working data
  foreach t in array array['suppliers','products','supplier_quotes','orders','campaigns','generated_assets'] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
    execute format('create policy member_insert on public.%I for insert to authenticated with check (private.is_member(workspace_id))', t);
    execute format('create policy member_update on public.%I for update to authenticated using (private.is_member(workspace_id)) with check (private.is_member(workspace_id))', t);
    execute format('create policy member_delete on public.%I for delete to authenticated using (private.is_member(workspace_id))', t);
  end loop;
end $$;

grant select on public.users, public.workspaces to authenticated;
create policy self_read on public.users for select to authenticated using (id = (select auth.uid()));
create policy member_read on public.workspaces for select to authenticated using (private.is_member(id));

-- ==== 0002_storage.sql
-- Public bucket for product photos (Shopify has to be able to download them).
-- Files live under <workspace_id>/..., and only that workspace's members can write there.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy "members upload product images" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and private.is_member(((storage.foldername(name))[1])::uuid));
create policy "members delete product images" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and private.is_member(((storage.foldername(name))[1])::uuid));

-- ==== 0003_guide.sql
-- Remembers which product the simple step-by-step screens are working on.
alter table public.workspaces add column if not exists guide jsonb not null default '{}';

-- ==== 0004_autopilot.sql
-- Autopilot: buys from the supplier, follows the parcel and tells the customer, inside limits an owner sets.
-- Browsers can read these tables for their own workspace. Only the server can write them.

alter table public.orders
  add column if not exists autopilot text check (autopilot in ('queued','watching','held','manual','done')),
  add column if not exists hold_code text,
  add column if not exists allowed text[] not null default '{}',
  add column if not exists next_run_at timestamptz,
  add column if not exists run_lock timestamptz,
  add column if not exists tries int not null default 0,
  add column if not exists fulfillment_id text,
  add column if not exists shipped_at timestamptz,
  add column if not exists delivered_at timestamptz,
  add column if not exists delay_told_at timestamptz;
alter table public.orders add constraint orders_ws_id unique (workspace_id, id);
create index if not exists orders_due on public.orders (workspace_id, next_run_at) where autopilot in ('queued','watching','held');

create table public.autopilot_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  enabled boolean not null default false,
  enabled_by uuid,
  enabled_at timestamptz,
  mode text not null default 'test' check (mode in ('test','live')),
  max_order numeric(12,2) not null default 50 check (max_order > 0),
  max_day numeric(12,2) not null default 200 check (max_day > 0),
  max_month numeric(12,2) not null default 2000 check (max_month > 0),
  min_profit numeric(12,2) not null default 1,
  usd_rate numeric(14,6) check (usd_rate > 0),
  max_days int not null default 20 check (max_days between 1 and 90),
  max_units int not null default 5 check (max_units between 1 and 1000),
  use_backups boolean not null default true,
  sync_stock boolean not null default true,
  raise_prices boolean not null default false,
  tell_customers boolean not null default true,
  answer_customers boolean not null default true,
  refund_max numeric(12,2) not null default 0 check (refund_max >= 0),
  time_zone text not null default 'UTC',
  report_hour int not null default 18 check (report_hour between 0 and 23),
  last_tick_at timestamptz,
  last_store_check_at timestamptz,
  last_catalog_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Exactly which supplier item is bought for a product. position 0 is the main one, the rest are approved backups.
create table public.supplier_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid not null,
  store_variant_id text,
  provider text not null default 'cj',
  supplier_product_id text not null,
  supplier_variant_id text not null,
  label text not null,
  position int not null default 0,
  unit_cost numeric(12,2),
  stock int,
  checked_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique nulls not distinct (workspace_id, product_id, store_variant_id, provider, supplier_variant_id),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id) on delete cascade
);
create index on public.supplier_links (workspace_id, product_id, position);

create table public.supplier_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  order_id uuid not null,
  provider text not null default 'cj',
  request_key text not null,
  attempt int not null default 1,
  status text not null default 'claimed' check (status in ('claimed','created','paying','paid','shipped','delivered','failed','cancelled')),
  test boolean not null default false,
  items jsonb not null default '[]',
  shipping_method text,
  from_country text,
  quoted numeric(12,2) not null default 0,
  amount numeric(12,2),
  reserved_at timestamptz,
  paid_at timestamptz,
  external_id text,
  shipment_id text,
  pay_id text,
  tracking_number text,
  tracking_url text,
  carrier text,
  error text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, request_key),
  foreign key (workspace_id, order_id) references public.orders(workspace_id, id)
);
-- The rule that makes double buying impossible: one live purchase per customer order.
create unique index supplier_orders_one_live on public.supplier_orders (order_id) where status not in ('failed','cancelled');
create index on public.supplier_orders (workspace_id, reserved_at);

create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  key text not null,
  kind text not null,
  message text not null,
  order_id uuid,
  product_id uuid,
  detail jsonb not null default '{}',
  resolved_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index alerts_one_open on public.alerts (workspace_id, key) where resolved_at is null;

create table public.support_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  order_id uuid,
  email text not null,
  body text not null,
  intent text not null,
  reply text not null,
  outcome text not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.support_messages (workspace_id, created_at desc);

create table public.daily_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  day date not null,
  facts jsonb not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, day)
);

-- Checks the limits and marks the purchase as "paying" in one locked step, so two purchases can't squeeze past a limit together.
create function public.reserve_spend(p_workspace uuid, p_purchase uuid, p_amount numeric, p_allowed boolean) returns text
language plpgsql set search_path = '' as $$
declare s public.autopilot_settings; so public.supplier_orders; d numeric; m numeric;
begin
  select * into s from public.autopilot_settings where workspace_id = p_workspace for update;
  if not found or not s.enabled then return 'off'; end if;
  if (select emergency_stop from public.workspaces where id = p_workspace) then return 'stopped'; end if;
  select * into so from public.supplier_orders where id = p_purchase and workspace_id = p_workspace for update;
  if not found or so.status <> 'created' or so.pay_id is null then return 'busy'; end if;
  if p_amount is null or p_amount <= 0 then return 'busy'; end if;
  if not p_allowed then
    if p_amount > s.max_order then return 'over_order'; end if;
    select coalesce(sum(amount) filter (where reserved_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'), 0),
           coalesce(sum(amount), 0) into d, m
      from public.supplier_orders
     where workspace_id = p_workspace and test = so.test and reserved_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
    if d + p_amount > s.max_day then return 'over_day'; end if;
    if m + p_amount > s.max_month then return 'over_month'; end if;
  end if;
  update public.supplier_orders set status = 'paying', amount = p_amount, reserved_at = now() where id = p_purchase;
  return 'ok';
end $$;

-- A purchase moves forward only. Once money may have left, it can never go back to a state that would buy again.
create function private.guard_purchase() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.request_key, new.order_id, new.workspace_id, new.test) is distinct from (old.request_key, old.order_id, old.workspace_id, old.test) then
    raise exception 'A purchase cannot be moved to another order';
  end if;
  if new.status is distinct from old.status and not (
       (old.status = 'claimed'   and new.status in ('created','failed','cancelled'))
    or (old.status = 'created'   and new.status in ('paying','paid','failed','cancelled'))
    or (old.status = 'paying'    and new.status in ('paid','created'))
    or (old.status = 'paid'      and new.status in ('shipped','delivered','cancelled'))
    or (old.status = 'shipped'   and new.status in ('delivered','cancelled'))) then
    raise exception 'Purchase cannot go from % to %', old.status, new.status;
  end if;
  return new;
end $$;
create trigger guard before update on public.supplier_orders for each row execute function private.guard_purchase();

-- Same guard as before, with the autopilot columns added to what a browser may not touch.
create or replace function private.guard_external_state() returns trigger
language plpgsql set search_path = '' as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  col text; locked text[] := case tg_table_name
    when 'products'  then array['external_id','external_url','published_at']
    when 'campaigns' then array['external_id','spend','impressions','clicks','conversions','revenue','metrics_synced_at']
    when 'orders'    then array['external_id','refunded_total','autopilot','hold_code','allowed','next_run_at','run_lock','fulfillment_id','shipped_at','delivered_at','delay_told_at']
    when 'generated_assets' then array['external_job_id','external_status','output_url'] end;
  s_new text := n->>'status'; s_old text := o->>'status';
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  foreach col in array locked loop
    if tg_op = 'UPDATE' and (n->col) is distinct from (o->col)
       or tg_op = 'INSERT' and coalesce(n->>col,'0') not in ('0','0.00','[]') then
      raise exception 'Column % is set by the server only', col using errcode = '42501';
    end if;
  end loop;
  if s_new is distinct from s_old and (
       (tg_table_name = 'products'  and (s_new in ('published','simulated')))
    or (tg_table_name = 'campaigns' and (s_new in ('created_paused','simulated')))
    or (tg_table_name = 'orders'    and (s_new in ('supplier_approved','refunded')))
    or (tg_table_name = 'orders' and s_new = 'supplier_ordered' and s_old is distinct from 'supplier_approved')
  ) then
    raise exception 'Status % needs an approved request', s_new using errcode = '42501';
  end if;
  return new;
end $$;

do $$ declare t text; begin
  foreach t in array array['autopilot_settings','supplier_links','supplier_orders','alerts','support_messages','daily_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy member_read on public.%I for select to authenticated using (private.is_member(workspace_id))', t);
  end loop;
  foreach t in array array['autopilot_settings','supplier_links','supplier_orders','alerts'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
end $$;
revoke execute on function public.reserve_spend(uuid,uuid,numeric,boolean) from public, anon, authenticated;
grant execute on function public.reserve_spend(uuid,uuid,numeric,boolean) to service_role;
revoke execute on function private.guard_purchase() from public;

-- ==== 0005_assistant.sql
-- Conversations with the assistant. Private to the person who had them, even inside one business.
create table public.chats (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  title text not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create index on public.chats (workspace_id, user_id, updated_at desc);
create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chat_id uuid not null,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  text text not null default '',
  steps jsonb not null default '[]',
  cards jsonb not null default '[]',
  notes text not null default '',
  engine text not null default 'claude' check (engine in ('claude','basic')),
  model text,
  cost_usd numeric(12,6) not null default 0,
  is_demo boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  foreign key (workspace_id, chat_id) references public.chats(workspace_id, id) on delete cascade
);
create index on public.chat_messages (chat_id, created_at);
create trigger touch before update on public.chats for each row execute function private.touch();
do $$ declare t text; begin
  foreach t in array array['chats','chat_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy own_read on public.%I for select to authenticated using (user_id = (select auth.uid()) and private.is_member(workspace_id))', t);
  end loop;
end $$;

-- ==== 0006_marketing.sql
-- Marketing: video ads, posts on social accounts, paid ads inside a budget, and what each one earned.
-- Browsers can read these tables for their own workspace. Only the server can write them.
alter table public.products add column if not exists video_urls text[] not null default '{}', add column if not exists selling jsonb;
alter table public.orders add column if not exists ad_code text;
create index if not exists orders_ad_code on public.orders (workspace_id, ad_code) where ad_code is not null;

create table public.marketing_settings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null unique references public.workspaces(id) on delete cascade,
  enabled boolean not null default false,
  enabled_by uuid,
  enabled_at timestamptz,
  ask_first boolean not null default true,
  posts_per_week int not null default 3 check (posts_per_week between 1 and 14),
  post_hour int not null default 18 check (post_hour between 0 and 23),
  time_zone text not null default 'UTC',
  use_clips boolean not null default true,
  max_videos_month int not null default 12 check (max_videos_month between 1 and 200),
  music boolean not null default true,
  paid_enabled boolean not null default false,
  paid_by uuid,
  paid_at timestamptz,
  ad_max numeric(12,2) not null default 20 check (ad_max > 0),
  ad_month numeric(12,2) not null default 60 check (ad_month > 0),
  ad_days int not null default 4 check (ad_days between 2 and 30),
  ad_stop numeric(12,2) check (ad_stop > 0),
  countries text[] not null default '{US}',
  last_tick_at timestamptz,
  last_stats_at timestamptz,
  last_plan_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_demo boolean not null default false,
  check (ad_max <= ad_month)
);
create table public.ad_videos (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  product_id uuid not null,
  style text not null,
  hook text not null,
  plan jsonb not null,
  provider text not null default 'demo' check (provider in ('claude','demo')),
  status text not null default 'queued' check (status in ('queued','clips','render','ready','failed')),
  clips jsonb not null default '[]',
  url text,
  clean_url text,
  poster_url text,
  seconds numeric(6,2),
  made_with jsonb not null default '{}',
  origin text not null default 'person' check (origin in ('person','autopilot')),
  approved_at timestamptz,
  error text,
  tries int not null default 0,
  next_run_at timestamptz,
  run_lock timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, product_id) references public.products(workspace_id, id) on delete cascade
);
create index on public.ad_videos (workspace_id, created_at desc);
create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  video_id uuid not null,
  product_id uuid not null,
  platform text not null check (platform in ('tiktok','instagram','facebook','youtube')),
  account text,
  title text,
  body text not null default '',
  code text not null,
  status text not null default 'scheduled' check (status in ('scheduled','sending','inbox','published','private','practice','failed','cancelled')),
  scheduled_at timestamptz not null,
  remote jsonb not null default '{}',
  external_id text,
  external_url text,
  confirmed_at timestamptz,
  views int, likes int, comments int, shares int,
  stats_at timestamptz,
  error text,
  tries int not null default 0,
  next_run_at timestamptz,
  run_lock timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, video_id) references public.ad_videos(workspace_id, id) on delete cascade,
  -- nothing may be called live without the platform's own id for it
  check (status not in ('published','private') or (external_id is not null and confirmed_at is not null))
);
-- one video goes to one platform once
create unique index social_posts_once on public.social_posts (video_id, platform) where status not in ('failed','cancelled');
create index on public.social_posts (workspace_id, scheduled_at desc);
create table public.track_links (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null check (kind in ('post','profile','ad')),
  platform text not null,
  url text not null,
  clicks int not null default 0,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.track_links (workspace_id);
create table public.marketing_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  week date not null,
  facts jsonb not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (workspace_id, week)
);

alter table public.campaigns
  add column if not exists auto boolean not null default false,
  add column if not exists cap numeric(12,2),
  add column if not exists reserved_at timestamptz,
  add column if not exists starts_at timestamptz,
  add column if not exists ends_at timestamptz,
  add column if not exists settled boolean not null default false,
  add column if not exists remote jsonb not null default '{}',
  add column if not exists videos uuid[] not null default '{}',
  add column if not exists ads jsonb not null default '[]',
  add column if not exists reason text,
  add column if not exists error text,
  add column if not exists tries int not null default 0,
  add column if not exists next_run_at timestamptz,
  add column if not exists run_lock timestamptz;
alter table public.campaigns drop constraint if exists campaigns_status_check;
alter table public.campaigns add constraint campaigns_status_check check (status in ('draft','created_paused','simulated','queued','building','running','stopped','ended'));

-- Sets aside the most a paid ad can ever cost, before anything is created at Meta. Locked, so two ads can't squeeze past the limit together.
-- An ad counts at its full cap until its final cost is known, even when it runs over the end of a month.
create function public.reserve_ads(p_workspace uuid, p_campaign uuid) returns text
language plpgsql set search_path = '' as $$
declare s public.marketing_settings; c public.campaigns; used numeric;
begin
  select * into s from public.marketing_settings where workspace_id = p_workspace for update;
  if not found or not s.enabled or not s.paid_enabled then return 'off'; end if;
  if (select emergency_stop from public.workspaces where id = p_workspace) then return 'stopped'; end if;
  select * into c from public.campaigns where id = p_campaign and workspace_id = p_workspace for update;
  if not found or not c.auto or c.status <> 'queued' or c.cap is null or c.cap <= 0 then return 'busy'; end if;
  if c.cap > s.ad_max then return 'over_one'; end if;
  select coalesce(sum(case when settled then spend else greatest(cap, spend) end), 0) into used from public.campaigns
   where workspace_id = p_workspace and auto and reserved_at is not null and (not settled or reserved_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc');
  if used + c.cap > s.ad_month then return 'over_month'; end if;
  update public.campaigns set status = 'building', reserved_at = now() where id = p_campaign;
  return 'ok';
end $$;
create function public.count_click(p_code text) returns text language sql set search_path = '' as
$$ update public.track_links set clicks = clicks + 1 where code = p_code returning url $$;

-- What was agreed for a paid ad can't be changed later, and a finished ad can't be started again.
create function private.guard_paid_ad() returns trigger language plpgsql set search_path = '' as $$
begin
  if not old.auto then if new.auto then raise exception 'A draft cannot become an automatic ad'; end if; return new; end if;
  if old.reserved_at is not null and (new.cap, new.reserved_at, new.workspace_id, new.auto) is distinct from (old.cap, old.reserved_at, old.workspace_id, old.auto) then raise exception 'The most an ad may cost is fixed once it is set aside'; end if;
  if new.status is distinct from old.status and not (
       (old.status = 'queued'   and new.status in ('building','stopped'))
    or (old.status = 'building' and new.status in ('running','stopped'))
    or (old.status = 'running'  and new.status in ('stopped','ended'))
    or (old.status = 'stopped'  and new.status = 'ended')) then raise exception 'An ad cannot go from % to %', old.status, new.status; end if;
  return new;
end $$;
create trigger guard_paid before update on public.campaigns for each row execute function private.guard_paid_ad();

create or replace function private.guard_external_state() returns trigger
language plpgsql set search_path = '' as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  col text; locked text[] := case tg_table_name
    when 'products'  then array['external_id','external_url','published_at']
    when 'campaigns' then array['external_id','spend','impressions','clicks','conversions','revenue','metrics_synced_at','auto','cap','reserved_at','starts_at','ends_at','settled','remote','videos','ads','reason','error','next_run_at','run_lock']
    when 'orders'    then array['external_id','refunded_total','autopilot','hold_code','allowed','next_run_at','run_lock','fulfillment_id','shipped_at','delivered_at','delay_told_at','ad_code']
    when 'generated_assets' then array['external_job_id','external_status','output_url'] end;
  s_new text := n->>'status'; s_old text := o->>'status';
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  foreach col in array locked loop
    if tg_op = 'UPDATE' and (n->col) is distinct from (o->col)
       or tg_op = 'INSERT' and coalesce(n->>col,'0') not in ('0','0.00','[]','{}','false') then
      raise exception 'Column % is set by the server only', col using errcode = '42501';
    end if;
  end loop;
  if s_new is distinct from s_old and (
       (tg_table_name = 'products'  and (s_new in ('published','simulated')))
    or (tg_table_name = 'campaigns' and (s_new in ('created_paused','simulated','queued','building','running','stopped')))
    or (tg_table_name = 'orders'    and (s_new in ('supplier_approved','refunded')))
    or (tg_table_name = 'orders' and s_new = 'supplier_ordered' and s_old is distinct from 'supplier_approved')
  ) then
    raise exception 'Status % needs an approved request', s_new using errcode = '42501';
  end if;
  return new;
end $$;
-- A member may not delete a paid ad that is on the books.
drop policy member_delete on public.campaigns;
create policy member_delete on public.campaigns for delete to authenticated using (private.is_member(workspace_id) and not auto);

do $$ declare t text; begin
  foreach t in array array['marketing_settings','ad_videos','social_posts','track_links','marketing_reports'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy member_read on public.%I for select to authenticated using (private.is_member(workspace_id))', t);
  end loop;
  foreach t in array array['marketing_settings','ad_videos','social_posts'] loop
    execute format('create trigger touch before update on public.%I for each row execute function private.touch()', t);
  end loop;
end $$;
revoke execute on function public.reserve_ads(uuid,uuid), public.count_click(text) from public, anon, authenticated;
grant execute on function public.reserve_ads(uuid,uuid), public.count_click(text) to service_role;
revoke execute on function private.guard_paid_ad() from public;

-- ==== 0007_marketing_storage.sql
-- Public bucket for finished ads and product clips: Instagram and Facebook download the video from here. Only the server writes to it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ads', 'ads', true, 52428800, array['video/mp4','image/jpeg','audio/mpeg','audio/mp4'])
on conflict (id) do nothing;

-- ==== 0008_shopify.sql
-- Shopify: product copy and changes both ways, connection health, and more than one store per account.
-- One store = one workspace, so products, orders, limits and keys of two stores can never mix.
alter table public.workspaces add column if not exists billing_workspace_id uuid references public.workspaces(id) on delete cascade;
create index if not exists workspaces_billing on public.workspaces (billing_workspace_id);

alter table public.stores
  add column if not exists shop_id text,
  add column if not exists url text,
  add column if not exists plan_name text,
  add column if not exists currency text,
  add column if not exists error text,
  add column if not exists checked_at timestamptz,
  add column if not exists products_synced_at timestamptz,
  add column if not exists full_check_at timestamptz,
  add column if not exists hooks int not null default 0,
  add column if not exists sync jsonb not null default '{}';

alter table public.products
  add column if not exists variants jsonb not null default '[]',
  add column if not exists synced jsonb,
  add column if not exists external_updated_at timestamptz;
-- One product in Shopify can only ever be one product here.
create unique index if not exists products_one_per_listing on public.products (workspace_id, external_id) where external_id is not null and not is_demo;

create or replace function private.guard_external_state() returns trigger
language plpgsql set search_path = '' as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  col text; locked text[] := case tg_table_name
    when 'products'  then array['external_id','external_url','published_at','variants','synced','external_updated_at']
    when 'campaigns' then array['external_id','spend','impressions','clicks','conversions','revenue','metrics_synced_at','auto','cap','reserved_at','starts_at','ends_at','settled','remote','videos','ads','reason','error','next_run_at','run_lock']
    when 'orders'    then array['external_id','refunded_total','autopilot','hold_code','allowed','next_run_at','run_lock','fulfillment_id','shipped_at','delivered_at','delay_told_at','ad_code']
    when 'generated_assets' then array['external_job_id','external_status','output_url'] end;
  s_new text := n->>'status'; s_old text := o->>'status';
begin
  if current_user not in ('authenticated','anon') then return new; end if;
  foreach col in array locked loop
    if tg_op = 'UPDATE' and (n->col) is distinct from (o->col)
       or tg_op = 'INSERT' and coalesce(n->>col,'0') not in ('0','0.00','[]','{}','false') then
      raise exception 'Column % is set by the server only', col using errcode = '42501';
    end if;
  end loop;
  if s_new is distinct from s_old and (
       (tg_table_name = 'products'  and (s_new in ('published','simulated')))
    or (tg_table_name = 'campaigns' and (s_new in ('created_paused','simulated','queued','building','running','stopped')))
    or (tg_table_name = 'orders'    and (s_new in ('supplier_approved','refunded')))
    or (tg_table_name = 'orders' and s_new = 'supplier_ordered' and s_old is distinct from 'supplier_approved')
  ) then
    raise exception 'Status % needs an approved request', s_new using errcode = '42501';
  end if;
  return new;
end $$;

-- Adds another store to an account. The limit is checked under a lock, so two clicks can't squeeze past it.
create or replace function public.add_store(p_user uuid, p_name text, p_limit int) returns uuid
language plpgsql set search_path = '' as $$
declare root uuid; ws uuid; n int;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 41));
  select id into root from public.workspaces where owner_id = p_user and billing_workspace_id is null order by created_at limit 1;
  if root is null then return null; end if;
  select count(*) into n from public.workspaces where owner_id = p_user;
  if n >= p_limit then return null; end if;
  insert into public.workspaces (name, owner_id, billing_workspace_id) values (left(p_name, 80), p_user, root) returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, p_user, 'owner');
  insert into public.subscriptions (workspace_id) values (ws);
  return ws;
end $$;
revoke execute on function public.add_store(uuid,text,int) from public, anon, authenticated;
grant execute on function public.add_store(uuid,text,int) to service_role;

-- ==== 0009_account.sql
-- Accounts: when someone confirms a new sign-in email, the app's own copy follows, so reports go to the right address.
create or replace function private.handle_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin update public.users set email = new.email where id = new.id; return new; end $$;
revoke execute on function private.handle_email_change() from public;
drop trigger if exists on_auth_user_email on auth.users;
create trigger on_auth_user_email after update of email on auth.users
  for each row when (new.email is not null and new.email is distinct from old.email) execute function private.handle_email_change();
update public.users u set email = a.email from auth.users a where a.id = u.id and a.email is not null and a.email is distinct from u.email;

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

-- Keys for outside services, saved from "Check my setup". Encrypted by the server before they get here. Only the server can read them.
create table if not exists public.app_keys (
  name text primary key,
  secret_encrypted text not null,
  updated_at timestamptz not null default now()
);
alter table public.app_keys enable row level security;
revoke all on public.app_keys from anon, authenticated;
grant select, insert, update, delete on public.app_keys to service_role;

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

-- The video studio: shapes for each platform, a second AI that can write the ads, and a money limit for AI-made scenes.
alter table public.ad_videos drop constraint if exists ad_videos_provider_check;
alter table public.ad_videos add constraint ad_videos_provider_check check (provider in ('claude','gemini','demo'));
alter table public.ad_videos add column if not exists format text not null default '9:16' check (format in ('9:16','4:5','1:1','16:9'));
alter table public.ad_videos add column if not exists platform text check (platform in ('tiktok','instagram','facebook','youtube'));
alter table public.ad_videos add column if not exists wish text;
alter table public.ad_videos add column if not exists cost_usd numeric(10,3) not null default 0 check (cost_usd >= 0);
alter table public.marketing_settings add column if not exists clip_usd numeric(8,3) not null default 0.5 check (clip_usd >= 0);
alter table public.marketing_settings add column if not exists clip_month_usd numeric(10,2) not null default 10 check (clip_month_usd >= 0);
alter table public.marketing_settings add column if not exists clips_per_video int not null default 3 check (clips_per_video between 0 and 5);

-- The helper can also think with Google's AI.
alter table public.chat_messages drop constraint if exists chat_messages_engine_check;
alter table public.chat_messages add constraint chat_messages_engine_check check (engine in ('claude','gemini','basic'));

commit;
select 'All done. Your database is ready.' as result;
