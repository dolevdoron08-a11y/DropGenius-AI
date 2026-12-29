-- DropGenius AI: adds video ads and Autopilot Marketing to a database that was set up before.
-- Paste all of this into Supabase > SQL Editor and press Run, once. If anything fails, nothing is changed.
begin;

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

-- Public bucket for finished ads and product clips: Instagram and Facebook download the video from here. Only the server writes to it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ads', 'ads', true, 52428800, array['video/mp4','image/jpeg','audio/mpeg','audio/mp4'])
on conflict (id) do nothing;

commit;
select 'All done. Marketing is ready.' as result;
