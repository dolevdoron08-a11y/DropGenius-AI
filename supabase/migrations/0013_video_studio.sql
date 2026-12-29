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
