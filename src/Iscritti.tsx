import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Minus, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { fetchRegistrations, registerParticipation, registrationAdmin } from './lib/supabase';

export interface Iscrizione {
  id: string; programma_codice: string; programma_titolo: string; programma_data: string;
  nome: string; cognome: string; partecipanti: number; created_at: string;
}

const dataIt = (d: string) => {
  const x = new Date(`${d}T12:00:00`);
  if (isNaN(x.getTime())) return d;
  const t = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(x);
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// Testo sempre su una sola riga: parte dalla misura massima della sua
// classe (o da maxFontPx, se più piccola) e, se è più largo del
// contenitore, riduce il carattere in proporzione finché entra tutto
// (niente a capo, niente taglio). Si riadatta a ogni cambio di
// larghezza (rotazione, finestra) e di testo, e comunica la misura
// finale con onFit.
function OneLine({ as: Tag, className, maxFontPx, onFit, children }: {
  as: 'h3' | 'p'; className: string;
  maxFontPx?: number; onFit?: (px: number) => void; children: string;
}) {
  const ref = useRef<HTMLElement | null>(null);
  const onFitRef = useRef(onFit);
  onFitRef.current = onFit;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastWidth = -1;
    const fit = (force = false) => {
      const width = el.clientWidth;
      if (!width || (!force && width === lastWidth)) return;
      lastWidth = width;
      el.style.fontSize = '';
      let size = parseFloat(getComputedStyle(el).fontSize);
      if (maxFontPx != null && maxFontPx < size) {
        size = maxFontPx;
        el.style.fontSize = `${size}px`;
      }
      // Riduce finché il testo entra tutto nella larghezza disponibile.
      for (let i = 0; i < 4 && el.scrollWidth > width; i++) {
        size = size * (width / el.scrollWidth) * 0.99;
        el.style.fontSize = `${size}px`;
      }
      onFitRef.current?.(Math.round(size * 100) / 100);
    };
    fit(true);
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    let cancelled = false;
    document.fonts?.ready
      .then(() => { if (!cancelled) fit(true); })
      .catch(() => { /* carattere di sistema: la misura resta valida */ });
    return () => { cancelled = true; ro.disconnect(); };
  }, [children, maxFontPx]);
  return (
    <Tag ref={(node: HTMLElement | null) => { ref.current = node; }} className={className}>
      {children}
    </Tag>
  );
}

