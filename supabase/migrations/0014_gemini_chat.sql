-- The helper can also think with Google's AI.
alter table public.chat_messages drop constraint if exists chat_messages_engine_check;
alter table public.chat_messages add constraint chat_messages_engine_check check (engine in ('claude','gemini','basic'));
