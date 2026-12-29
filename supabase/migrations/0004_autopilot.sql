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
