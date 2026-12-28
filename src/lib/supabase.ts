import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// URL corretto fissato nel codice: su Vercel era stato scritto con una
// "m" in meno e accesso/recupero password fallivano.
const url = 'https://ommmagmgxamnaitfvttl.supabase.co';
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null = url && anon ? createClient(url, anon) : null;
export const supabaseConfigured = Boolean(supabase);

export interface Override { sezione: string; codice: string; dati: Record<string, unknown>; eliminato: boolean; aggiornato_il: string; }

export async function fetchOverrides(): Promise<Override[]> {
  const byKey = new Map<string, Override>();
  const add = (rows: Override[]) => {
    for (const r of rows) {
      const k = `${r.sezione}|${r.codice}`;
      const prev = byKey.get(k);
      if (!prev || String(r.aggiornato_il) >= String(prev.aggiornato_il)) byKey.set(k, r);
    }
  };
  if (supabase) {
    const { data, error } = await supabase.from('contenuti_extra').select('*');
    if (!error && data) add(data as Override[]);
  }
  try {
    const res = await fetch('/api/overrides');
    const body = await res.json().catch(() => ({})) as { overrides?: Override[] };
    if (res.ok && Array.isArray(body.overrides)) add(body.overrides);
  } catch { /* offline: restano gli override del foglio/tabella */ }
  return [...byKey.values()];
}

export async function saveOverride(sezione: string, codice: string, dati: Record<string, unknown>, eliminato = false) {
  if (!supabase) throw new Error('Supabase non configurato');
  // Salva tramite il server dell'app: grant/RLS su contenuti_extra
  // non devono bloccare l'inserimento dei collaboratori.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo come collaboratore, poi riprova.');
  const res = await fetch('/api/save-content', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ sezione, codice, dati, eliminato }),
  });
  const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) throw new Error(body.error || 'Salvataggio non riuscito: riprova tra poco.');
}

export async function registerParticipation(p: {
  programma_codice: string; programma_titolo: string; programma_data: string;
  nome: string; cognome: string; partecipanti: number;
}) {
  if (!supabase) throw new Error('Iscrizioni non ancora attivate in questa app.');
  const { error } = await supabase.from('iscrizioni').insert(p);
  if (error) throw error;
}
