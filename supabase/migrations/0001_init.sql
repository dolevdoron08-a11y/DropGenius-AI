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
