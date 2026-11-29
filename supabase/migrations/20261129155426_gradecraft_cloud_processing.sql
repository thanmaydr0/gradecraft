-- Persistent app state and idempotency caches belong to Supabase, not the
-- application host. The backend uses a server-only secret/service-role key.

alter table public.gradecraft_knowledge_bases
  add column if not exists file_hash text;

create unique index if not exists gradecraft_knowledge_bases_file_hash_uidx
  on public.gradecraft_knowledge_bases (file_hash)
  where file_hash is not null;

create table if not exists public.gradecraft_prepared_evaluations (
  id uuid primary key,
  batch_id uuid,
  status text not null,
  state_json jsonb not null,
  student_storage_path text not null,
  ocr_storage_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists gradecraft_prepared_batch_status_idx
  on public.gradecraft_prepared_evaluations (batch_id, status, created_at desc);

create table if not exists public.gradecraft_ai_cache (
  cache_key text primary key,
  cache_kind text not null,
  model text not null,
  cache_value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.gradecraft_evaluations
  add column if not exists knowledge_base_name text not null default '',
  add column if not exists student_name text not null default '',
  add column if not exists summary jsonb,
  add column if not exists pdf_storage_path text,
  add column if not exists batch_id uuid;

create index if not exists gradecraft_evaluations_batch_created_idx
  on public.gradecraft_evaluations (batch_id, created_at desc);

alter table public.gradecraft_prepared_evaluations enable row level security;
alter table public.gradecraft_ai_cache enable row level security;

revoke all on table public.gradecraft_prepared_evaluations from public, anon, authenticated;
revoke all on table public.gradecraft_ai_cache from public, anon, authenticated;
grant select, insert, update, delete on table public.gradecraft_prepared_evaluations to service_role;
grant select, insert, update, delete on table public.gradecraft_ai_cache to service_role;

drop policy if exists "Deny client access" on public.gradecraft_prepared_evaluations;
create policy "Deny client access"
  on public.gradecraft_prepared_evaluations
  for all to anon, authenticated using (false) with check (false);

drop policy if exists "Deny client access" on public.gradecraft_ai_cache;
create policy "Deny client access"
  on public.gradecraft_ai_cache
  for all to anon, authenticated using (false) with check (false);
