import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// URL corretto fissato nel codice: su Vercel era stato scritto con una
// "m" in meno e accesso/recupero password fallivano.
const url = 'https://ommmagmgxamnaitfvttl.supabase.co';
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null = url && anon ? createClient(url, anon) : null;
export const supabaseConfigured = Boolean(supabase);

export interface Override { sezione: string; codice: string; dati: Record<string, unknown>; eliminato: boolean; aggiornato_il: string; }

export async function fetchOverrides(): Promise<Override[]> {
  if (!supabase) return [];
  const { data, error } = await supabase.from('contenuti_extra').select('*');
  if (error || !data) return [];
  return data as Override[];
}

export async function saveOverride(sezione: string, codice: string, dati: Record<string, unknown>, eliminato = false) {
  if (!supabase) throw new Error('Supabase non configurato');
  const { error } = await supabase.from('contenuti_extra').upsert(
    { sezione, codice, dati, eliminato, aggiornato_il: new Date().toISOString() },
    { onConflict: 'sezione,codice' },
  );
  if (error) throw error;
}

export async function registerParticipation(p: {
  programma_codice: string; programma_titolo: string; programma_data: string;
  nome: string; cognome: string; partecipanti: number;
}) {
  if (!supabase) throw new Error('Iscrizioni non ancora attivate in questa app.');
  const { error } = await supabase.from('iscrizioni').insert(p);
  if (error) throw error;
}
