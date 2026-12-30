import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getDeviceId } from './device';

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
    const res = await fetch('/api/overrides', { cache: 'no-store' });
    const body = await res.json().catch(() => ({})) as { overrides?: Override[] };
    if (res.ok && Array.isArray(body.overrides)) add(body.overrides);
  } catch { /* offline: restano gli override del foglio/tabella */ }
  return [...byKey.values()];
}

export async function saveOverride(sezione: string, codice: string, dati: Record<string, unknown>, eliminato = false,
  cancellazione?: { motivo: string; programma_titolo: string; programma_data: string }) {
  if (!supabase) throw new Error('Supabase non configurato');
  // Salva tramite il server dell'app: grant/RLS su contenuti_extra
  // non devono bloccare l'inserimento dei collaboratori.
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo come collaboratore, poi riprova.');
  const res = await fetch('/api/save-content', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ sezione, codice, dati, eliminato, cancellazione }),
  });
  const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) throw new Error(body.error || 'Salvataggio non riuscito: riprova tra poco.');
}

/** «Salva tonalità per tutti» dai Cantici: passa solo la
 *  trasposizione. Il proprietario salva sempre; i musicisti con la
 *  prova firmata dal server (o la password musicisti, la prima
 *  volta: il server restituisce la prova da conservare sul
 *  dispositivo). Se manca la prova il server risponde con
 *  code «musicisti-proof»: l'app chiede la password una volta. */
export async function saveTrasposizione(codice: string, trasposizione: number,
  cred: { musicistiProof?: string; musicistiPassword?: string } = {}): Promise<{ musicistiProof?: string }> {
  if (!supabase) throw new Error('Supabase non configurato');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo, poi riprova.');
  const res = await fetch('/api/save-content', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({
      sezione: 'cantici', codice, dati: { trasposizione },
      deviceId: getDeviceId(), ...cred,
    }),
  });
  const body = await res.json().catch(() => ({})) as {
    ok?: boolean; error?: string; code?: string; musicistiProof?: string;
  };
  if (!res.ok || !body.ok) {
    const err = new Error(body.error || 'Salvataggio non riuscito: riprova tra poco.') as
      Error & { code?: string };
    err.code = body.code;
    throw err;
  }
  return { musicistiProof: body.musicistiProof };
}

/** Allo sblocco della sezione Musicisti: scambia la password con la
 *  prova firmata dal server, da conservare sul dispositivo. Se non
 *  riesce (rete), lo sblocco resta valido e la prova verrà chiesta
 *  al primo salvataggio della tonalità. */
export async function requestMusicistiProof(password: string): Promise<string | null> {
  if (!supabase) return null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return null;
    const res = await fetch('/api/save-content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action: 'musicisti-proof', musicistiPassword: password, deviceId: getDeviceId() }),
    });
    const body = await res.json().catch(() => ({})) as { ok?: boolean; musicistiProof?: string };
    return res.ok && body.ok && body.musicistiProof ? body.musicistiProof : null;
  } catch { return null; }
}

/** Riordino Contatti/Social con le freccette, come nell'app Muse:
 *  le due voci si scambiano di posto nel foglio Google condiviso,
 *  senza badge Novità e senza notifica (l'"Aggiornato il" di ogni
 *  riga resta quello di prima). */
export async function reorderVoce(sezione: 'contatti' | 'social',
  a: Record<string, unknown>, b: Record<string, unknown>) {
  if (!supabase) throw new Error('Supabase non configurato');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo come collaboratore, poi riprova.');
  const strip = (item: Record<string, unknown>) => {
    const { codice: _c, aggiornato: _a, ...dati } = item;
    return dati;
  };
  const res = await fetch('/api/save-content', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({
      action: 'reorder', sezione,
      a: { codice: String(a.codice), dati: strip(a), aggiornato: String(a.aggiornato ?? '') },
      b: { codice: String(b.codice), dati: strip(b), aggiornato: String(b.aggiornato ?? '') },
    }),
  });
  const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) throw new Error(body.error || 'Spostamento non riuscito: riprova tra poco.');
}

