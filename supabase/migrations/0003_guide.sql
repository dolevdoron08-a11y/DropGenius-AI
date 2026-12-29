-- Remembers which product the simple step-by-step screens are working on.
alter table public.workspaces add column if not exists guide jsonb not null default '{}';
