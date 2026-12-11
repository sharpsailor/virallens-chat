-- Bug in the previous insert policy: inside the subquery, bare `name` resolved to documents.name
-- (the filename), not storage.objects.name (the path), so no upload could ever match.
drop policy "docs insert registered" on storage.objects;

create policy "docs insert registered" on storage.objects for insert
  with check (
    bucket_id = 'docs'
    and (storage.foldername(objects.name))[1] = auth.uid()::text
    and exists (
      select 1 from public.documents d
      where d.storage_path = objects.name and d.user_id = auth.uid()
    )
  );
