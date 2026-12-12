-- Large files are processed a batch of pages at a time, and can continue in a new run.
-- Replacing a document is now the user's choice: the new row names the one it will replace.
alter table documents
  add column replaces uuid references documents (id) on delete set null,
  add column next_page int not null default 1,
  add column ocr_pages int not null default 0,
  add column resumes int not null default 0;