/** Carica la copertina Dirette scelta dalla galleria e ne restituisce
 *  l'indirizzo pubblico. Passa da un indirizzo firmato creato dal
 *  server (solo collaboratori); se quello non risponde prova il
 *  caricamento diretto nel bucket, come l'immagine Social. */
export async function uploadDiretteCover(blob: Blob, ext: string): Promise<string> {
  if (!supabase) throw new Error('Supabase non configurato');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo come collaboratore, poi riprova.');
  try {
    const res = await fetch('/api/upload-cover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ ext }),
    });
    const body = await res.json().catch(() => ({})) as {
      ok?: boolean; path?: string; token?: string; publicUrl?: string; error?: string;
    };
    if (!res.ok || !body.ok || !body.path || !body.token || !body.publicUrl) {
      throw new Error(body.error || 'Caricamento non riuscito: riprova tra poco.');
    }
    const { error } = await supabase.storage.from('social')
      .uploadToSignedUrl(body.path, body.token, blob, { contentType: blob.type || undefined });
    if (error) throw error;
    return body.publicUrl;
  } catch (e) {
    // Riserva: caricamento diretto (permessi admin sul bucket).
    const path = `copertina-dirette/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    const { error } = await supabase.storage.from('social')
      .upload(path, blob, { contentType: blob.type || undefined });
    if (error) throw e instanceof Error ? e : new Error('Caricamento non riuscito: riprova tra poco.');
    return supabase.storage.from('social').getPublicUrl(path).data.publicUrl;
  }
}

export async function registerParticipation(p: {
  programma_codice: string; programma_titolo: string; programma_data: string;
  nome: string; cognome: string; partecipanti: number;
}) {
  // Passa dal server: iscrizione su Supabase e nel foglio privato
  // condiviso con l'app Muse, quando Google Fogli è collegato.
  const { data: { session } } = supabase
    ? await supabase.auth.getSession()
    : { data: { session: null } };
  const res = await fetch('/api/register', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: JSON.stringify({ ...p, deviceId: getDeviceId() }),
  });
  const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) throw new Error(body.error || 'Iscrizione non riuscita: riprova tra poco.');
}

export async function registrationAdmin(action: 'update' | 'delete', i: {
  id: string; partecipanti: number; programma_titolo: string; programma_data: string;
  nome: string; cognome: string;
}) {
  if (!supabase) throw new Error('Supabase non configurato');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo come collaboratore, poi riprova.');
  const res = await fetch('/api/registration-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ action, ...i }),
  });
  const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
  if (!res.ok || !body.ok) throw new Error(body.error || 'Operazione non riuscita: riprova.');
}

export async function syncSheet(): Promise<{ ok: boolean; configured?: boolean; synced?: number; error?: string }> {
  if (!supabase) throw new Error('Supabase non configurato');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo come collaboratore, poi riprova.');
  const res = await fetch('/api/sync-sheet', {
    method: 'POST', headers: { Authorization: `Bearer ${session.access_token}` },
  });
  return await res.json().catch(() => ({ ok: false, error: 'Sincronizzazione non riuscita.' }));
}

export interface Cancellazione {
  programma_codice: string; programma_titolo: string; programma_data: string; motivo: string;
}
export async function fetchRegistrations<T>(): Promise<{ iscrizioni: T[]; cancellazioni: Cancellazione[] }> {
  const empty = { iscrizioni: [] as T[], cancellazioni: [] as Cancellazione[] };
  if (!supabase) return empty;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return empty;
  const res = await fetch('/api/registrations', { headers: { Authorization: `Bearer ${session.access_token}` } });
  const body = await res.json().catch(() => ({})) as { iscrizioni?: T[]; cancellazioni?: Cancellazione[] };
  if (!res.ok) return empty;
  return {
    iscrizioni: Array.isArray(body.iscrizioni) ? body.iscrizioni : [],
    cancellazioni: Array.isArray(body.cancellazioni) ? body.cancellazioni : [],
  };
}
