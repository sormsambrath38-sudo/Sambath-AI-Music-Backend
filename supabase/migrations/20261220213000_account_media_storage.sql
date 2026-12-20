-- Public profile media bucket for avatars and cover images only. Do not store private documents here.
-- Uploaded profile images are publicly readable; uploads/updates/deletes are restricted to the owner.
-- Upload paths must begin with the authenticated user's UUID.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('account-media', 'account-media', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Account media owners can upload" on storage.objects;
create policy "Account media owners can upload"
on storage.objects for insert to authenticated
with check (bucket_id = 'account-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Account media owners can update" on storage.objects;
create policy "Account media owners can update"
on storage.objects for update to authenticated
using (bucket_id = 'account-media' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'account-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Account media owners can delete" on storage.objects;
create policy "Account media owners can delete"
on storage.objects for delete to authenticated
using (bucket_id = 'account-media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Account media is publicly readable" on storage.objects;
create policy "Account media is publicly readable"
on storage.objects for select to anon, authenticated
using (bucket_id = 'account-media');
