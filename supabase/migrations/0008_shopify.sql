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