// Pagina "Elenco iscritti" (screenshot Ezio 2026-12-28, titoli invertiti
// 2026-12-29): data e ora, nome attività grande, "Elenco iscritti"
// piccolo sotto — entrambi sempre su una sola riga — card totale,
// pulsante dorato "+ Aggiungi iscritto", schede persona con − numero +,
// Cancella e "Aggiorna elenco". Usata sia dal programma (Programmi →
// Elenco iscritti) sia da Impostazioni → Elenco iscritti, così il
// pulsante si vede da entrambe le parti.
export default function ElencoIscritti({ codice, titolo, data, ora, voci: vociProp, onReload }: {
  codice: string; titolo: string; data: string; ora?: string;
  voci?: Iscrizione[];
  onReload?: () => void | Promise<void>;
}) {
  const [vociFetch, setVociFetch] = useState<Iscrizione[]>([]);
  const [adding, setAdding] = useState(false);
  const [nome, setNome] = useState('');
  const [cognome, setCognome] = useState('');
  const [people, setPeople] = useState(1);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  // Misura effettiva del nome attività (ridotta se il nome è lungo):
  // "Elenco iscritti" resta sempre la metà, quindi sempre più piccolo.
  const [titoloPx, setTitoloPx] = useState<number | null>(null);
  // Numero partecipanti: aggiornamento istantaneo a schermo, salvataggio
  // in sottofondo dopo una breve pausa (niente attesa né ricarica elenco
  // a ogni tocco su −/+).
  const [counts, setCounts] = useState<Record<string, number>>({});
  const saveTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const saving = useRef<Record<string, boolean>>({});
  const pendingSave = useRef<Record<string, Iscrizione>>({});

  const flushCount = useCallback(async (id: string) => {
    if (saving.current[id]) return;
    const item = pendingSave.current[id];
    if (!item) return;
    delete pendingSave.current[id];
    saving.current[id] = true;
    try {
      await registrationAdmin('update', item);
    } catch {
      setMsg('Salvataggio non riuscito, riprova con −/+.');
    } finally {
      saving.current[id] = false;
      if (pendingSave.current[id]) void flushCount(id);
    }
  }, []);

  const changeCount = useCallback((item: Iscrizione, next: number) => {
    const value = Math.min(50, Math.max(1, next));
    setCounts((c) => ({ ...c, [item.id]: value }));
    pendingSave.current[item.id] = { ...item, partecipanti: value };
    clearTimeout(saveTimers.current[item.id]);
    saveTimers.current[item.id] = setTimeout(() => void flushCount(item.id), 600);
  }, [flushCount]);

  useEffect(() => () => {
    Object.values(saveTimers.current).forEach(clearTimeout);
    Object.keys(pendingSave.current).forEach((id) => void flushCount(id));
  }, [flushCount]);

  const loadOwn = useCallback(async () => {
    const r = await fetchRegistrations<Iscrizione>();
    setVociFetch(r.iscrizioni.filter((i) =>
      i.programma_codice === codice || (i.programma_titolo === titolo && i.programma_data === data)));
  }, [codice, titolo, data]);

  useEffect(() => { if (!vociProp) void loadOwn(); }, [vociProp, loadOwn]);

  const reload = useCallback(async () => {
    if (onReload) await onReload();
    if (!vociProp) await loadOwn();
  }, [onReload, vociProp, loadOwn]);

  const voci = (vociProp ?? vociFetch).map((i) => counts[i.id] != null ? { ...i, partecipanti: counts[i.id] } : i);
  const totale = voci.reduce((t, i) => t + i.partecipanti, 0);

  return (
    <div className="iscritti-group">
      <p className="iscritti-date">{dataIt(data)}{ora ? ` · ore ${ora}` : ''}</p>
      <OneLine as="h3" className="iscritti-programme" onFit={setTitoloPx}>{titolo}</OneLine>
      <OneLine as="p" className="iscritti-subtitle"
        maxFontPx={titoloPx != null ? titoloPx / 2 : undefined}>Elenco iscritti</OneLine>
      <div className="card iscritti-total">
        <strong>Totale: {totale} {totale === 1 ? 'persona' : 'persone'}</strong>
        <span>{voci.length} {voci.length === 1 ? 'iscrizione' : 'iscrizioni'}</span>
      </div>
      {msg && !adding && <p className="error">{msg}</p>}
      {!adding && (
        <button className="primary iscritti-add" onClick={() => { setAdding(true); setNome(''); setCognome(''); setPeople(1); setMsg(''); }}>
          <Plus size={20} aria-hidden /> Aggiungi iscritto
        </button>
      )}
      {adding && (
        <div className="form iscritti-form">
          <label>Nome<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Es. Mario" autoComplete="given-name" required /></label>
          <label>Cognome<input value={cognome} onChange={(e) => setCognome(e.target.value)} placeholder="Es. Rossi" autoComplete="family-name" required /></label>
          <div className="people-field"><span>Numero partecipanti</span>
            <div className="people-selector">
              <button type="button" aria-label="Una persona in meno" onClick={() => setPeople((c) => Math.max(1, c - 1))}><Minus size={20} aria-hidden /></button>
              <input aria-label="Numero partecipanti" value={people} inputMode="numeric"
                onChange={(e) => setPeople(Math.min(50, Math.max(1, Number(e.target.value) || 1)))} />
              <button type="button" aria-label="Una persona in più" onClick={() => setPeople((c) => Math.min(50, c + 1))}><Plus size={20} aria-hidden /></button>
            </div>
          </div>
          {msg && <p className="error">{msg}</p>}
          <button className="primary" disabled={busy} onClick={async () => {
            if (!nome.trim()) { setMsg('Inserisci il nome.'); return; }
            if (!cognome.trim()) { setMsg('Inserisci il cognome.'); return; }
            setBusy(true); setMsg('');
            try {
              await registerParticipation({
                programma_codice: codice, programma_titolo: titolo, programma_data: data,
                nome: nome.trim(), cognome: cognome.trim(), partecipanti: people,
              });
              setAdding(false);
              await reload();
            } catch (e) {
              setMsg(e instanceof Error ? e.message : 'Iscrizione non riuscita, riprova.');
            } finally { setBusy(false); }
          }}>{busy ? 'Registro…' : 'Conferma partecipazione'}</button>
          <button className="ghost-btn" onClick={() => setAdding(false)}>Annulla</button>
        </div>
      )}
      <div className="cards iscritti-cards">
        {voci.map((i) => (
          <div key={i.id} className="card iscritto-card">
            <div className="iscritto-row">
              <strong>{i.nome} {i.cognome}</strong>
              <div className="iscritto-count">
                  <button aria-label="Una persona in meno" disabled={i.partecipanti <= 1}
                    onClick={() => changeCount(i, i.partecipanti - 1)}>
                    <Minus size={20} aria-hidden />
                  </button>
                <span><strong>{i.partecipanti}</strong> {i.partecipanti === 1 ? 'persona' : 'persone'}</span>
                  <button aria-label="Una persona in più"
                    onClick={() => changeCount(i, i.partecipanti + 1)}>
                    <Plus size={20} aria-hidden />
                  </button>
              </div>
            </div>
              <button className="iscritto-delete"
                onClick={async () => { if (confirm('Cancellare questa iscrizione?')) { await registrationAdmin('delete', i); void reload(); } }}>
                <Trash2 size={18} aria-hidden /> Cancella
              </button>
          </div>
        ))}
      </div>
        <button className="iscritti-refresh" onClick={() => void reload()}>
          <RefreshCw size={18} aria-hidden /> Aggiorna elenco
        </button>
    </div>
  );
}
