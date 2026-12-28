-- =====================================================================
-- ADI Massafra — Schema Supabase per l'app web esterna
-- =====================================================================
-- Come usarlo:
--   1. Apri Supabase → SQL Editor → New query
--   2. Incolla tutto questo file
--   3. Premi "Run"
--
-- Lo script può essere rieseguito senza danni: non cancella i dati
-- già presenti.
--
-- Tabelle create:
--   - admin_users    : le email degli admin (Ezio e collaboratori)
--   - iscrizioni     : le iscrizioni ai programmi (agape, uscite, ...)
--   - contenuti_extra: le modifiche fatte dall'app esterna
--                      (inserimenti, modifiche e cancellazioni rispetto
--                      ai contenuti letti dal foglio Google)
--
-- Inoltre crea lo spazio di archiviazione (bucket) "social" per
-- l'immagine scaricabile della sezione Social.
--
-- Regole di sicurezza (RLS):
--   - Chiunque (anon) può: iscriversi (INSERT su iscrizioni) e
--     leggere i contenuti extra (SELECT su contenuti_extra).
--   - Solo gli admin (email presente in admin_users, confrontata con
--     l'email dell'utente loggato, auth.jwt()->>'email') possono:
--     leggere/modificare/cancellare le iscrizioni e
--     inserire/modificare/cancellare i contenuti extra.
--   - Il bucket "social" è leggibile da chiunque, ma solo gli admin
--     possono caricare, modificare o cancellare file.
-- =====================================================================

-- Estensione per generare gli id univoci (uuid)
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tabella: admin_users
-- Elenco delle email autorizzate come admin.
-- L'utente va prima creato in Authentication → Users, poi la sua
-- email va aggiunta qui, per esempio:
--   insert into public.admin_users (email) values ('tua-email@esempio.it');
-- ---------------------------------------------------------------------
create table if not exists public.admin_users (
  email text primary key
);

-- ---------------------------------------------------------------------
-- Tabella: iscrizioni
-- Una riga per ogni iscrizione a un programma dall'app esterna.
--   programma_codice: codice del programma a cui ci si iscrive
--   programma_titolo: titolo del programma (copiato al momento
--                     dell'iscrizione, così resta leggibile anche se
--                     il programma cambia)
--   programma_data  : data del programma
--   nome / cognome  : chi si iscrive (campi separati, entrambi
--                     obbligatori nell'app)
--   partecipanti    : numero totale di partecipanti
-- ---------------------------------------------------------------------
create table if not exists public.iscrizioni (
  id uuid primary key default gen_random_uuid(),
  programma_codice text,
  programma_titolo text,
  programma_data date,
  nome text,
  cognome text,
  partecipanti int,
  created_at timestamptz default now()
);

-- ---------------------------------------------------------------------
-- Tabella: contenuti_extra
-- Modifiche fatte dall'app esterna rispetto ai contenuti del foglio
-- Google. Una riga per ogni elemento inserito/modificato/cancellato:
--   sezione      : la sezione dell'app (es. 'programmi',
--                  'comunicazioni', 'cantici', 'dirette',
--                  'contatti', 'social', ...)
--   codice       : codice univoco dell'elemento dentro la sezione
--   dati         : tutti i campi dell'elemento, in formato JSON
--   eliminato    : true se l'elemento è stato cancellato dall'app
--                  esterna (la riga resta, così la cancellazione
--                  vale anche per gli elementi che arrivano dal
--                  foglio Google)
--   aggiornato_il: quando è stata fatta l'ultima modifica
-- La coppia (sezione, codice) è univoca: ogni elemento ha una sola
-- riga, che viene aggiornata a ogni modifica.
-- ---------------------------------------------------------------------
create table if not exists public.contenuti_extra (
  id uuid primary key default gen_random_uuid(),
  sezione text,
  codice text,
  dati jsonb,
  eliminato boolean default false,
  aggiornato_il timestamptz default now(),
  unique (sezione, codice)
);

-- ---------------------------------------------------------------------
-- Attivazione della sicurezza a livello di riga (Row Level Security)
-- Senza le policy qui sotto, nessuno potrebbe leggere o scrivere:
-- sono le policy a dire chi può fare cosa.
-- ---------------------------------------------------------------------
alter table public.admin_users    enable row level security;
alter table public.iscrizioni     enable row level security;
alter table public.contenuti_extra enable row level security;

