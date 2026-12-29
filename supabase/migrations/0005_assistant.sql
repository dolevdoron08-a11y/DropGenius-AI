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
