-- Public bucket for product photos (Shopify has to be able to download them).
-- Files live under <workspace_id>/..., and only that workspace's members can write there.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 5242880, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

create policy "members upload product images" on storage.objects for insert to authenticated
  with check (bucket_id = 'product-images' and private.is_member(((storage.foldername(name))[1])::uuid));
create policy "members delete product images" on storage.objects for delete to authenticated
  using (bucket_id = 'product-images' and private.is_member(((storage.foldername(name))[1])::uuid));
