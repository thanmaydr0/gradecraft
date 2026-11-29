-- Every public visitor receives a signed anonymous workspace token. Null
-- owners are historical imports and remain invisible to public app sessions.
alter table public.gradecraft_knowledge_bases
  add column if not exists owner_id uuid;

alter table public.gradecraft_prepared_evaluations
  add column if not exists owner_id uuid;

alter table public.gradecraft_evaluations
  add column if not exists owner_id uuid;

drop index if exists public.gradecraft_knowledge_bases_file_hash_uidx;
create unique index if not exists gradecraft_knowledge_bases_owner_file_hash_uidx
  on public.gradecraft_knowledge_bases (owner_id, file_hash)
  where owner_id is not null and file_hash is not null;

create index if not exists gradecraft_knowledge_bases_owner_created_idx
  on public.gradecraft_knowledge_bases (owner_id, created_at desc);

create index if not exists gradecraft_prepared_owner_batch_status_idx
  on public.gradecraft_prepared_evaluations (owner_id, batch_id, status, created_at desc);

create index if not exists gradecraft_evaluations_owner_created_idx
  on public.gradecraft_evaluations (owner_id, created_at desc);
