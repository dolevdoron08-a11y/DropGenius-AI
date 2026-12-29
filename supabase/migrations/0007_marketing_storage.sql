-- Public bucket for finished ads and product clips: Instagram and Facebook download the video from here. Only the server writes to it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ads', 'ads', true, 52428800, array['video/mp4','image/jpeg','audio/mpeg','audio/mp4'])
on conflict (id) do nothing;
