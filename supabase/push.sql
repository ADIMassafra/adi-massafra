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

-- Permessi per il server dell'app (senza: "permission denied").
grant all on public.push_subscriptions to service_role;
grant all on public.push_state to service_role;
grant usage, select on all sequences in schema public to service_role;
