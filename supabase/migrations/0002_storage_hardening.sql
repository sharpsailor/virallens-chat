-- The size in POST /docs is client-declared, so enforce limits where the bytes land.
update storage.buckets
set file_size_limit = 25 * 1024 * 1024,
    allowed_mime_types = array['application/pdf', 'text/plain', 'text/markdown']
where id = 'docs';

-- Writes only into a path the API already registered in `documents` (same owner);
-- reads/deletes stay limited to the caller's own folder.
drop policy "own folder" on storage.objects;

create policy "docs read own" on storage.objects for select
  using (bucket_id = 'docs' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "docs delete own" on storage.objects for delete
  using (bucket_id = 'docs' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "docs insert registered" on storage.objects for insert
  with check (
    bucket_id = 'docs'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (select 1 from public.documents d where d.storage_path = name and d.user_id = auth.uid())
  );
