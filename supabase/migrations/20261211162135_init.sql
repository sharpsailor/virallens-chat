-- Everything is owned by a user and protected by RLS. The API acts AS the user
-- (their JWT), so a bug in Express still cannot read another user's rows.

create extension if not exists vector with schema extensions;

create table documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  storage_path text not null,
  status text not null default 'uploading'
    check (status in ('uploading', 'processing', 'ready', 'failed')),
  error text,
  created_at timestamptz not null default now()
);
-- At most one live version per (user, filename). Replacement = ingest new, then drop old.
create unique index documents_one_ready_per_name on documents (user_id, name) where status = 'ready';

create table chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  page int not null,
  idx int not null,
  kind text not null default 'text' check (kind in ('text', 'table')),
  low_confidence boolean not null default false, -- table we are not sure we parsed right
  content text not null,
  embedding extensions.vector(384) not null,     -- gte-small; changing model = re-embed everything
  tsv tsvector generated always as (to_tsvector('english', content)) stored
);
create index chunks_user_idx on chunks (user_id);
create index chunks_tsv_idx on chunks using gin (tsv);
create index chunks_emb_idx on chunks using hnsw (embedding extensions.vector_cosine_ops);

create table conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  created_at timestamptz not null default now()
);

create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

-- Snapshot of what an answer cited. Kept separate so delete_document() can find
-- and remove every answer derived from a document.
create table message_citations (
  message_id uuid not null references messages on delete cascade,
  document_id uuid not null references documents on delete cascade,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  page int not null,
  quote text not null
);
create index message_citations_doc_idx on message_citations (document_id);

alter table documents enable row level security;
alter table chunks enable row level security;
alter table conversations enable row level security;
alter table messages enable row level security;
alter table message_citations enable row level security;

create policy own on documents for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own on chunks for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own on conversations for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own on messages for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own on message_citations for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Hybrid search: vector rank + full-text rank, fused with RRF. Only the caller's
-- ready documents. Returns cosine similarity so the API can apply a refusal threshold.
-- ponytail: seq-scan friendly CTE; fine for personal-scale corpora, revisit if a user has 100k+ chunks.
create function match_chunks(q_emb extensions.vector(384), q_text text, k int default 8)
returns table (
  id uuid, document_id uuid, doc_name text, page int, kind text,
  low_confidence boolean, content text, sim float
)
language sql stable security invoker set search_path = public, extensions as $$
  with base as (
    select c.* , d.name as doc_name
    from chunks c join documents d on d.id = c.document_id
    where d.status = 'ready' and c.user_id = auth.uid()
  ),
  vec as (
    select id, row_number() over (order by embedding <=> q_emb) as r
    from base order by embedding <=> q_emb limit 20
  ),
  fts as (
    select id, row_number() over (order by ts_rank_cd(tsv, websearch_to_tsquery('english', q_text)) desc) as r
    from base where tsv @@ websearch_to_tsquery('english', q_text) limit 20
  ),
  fused as (
    select coalesce(v.id, f.id) as id,
           coalesce(1.0 / (60 + v.r), 0) + coalesce(1.0 / (60 + f.r), 0) as score
    from vec v full join fts f on f.id = v.id
  )
  select b.id, b.document_id, b.doc_name, b.page, b.kind, b.low_confidence, b.content,
         (1 - (b.embedding <=> q_emb))::float as sim
  from fused join base b on b.id = fused.id
  order by fused.score desc
  limit k;
$$;

-- Hard delete: also removes every answer that cited the document, since the
-- answer text itself contains the document's content. Storage object is removed by the API first.
create function delete_document(doc_id uuid) returns void
language sql security invoker as $$
  delete from messages where id in (select message_id from message_citations where document_id = doc_id);
  delete from documents where id = doc_id;
$$;

-- Atomic version swap: once the new doc is ready, drop older docs with the same name.
-- Returns the storage paths of the dropped files so the API can delete the objects.
create function replace_old_versions(new_id uuid) returns setof text
language plpgsql security invoker as $$
declare d record;
begin
  for d in
    select o.id, o.storage_path from documents o, documents n
    where n.id = new_id and o.user_id = n.user_id and o.name = n.name and o.id <> n.id
  loop
    perform delete_document(d.id);
    return next d.storage_path;
  end loop;
  update documents set status = 'ready' where id = new_id;
end $$;

-- Private bucket; a user can only touch objects under their own user_id/ folder.
insert into storage.buckets (id, name, public) values ('docs', 'docs', false) on conflict do nothing;
create policy "own folder" on storage.objects for all
  using (bucket_id = 'docs' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'docs' and (storage.foldername(name))[1] = auth.uid()::text);
