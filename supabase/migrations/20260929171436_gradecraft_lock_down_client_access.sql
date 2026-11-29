-- The application talks to Supabase from its server only. Keep browser roles
-- explicitly denied even if grants are changed later.
create policy "Deny client access"
  on public.gradecraft_knowledge_bases
  for all
  to anon, authenticated
  using (false)
  with check (false);

create policy "Deny client access"
  on public.gradecraft_evaluations
  for all
  to anon, authenticated
  using (false)
  with check (false);