-- =====================================================================
-- Policy per admin_users
-- =====================================================================
-- Un utente loggato può controllare se la propria email è admin
-- (serve all'app per mostrare o nascondere le Impostazioni).
drop policy if exists "admin_users: ognuno vede se stesso" on public.admin_users;
create policy "admin_users: ognuno vede se stesso"
  on public.admin_users
  for select
  to authenticated
  using (email = auth.jwt()->>'email');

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

-- =====================================================================
-- Policy per iscrizioni
-- =====================================================================
-- Chiunque (anche senza login) può iscriversi: è il pulsante
-- "Partecipa" che vedono i lettori.
drop policy if exists "iscrizioni: chiunque può iscriversi" on public.iscrizioni;
create policy "iscrizioni: chiunque può iscriversi"
  on public.iscrizioni
  for insert
  to anon, authenticated
  with check (true);

-- Solo gli admin possono vedere l'elenco degli iscritti.
-- I lettori non possono leggere le iscrizioni di nessuno.
drop policy if exists "iscrizioni: solo admin leggono" on public.iscrizioni;
create policy "iscrizioni: solo admin leggono"
  on public.iscrizioni
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- Solo gli admin possono modificare un'iscrizione
-- (per esempio correggere il numero di partecipanti).
drop policy if exists "iscrizioni: solo admin modificano" on public.iscrizioni;
create policy "iscrizioni: solo admin modificano"
  on public.iscrizioni
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  )
  with check (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- Solo gli admin possono cancellare un'iscrizione.
drop policy if exists "iscrizioni: solo admin cancellano" on public.iscrizioni;
create policy "iscrizioni: solo admin cancellano"
  on public.iscrizioni
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- =====================================================================
-- Policy per contenuti_extra
-- =====================================================================
-- Chiunque (anche senza login) può leggere i contenuti extra:
-- servono a tutti i lettori per vedere le modifiche fatte
-- dall'app esterna.
drop policy if exists "contenuti_extra: lettura pubblica" on public.contenuti_extra;
create policy "contenuti_extra: lettura pubblica"
  on public.contenuti_extra
  for select
  to anon, authenticated
  using (true);

-- Solo gli admin possono inserire nuovi contenuti extra.
drop policy if exists "contenuti_extra: solo admin inseriscono" on public.contenuti_extra;
create policy "contenuti_extra: solo admin inseriscono"
  on public.contenuti_extra
  for insert
  to authenticated
  with check (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- Solo gli admin possono modificare i contenuti extra.
drop policy if exists "contenuti_extra: solo admin modificano" on public.contenuti_extra;
create policy "contenuti_extra: solo admin modificano"
  on public.contenuti_extra
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  )
  with check (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- Solo gli admin possono cancellare i contenuti extra.
-- (In genere l'app non cancella la riga: imposta eliminato = true.
--  Questa policy serve per la pulizia completa, se mai servisse.)
drop policy if exists "contenuti_extra: solo admin cancellano" on public.contenuti_extra;
create policy "contenuti_extra: solo admin cancellano"
  on public.contenuti_extra
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- =====================================================================
-- Storage: bucket "social"
-- Spazio per l'immagine scaricabile della sezione Social.
-- Il bucket è pubblico in lettura: chiunque può vedere e scaricare
-- l'immagine. Solo gli admin possono caricare, modificare o
-- cancellare file.
-- =====================================================================
insert into storage.buckets (id, name, public)
values ('social', 'social', true)
on conflict (id) do update set public = true;

-- Lettura pubblica dei file nel bucket "social".
drop policy if exists "social: lettura pubblica" on storage.objects;
create policy "social: lettura pubblica"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'social');

-- Solo gli admin possono caricare file nel bucket "social".
drop policy if exists "social: solo admin caricano" on storage.objects;
create policy "social: solo admin caricano"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'social'
    and exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- Solo gli admin possono modificare/sostituire file nel bucket "social".
drop policy if exists "social: solo admin modificano" on storage.objects;
create policy "social: solo admin modificano"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'social'
    and exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  )
  with check (
    bucket_id = 'social'
    and exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- Solo gli admin possono cancellare file dal bucket "social".
drop policy if exists "social: solo admin cancellano" on storage.objects;
create policy "social: solo admin cancellano"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'social'
    and exists (
      select 1
      from public.admin_users as a
      where a.email = auth.jwt()->>'email'
    )
  );

-- =====================================================================
-- Fine. Ora crea l'utente admin:
--   1. Authentication → Users → Add user (email + password)
--   2. Esegui: insert into public.admin_users (email)
--              values ('tua-email@esempio.it');
-- =====================================================================

-- =====================================================================
-- ADI Massafra — Notifiche push (da eseguire UNA volta in Supabase)
-- Supabase → SQL Editor → incolla tutto → Run.
-- Rieseguibile senza danni.
-- =====================================================================

-- Dispositivi iscritti alle notifiche (uno per telefono/browser).
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  endpoint text not null unique,
  keys jsonb not null,
  user_agent text,
  creato_il timestamptz not null default now(),
  aggiornato_il timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
-- Nessuna policy pubblica: legge/scrive solo il server dell'app
-- (chiave service_role in Vercel), mai i lettori.

-- Stato dell'ultimo controllo novità (per non rimandare le stesse).
create table if not exists public.push_state (
  id int primary key,
  seen jsonb not null default '{}'::jsonb,
  aggiornato_il timestamptz not null default now()
);
alter table public.push_state enable row level security;

-- Controllo automatico ogni 10 secondi (gratis): Supabase chiama
-- l'app su Vercel, che confronta i fogli Google e, se c'è una
-- novità, invia la notifica sonora ai dispositivi iscritti.
-- PRIMA di eseguire: sostituisci IL-TUO-CRON-SECRET con il valore
-- CRON_SECRET messo in Vercel (stesso identico valore).
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('adi-controllo-novita')
  where exists (select 1 from cron.job where jobname = 'adi-controllo-novita');
select cron.schedule(
  'adi-controllo-novita',
  '10 seconds',
  $$
  select net.http_get(
    url := 'https://adi-massafra.vercel.app/api/check-updates',
    headers := jsonb_build_object('Authorization', 'Bearer IL-TUO-CRON-SECRET')
  );
  $$
);

-- Permessi notifiche push per il server dell app.
grant all on public.push_subscriptions to service_role;
grant all on public.push_state to service_role;
grant usage, select on all sequences in schema public to service_role;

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
grant insert on public.iscrizioni to anon;
grant select, insert, update, delete on public.iscrizioni to authenticated;
grant all on public.admin_users to service_role;
grant all on public.contenuti_extra to service_role;
grant all on public.iscrizioni to service_role;
