-- DropGenius AI: brings a database from version 0.6 or later up to date.
-- Paste all of this into Supabase > SQL Editor and press Run. It's safe to run again. If anything fails, nothing is changed.
begin;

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
select 'All done. Your database is up to date.' as result;
