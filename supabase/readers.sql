-- ADI Massafra — Accesso lettori autorizzati.
-- Nessuna tabella nuova da creare: l'elenco lettori e l'impronta
-- dell'unico dispositivo collegato stanno in public.push_state id=6.
-- La tabella ha RLS attiva e nessuna policy pubblica: legge e scrive
-- solo il server Vercel con la chiave service_role.
-- Questo file serve solo come promemoria per una reinstallazione:
-- prima eseguire supabase/push.sql, che crea push_state e i permessi.
grant all on public.push_state to service_role;
