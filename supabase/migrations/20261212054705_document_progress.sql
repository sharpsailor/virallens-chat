-- Background ingest: how far processing has got, and when it last moved (to spot interrupted runs).
alter table documents
  add column progress int not null default 0 check (progress between 0 and 100),
  add column updated_at timestamptz not null default now();
