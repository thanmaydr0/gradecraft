-- GradeCraft backend data. All access is server-side through the Supabase
-- service role; browser/anon/authenticated access remains closed.
create table if not exists public.gradecraft_knowledge_bases (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  original_filename text,
  storage_path text,
  content_text text not null,
  page_count integer not null default 0 check (page_count >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.gradecraft_evaluations (
  id uuid primary key default gen_random_uuid(),
  knowledge_base_id uuid not null references public.gradecraft_knowledge_bases(id) on delete restrict,
  student_filename text not null,
  student_storage_path text,
  question_review jsonb not null default '[]'::jsonb,
  report_text text not null,
  created_at timestamptz not null default now()
);

create index if not exists gradecraft_evaluations_kb_created_idx
  on public.gradecraft_evaluations (knowledge_base_id, created_at desc);

alter table public.gradecraft_knowledge_bases enable row level security;
alter table public.gradecraft_evaluations enable row level security;

revoke all on table public.gradecraft_knowledge_bases from public, anon, authenticated;
revoke all on table public.gradecraft_evaluations from public, anon, authenticated;
grant select, insert, update, delete on table public.gradecraft_knowledge_bases to service_role;
grant select, insert, update, delete on table public.gradecraft_evaluations to service_role;

-- Source PDFs and student submissions are stored privately. The backend uses
-- the service role; no public Storage policies are created.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'gradecraft-private',
  'gradecraft-private',
  false,
  31457280,
  array['application/pdf', 'text/plain']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
