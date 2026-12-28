-- =====================================================================
-- ADI Massafra — Solo Ezio (proprietario) autorizza/revoca collaboratori
-- Supabase → SQL Editor → incolla tutto → Run. Rieseguibile.
-- Da eseguire UNA volta: finché non lo esegui, valgono le vecchie regole
-- (qualsiasi admin potrebbe aggiungere/togliere admin).
-- =====================================================================

-- L'elenco completo degli admin lo vede solo il proprietario.
drop policy if exists "admin_users: gli admin vedono tutto" on public.admin_users;
drop policy if exists "admin_users: solo proprietario vede tutto" on public.admin_users;
create policy "admin_users: solo proprietario vede tutto"
  on public.admin_users
  for select
  to authenticated
  using (lower(auth.jwt()->>'email') = 'ezio91282@gmail.com');

-- Solo il proprietario può autorizzare un collaboratore.
drop policy if exists "admin_users: gli admin inseriscono" on public.admin_users;
drop policy if exists "admin_users: solo proprietario inserisce" on public.admin_users;
create policy "admin_users: solo proprietario inserisce"
  on public.admin_users
  for insert
  to authenticated
  with check (lower(auth.jwt()->>'email') = 'ezio91282@gmail.com');

-- Nessuna modifica diretta delle email admin dall'app.
drop policy if exists "admin_users: gli admin modificano" on public.admin_users;
drop policy if exists "admin_users: solo proprietario modifica" on public.admin_users;

-- Solo il proprietario può revocare, e mai se stesso.
drop policy if exists "admin_users: gli admin cancellano" on public.admin_users;
drop policy if exists "admin_users: solo proprietario cancella" on public.admin_users;
create policy "admin_users: solo proprietario cancella"
  on public.admin_users
  for delete
  to authenticated
  using (
    lower(auth.jwt()->>'email') = 'ezio91282@gmail.com'
    and lower(email) <> 'ezio91282@gmail.com'
  );

-- Ogni collaboratore deve poter vedere la propria riga (per essere
-- riconosciuto admin e poter inserire contenuti); l'elenco completo
-- resta solo del proprietario.
drop policy if exists "admin_users: ognuno vede la propria" on public.admin_users;
create policy "admin_users: ognuno vede la propria"
  on public.admin_users
  for select
  to authenticated
  using (lower(email) = lower(auth.jwt()->>'email'));
grant select, insert, delete on public.admin_users to authenticated;
grant select, insert, update, delete on public.contenuti_extra to authenticated;
grant select, insert, update, delete on public.iscrizioni to authenticated;
grant all on public.admin_users to service_role;
grant all on public.contenuti_extra to service_role;
grant all on public.iscrizioni to service_role;
