import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, Users, ClipboardList, ImageDown, LayoutGrid } from 'lucide-react';
import type { Contents } from './lib/types';
import { ICONS } from './lib/types';
import { saveOverride, supabase, supabaseConfigured } from './lib/supabase';

const OWNER_EMAIL = 'ezio91282@gmail.com';

type Field = { name: string; label: string; type?: 'text' | 'date' | 'time' | 'textarea' | 'checkbox' | 'select' | 'icone'; options?: string[] };
const SECTIONS: { id: string; label: string; fields: Field[]; title: (i: Record<string, unknown>) => string }[] = [
  {
    id: 'programmi', label: 'Programmi',
    fields: [
      { name: 'data', label: 'Data', type: 'date' }, { name: 'ora', label: 'Ora', type: 'time' },
      { name: 'attivita', label: 'Attività' }, { name: 'luogo', label: 'Luogo' },
      { name: 'nota', label: 'Nota', type: 'textarea' },
      { name: 'icone', label: 'Icone', type: 'icone' },
      { name: 'straordinario', label: 'Straordinario 📌', type: 'checkbox' },
      { name: 'iscrizione', label: 'Iscrizione', type: 'checkbox' },
      { name: 'archivio', label: 'Tieni in archivio', type: 'checkbox' },
    ],
    title: (i) => `${i.data ?? ''} ${i.attivita ?? ''}`,
  },
  {
    id: 'comunicazioni', label: 'Comunicazioni',
    fields: [
      { name: 'data', label: 'Data', type: 'date' }, { name: 'titolo', label: 'Titolo' },
      { name: 'testo', label: 'Testo', type: 'textarea' },
      { name: 'importante', label: 'Importante 📌', type: 'checkbox' },
      { name: 'dataFine', label: 'Data di fine', type: 'date' },
      { name: 'oraFine', label: 'Ora di fine', type: 'time' },
    ],
    title: (i) => String(i.titolo ?? ''),
  },
  {
    id: 'ebook', label: 'Ebook Classe Biblica',
    fields: [{ name: 'titolo', label: 'Titolo' }, { name: 'link', label: 'Link Canva (solo visualizzazione)' }],
    title: (i) => String(i.titolo ?? ''),
  },
  {
    id: 'cantici', label: 'Cantici',
    fields: [
      { name: 'numero', label: 'Numero' }, { name: 'titolo', label: 'Titolo' },
      { name: 'cartella', label: 'Cartella' }, { name: 'testo', label: 'Testo', type: 'textarea' },
      { name: 'accordi', label: 'Accordi (musicisti)', type: 'textarea' },
      { name: 'tonalita', label: 'Tonalità' },
    ],
    title: (i) => `${i.numero ?? ''}. ${i.titolo ?? ''}`,
  },
  {
    id: 'dirette', label: 'Dirette',
    fields: [
      { name: 'etichetta', label: 'Etichetta' }, { name: 'link', label: 'Link YouTube' },
      { name: 'condivisione', label: 'Consenti condivisione', type: 'checkbox' },
    ],
    title: (i) => String(i.etichetta ?? ''),
  },
  {
    id: 'contatti', label: 'Contatti',
    fields: [
      { name: 'nome', label: 'Nome' }, { name: 'cognome', label: 'Cognome' },
      { name: 'ruolo', label: 'Ruolo' }, { name: 'telefono', label: 'Telefono' },
      { name: 'cellulare', label: 'Cellulare' }, { name: 'email', label: 'Email' },
      { name: 'indirizzo', label: 'Indirizzo' }, { name: 'sito', label: 'Sito web' },
      { name: 'canaleWhatsapp', label: 'Canale WhatsApp' }, { name: 'note', label: 'Note', type: 'textarea' },
    ],
    title: (i) => `${i.nome ?? ''} ${i.cognome ?? ''}`,
  },
  {
    id: 'social', label: 'Social',
    fields: [
      {
        name: 'tipo', label: 'Social', type: 'select',
        options: ['facebook', 'instagram', 'youtube', 'whatsapp', 'telegram', 'tiktok', 'x', 'threads', 'messenger', 'spotify', 'altro'],
      },
      { name: 'nome', label: 'Nome' }, { name: 'dettaglio', label: 'Dettaglio' }, { name: 'link', label: 'Link' },
    ],
    title: (i) => String(i.nome ?? ''),
  },
];

interface Iscrizione {
  id: string; programma_codice: string; programma_titolo: string; programma_data: string;
  nome: string; cognome: string; partecipanti: number; created_at: string;
}

export default function Admin({ contents, onSaved }: { contents: Contents; onSaved: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [user, setUser] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [msg, setMsg] = useState('');
  const [section, setSection] = useState(SECTIONS[0]);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [iscrizioni, setIscrizioni] = useState<Iscrizione[]>([]);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [recovery, setRecovery] = useState(() => window.location.hash.includes('type=recovery'));
  const [collaboratori, setCollaboratori] = useState<string[]>([]);
  const [nuovaEmail, setNuovaEmail] = useState('');
  const [collabMsg, setCollabMsg] = useState('');
  const [collabError, setCollabError] = useState('');
  const [view, setView] = useState<'menu'|'password'|'collaboratori'|'iscritti'|'social'|'contenuti'>('menu');
  const isOwner = user?.toLowerCase() === OWNER_EMAIL;
  const editorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (editing) editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [Boolean(editing), section.id]);

  const refreshAuth = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.getUser();
    setUser(data.user?.email ?? null);
    if (data.user?.email) {
      const { data: rows } = await supabase.from('admin_users').select('email').eq('email', data.user.email);
      setIsAdmin(Boolean(rows?.length));
    } else setIsAdmin(false);
  }, []);
  useEffect(() => { void refreshAuth(); }, [refreshAuth]);
  useEffect(() => {
    if (!supabase) return;
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      void refreshAuth();
    });
    return () => sub.subscription.unsubscribe();
  }, [refreshAuth]);

  const changePassword = async () => {
    setPwMsg(''); setPwError('');
    if (newPassword.length < 6) { setPwError('La nuova password deve avere almeno 6 caratteri.'); return; }
    if (newPassword !== confirmPassword) { setPwError('Le due password non coincidono: ricontrollale.'); return; }
    setPwBusy(true);
    const { error } = await supabase!.auth.updateUser({ password: newPassword });
    setPwBusy(false);
    if (error) {
      setPwError(error.message.toLowerCase().includes('different')
        ? 'La nuova password deve essere diversa da quella attuale.'
        : 'Cambio password non riuscito: riprova tra poco.');
      return;
    }
    setNewPassword(''); setConfirmPassword(''); setRecovery(false);
    if (window.location.hash) history.replaceState(null, '', window.location.pathname + window.location.search);
    setPwMsg('Password cambiata: dalla prossima volta entra con la nuova password.');
    void refreshAuth();
  };

  const passwordForm = (
    <div className="form">
      <label>Nuova password
        <input type="password" autoComplete="new-password" value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)} /></label>
      <label>Ripeti la nuova password
        <input type="password" autoComplete="new-password" value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)} /></label>
      {pwError && <p className="error">{pwError}</p>}
      {pwMsg && <p className="success">{pwMsg}</p>}
      <button className="primary" disabled={pwBusy} onClick={() => void changePassword()}>
        {pwBusy ? 'Attendi…' : 'Cambia password'}</button>
    </div>
  );

  const loadIscrizioni = useCallback(async () => {
    if (!supabase || !isAdmin) return;
    const { data } = await supabase.from('iscrizioni').select('*').order('created_at');
    setIscrizioni((data as Iscrizione[]) ?? []);
  }, [isAdmin]);
  useEffect(() => { void loadIscrizioni(); }, [loadIscrizioni]);

  const loadCollaboratori = useCallback(async () => {
    if (!supabase || !isOwner) return;
    const { data, error } = await supabase.from('admin_users').select('email').order('email');
    if (error) { setCollabError('Elenco collaboratori non caricato: riprova.'); return; }
    setCollaboratori((data ?? []).map((r: { email: string }) => r.email));
  }, [isOwner]);
  useEffect(() => { void loadCollaboratori(); }, [loadCollaboratori]);

  if (!supabaseConfigured) {
    return (
      <main className="section admin">
        <p className="empty">Supabase non è ancora collegato: segui la guida nel file README del progetto
          (crea il progetto Supabase, esegui lo schema SQL e imposta le variabili su Vercel).</p>
      </main>
    );
  }
  if (recovery && user) {
    return (
      <main className="section admin">
        <h2>Imposta la nuova password</h2>
        <p>Hai aperto il link di recupero per {user}: scegli la nuova password.</p>
        {passwordForm}
      </main>
    );
  }
  if (!user) {
    return (
      <main className="section admin">
        <div className="form">
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          {msg && <p className="error">{msg}</p>}
          <button className="primary" onClick={async () => {
            const { error } = await supabase!.auth.signInWithPassword({ email, password });
            if (error) setMsg('Accesso non riuscito: controlla email e password.');
            else { setMsg(''); void refreshAuth(); }
          }}>Accedi</button>
          <button className="admin-secondary" onClick={async () => {
            if (!email.trim()) { setMsg('Scrivi prima la tua email, poi tocca “Password dimenticata?”.'); return; }
            const { error } = await supabase!.auth.resetPasswordForEmail(email.trim(), {
              redirectTo: `${window.location.origin}/?sezione=admin`,
            });
            setMsg(error
              ? (error.status === 429
                ? 'Troppe richieste: aspetta qualche minuto e riprova.'
                : 'Invio non riuscito: riprova tra poco.')
              : 'Ti abbiamo inviato un’email con il link per impostare una nuova password: controlla anche la posta indesiderata.');
          }}>Password dimenticata?</button>
          <button className="admin-secondary" onClick={async () => {
            if (!email.trim() || password.length < 6) {
              setMsg('Per il primo accesso scrivi email e una password di almeno 6 caratteri, poi tocca di nuovo.'); return;
            }
            const { data, error } = await supabase!.auth.signUp({ email: email.trim(), password });
            if (error) setMsg('Creazione account non riuscita: forse questa email ha già un account, prova ad accedere.');
            else if (!data.session) setMsg('Account creato: controlla la tua email e conferma, poi accedi.');
            else { setMsg(''); void refreshAuth(); }
          }}>Primo accesso: crea il tuo account</button>
          <p><small>Il primo accesso funziona solo se Ezio ha già autorizzato la tua email.</small></p>
        </div>
      </main>
    );
  }
  if (!isAdmin) {
    return (
      <main className="section admin">
        <section className="admin-card"><p className="admin-desc">Sei collegato come {user}, ma questa email non è tra gli amministratori.
          Aggiungila nella tabella admin_users di Supabase (vedi README).</p></section>
        <section className="admin-card"><h3>Cambia password</h3>{passwordForm}</section>
        <button className="admin-exit" onClick={async () => { await supabase!.auth.signOut(); void refreshAuth(); }}>Esci</button>
      </main>
    );
  }

  const items = (contents[section.id as keyof Contents] as unknown as Record<string, unknown>[]) ?? [];
  const save = async () => {
    if (!editing) return;
    try {
      const codice = String(editing.codice || `${section.id}-${Date.now().toString(36)}`);
      const { codice: _c, aggiornato: _a, predefinito: _p, ...dati } = editing;
      if (section.id === 'cantici') dati.numero = Number(dati.numero) || 0;
      if (section.id === 'social' && !dati.nome && dati.tipo) {
        dati.nome = String(dati.tipo).charAt(0).toUpperCase() + String(dati.tipo).slice(1);
      }
      await saveOverride(section.id, codice, dati);
      setEditing(null); setMsg('Salvato.'); onSaved();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Salvataggio non riuscito.'); }
  };

  return (
    <main className="section admin">
      <section className="admin-card admin-account">
        <div><strong>{user}</strong><p className="admin-desc">Le modifiche fatte qui si vedono in questa app; i contenuti del foglio Google restano sincronizzati con l’app Muse.</p></div>
        <button className="admin-exit" onClick={async () => { await supabase!.auth.signOut(); void refreshAuth(); }}>Esci</button>
      </section>
      {msg && <div className="banner">{msg}</div>}
      {view === 'menu' ? (
        <nav className="menu" aria-label="Sezioni delle impostazioni">
          {[
            { view: 'password' as const, label: 'Cambia password', sub: 'Password del tuo account', Icon: KeyRound },
            ...(isOwner ? [{ view: 'collaboratori' as const, label: 'Collaboratori autorizzati', sub: 'Autorizza o revoca i collaboratori', Icon: Users }] : []),
            { view: 'iscritti' as const, label: 'Elenco iscritti', sub: 'Agape e uscite', Icon: ClipboardList },
            { view: 'social' as const, label: 'Immagine Social', sub: 'Immagine da scaricare', Icon: ImageDown },
            { view: 'contenuti' as const, label: 'Contenuti', sub: 'Programmi, comunicazioni e altro', Icon: LayoutGrid },
          ].map(({ view: v, label, sub, Icon }, i, arr) => (
            <button key={v} className={`menu-btn${i === arr.length - 1 && arr.length % 2 === 1 ? ' wide' : ''}`}
              onClick={() => setView(v)}>
              <span className="menu-icon"><Icon aria-hidden /></span>
              <span className="menu-label">{label}</span>
              <span className="menu-sub">{sub}</span>
            </button>
          ))}
        </nav>
      ) : (
        <button className="admin-back" onClick={() => setView('menu')}>← Impostazioni</button>
      )}
      {view === 'password' && <section className="admin-card"><h3>Cambia password</h3>
      <p className="admin-desc">Qui cambi la password del tuo account collaboratore.</p>
      {passwordForm}</section>}
      {view === 'collaboratori' && isOwner && (
        <section className="admin-card">
          <h3>Collaboratori autorizzati</h3>
          <p className="admin-desc">Sezione solo per te, Ezio: qui autorizzi o revochi i collaboratori. Dopo l’autorizzazione, il collaboratore fa il primo accesso con la sua email e sceglie la sua password.</p>
          <div className="form">
            <label>Email del collaboratore
              <input type="email" value={nuovaEmail} onChange={(e) => setNuovaEmail(e.target.value)}
                placeholder="nome@esempio.it" /></label>
            {collabError && <p className="error">{collabError}</p>}
            {collabMsg && <p className="success">{collabMsg}</p>}
            <button className="primary" onClick={async () => {
              const em = nuovaEmail.trim().toLowerCase();
              setCollabMsg(''); setCollabError('');
              if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { setCollabError('Scrivi un’email valida.'); return; }
              if (collaboratori.some((c) => c.toLowerCase() === em)) { setCollabError('Questa email è già autorizzata.'); return; }
              const { error } = await supabase!.from('admin_users').insert({ email: em });
              if (error) { setCollabError('Autorizzazione non riuscita: riprova.'); return; }
              setNuovaEmail(''); setCollabMsg(`${em} è ora autorizzato come collaboratore.`);
              void loadCollaboratori();
            }}>Autorizza collaboratore</button>
          </div>
          {collaboratori.map((em) => (
            <div key={em} className="card">
              <strong>{em}</strong>
              {em.toLowerCase() === OWNER_EMAIL
                ? <span> — proprietario</span>
                : (
                  <div className="contact-actions">
                    <button onClick={async () => {
                      if (!confirm(`Revocare l’autorizzazione a ${em}? Non potrà più entrare come collaboratore.`)) return;
                      setCollabMsg(''); setCollabError('');
                      const { error } = await supabase!.from('admin_users').delete().eq('email', em);
                      if (error) { setCollabError('Revoca non riuscita: riprova.'); return; }
                      setCollabMsg(`Autorizzazione revocata a ${em}.`);
                      void loadCollaboratori();
                    }}>Revoca</button>
                  </div>
                )}
            </div>
          ))}
        </section>
      )}
      {view === 'iscritti' && <section className="admin-card"><h3>Elenco iscritti</h3>
      {iscrizioni.length === 0 && <p className="admin-desc">Nessuna iscrizione.</p>}
      {iscrizioni.map((i) => (
        <div key={i.id} className="card">
          <strong>{i.programma_titolo}</strong> · {i.programma_data}<br />
          {i.nome} {i.cognome} — {i.partecipanti} partecipanti
          <div className="contact-actions">
            <button onClick={async () => {
              await supabase!.from('iscrizioni').update({ partecipanti: Math.max(1, i.partecipanti - 1) }).eq('id', i.id);
              void loadIscrizioni();
            }}>−</button>
            <button onClick={async () => {
              await supabase!.from('iscrizioni').update({ partecipanti: i.partecipanti + 1 }).eq('id', i.id);
              void loadIscrizioni();
            }}>+</button>
            <button onClick={async () => {
              if (confirm('Cancellare questa iscrizione?')) {
                await supabase!.from('iscrizioni').delete().eq('id', i.id);
                void loadIscrizioni();
              }
            }}>Cancella</button>
          </div>
        </div>
      ))}</section>}
      {view === 'social' && <section className="admin-card"><h3>Immagine Social da scaricare</h3>
      <p className="admin-desc">Carica un’immagine, massimo 6 MB, qualità originale.</p>
      <input className="admin-file" type="file" accept="image/*" onChange={async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 6 * 1024 * 1024) { setMsg('Immagine troppo grande: massimo 6 MB, qualità originale.'); return; }
        const path = `immagine-${Date.now()}-${file.name}`;
        const { error } = await supabase!.storage.from('social').upload(path, file);
        if (error) { setMsg('Caricamento non riuscito.'); return; }
        const { data } = supabase!.storage.from('social').getPublicUrl(path);
        await saveOverride('immagine-social', 'immagine-social', { url: data.publicUrl });
        setMsg('Immagine caricata.'); onSaved();
      }} />
      {contents.immagineSocial && (
        <button className="admin-exit" onClick={async () => {
          await saveOverride('immagine-social', 'immagine-social', {}, true);
          setMsg('Immagine rimossa da questa app.'); onSaved();
        }}>Rimuovi immagine</button>
       )}</section>}
      {view === 'contenuti' && <section className="admin-card"><h3>Contenuti</h3>
      <div className="admin-sections">
        {SECTIONS.map((s) => (
          <button key={s.id} className={section.id === s.id ? 'active' : ''}
            onClick={() => { setSection(s); setEditing(null); }}>{s.label}</button>
        ))}
      </div>
      <button className="primary admin-add" onClick={() => setEditing({})}>Aggiungi</button>
      {editing && (
        <div className="form editor" ref={editorRef}>
          <h3>{editing.codice ? 'Modifica' : 'Aggiungi'} — {section.label}</h3>
          {section.fields.map((f) => (
            <label key={f.name}>{f.label}
              {f.type === 'textarea' ? (
                <textarea rows={5} value={String(editing[f.name] ?? '')}
                  onChange={(e) => setEditing({ ...editing, [f.name]: e.target.value })} />
              ) : f.type === 'checkbox' ? (
                <input type="checkbox" checked={Boolean(editing[f.name])}
                  onChange={(e) => setEditing({ ...editing, [f.name]: e.target.checked })} />
              ) : f.type === 'select' ? (
                <select value={String(editing[f.name] ?? '')}
                  onChange={(e) => {
                    const tipo = e.target.value;
                    const nome = tipo.charAt(0).toUpperCase() + tipo.slice(1);
                    setEditing({ ...editing, tipo, nome: editing.nome && editing.nome !== '' ? editing.nome : nome });
                  }}>
                  <option value="">— scegli —</option>
                  {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.type === 'icone' ? (
                <span className="icon-picker">
                  {ICONS.map((icon) => {
                    const chosen = Array.isArray(editing.icone) && (editing.icone as string[]).includes(icon.key);
                    return (
                      <button key={icon.key} type="button" className={chosen ? 'chosen' : ''}
                        onClick={() => {
                          const cur = Array.isArray(editing.icone) ? [...(editing.icone as string[])] : [];
                          const next = chosen ? cur.filter((k) => k !== icon.key) : [...cur, icon.key];
                          const auto = next.map((k) => ICONS.find((i) => i.key === k)?.nome).join(' – ');
                          const prevAuto = cur.map((k) => ICONS.find((i) => i.key === k)?.nome).join(' – ');
                          setEditing({
                            ...editing, icone: next,
                            attivita: !editing.attivita || editing.attivita === prevAuto ? auto : editing.attivita,
                          });
                        }}>{icon.emoji} {icon.nome}</button>
                    );
                  })}
                </span>
              ) : (
                <input type={f.type ?? 'text'} value={String(editing[f.name] ?? '')}
                  onChange={(e) => setEditing({ ...editing, [f.name]: e.target.value })} />
              )}
            </label>
          ))}
          {section.id === 'programmi' && Boolean(editing.luogo) && (
            <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(String(editing.luogo))}`}
              target="_blank" rel="noreferrer">Anteprima su Google Maps</a>
          )}
          <div className="contact-actions">
            <button className="primary" onClick={() => void save()}>Salva</button>
            <button onClick={() => setEditing(null)}>Annulla</button>
          </div>
        </div>
      )}
      {!editing && <>
      <div className="cards">
        {items.slice(0, section.id === 'cantici' ? 30 : 200).map((item) => (
          <div key={String(item.codice)} className="card">
            <div className="card-row"><strong>{section.title(item)}</strong></div>
            <div className="contact-actions">
              <button onClick={() => setEditing({ ...item })}>Modifica</button>
              <button onClick={async () => {
                if (confirm('Eliminare questa voce da questa app?')) {
                  await saveOverride(section.id, String(item.codice), {}, true);
                  onSaved();
                }
              }}>Elimina</button>
            </div>
          </div>
        ))}
      </div>
      {section.id === 'cantici' && <p><small>Mostrati i primi 30: per gli altri usa l’app Muse o il foglio Google.</small></p>}
      </>}

</section>}
    </main>
  );
}

// Editor inline usato dentro ogni sezione (come nell'app Muse):
// Aggiungi/Modifica/Elimina senza passare da Impostazioni → Contenuti.
export function ContentEditor({ sectionId, initial, onDone, onCancel }: {
  sectionId: string; initial: Record<string, unknown>;
  onDone: () => void; onCancel: () => void;
}) {
  const section = SECTIONS.find((s) => s.id === sectionId) ?? SECTIONS[0];
  const [editing, setEditing] = useState<Record<string, unknown>>({ ...initial });
  const [msg, setMsg] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, []);
  const save = async () => {
    try {
      const codice = String(editing.codice || `${section.id}-${Date.now().toString(36)}`);
      const { codice: _c, aggiornato: _a, predefinito: _p, ...dati } = editing;
      if (section.id === 'cantici') dati.numero = Number(dati.numero) || 0;
      if (section.id === 'social' && !dati.nome && dati.tipo) {
        dati.nome = String(dati.tipo).charAt(0).toUpperCase() + String(dati.tipo).slice(1);
      }
      await saveOverride(section.id, codice, dati);
      onDone();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Salvataggio non riuscito.'); }
  };
  return (
    <div className="form editor" ref={ref}>
      <h3>{editing.codice ? 'Modifica' : 'Aggiungi'} — {section.label}</h3>
      {section.fields.map((f) => (
        <label key={f.name}>{f.label}
          {f.type === 'textarea' ? (
            <textarea rows={5} value={String(editing[f.name] ?? '')}
              onChange={(e) => setEditing({ ...editing, [f.name]: e.target.value })} />
          ) : f.type === 'checkbox' ? (
            <input type="checkbox" checked={Boolean(editing[f.name])}
              onChange={(e) => setEditing({ ...editing, [f.name]: e.target.checked })} />
          ) : f.type === 'select' ? (
            <select value={String(editing[f.name] ?? '')}
              onChange={(e) => {
                const tipo = e.target.value;
                const nome = tipo.charAt(0).toUpperCase() + tipo.slice(1);
                setEditing({ ...editing, tipo, nome: editing.nome ? editing.nome : nome });
              }}>
              <option value="">— scegli —</option>
              {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : f.type === 'icone' ? (
            <span className="icon-picker">
              {ICONS.map((icon) => {
                const chosen = Array.isArray(editing.icone) && (editing.icone as string[]).includes(icon.key);
                return (
                  <button key={icon.key} type="button" className={chosen ? 'chosen' : ''}
                    onClick={() => {
                      const cur = Array.isArray(editing.icone) ? [...(editing.icone as string[])] : [];
                      const next = chosen ? cur.filter((k) => k !== icon.key) : [...cur, icon.key];
                      const auto = next.map((k) => ICONS.find((i) => i.key === k)?.nome).join(' – ');
                      const prevAuto = cur.map((k) => ICONS.find((i) => i.key === k)?.nome).join(' – ');
                      setEditing({ ...editing, icone: next,
                        attivita: !editing.attivita || editing.attivita === prevAuto ? auto : editing.attivita });
                    }}>{icon.emoji} {icon.nome}</button>
                );
              })}
            </span>
          ) : (
            <input type={f.type ?? 'text'} value={String(editing[f.name] ?? '')}
              onChange={(e) => setEditing({ ...editing, [f.name]: e.target.value })} />
          )}
        </label>
      ))}
      {section.id === 'programmi' && Boolean(editing.luogo) && (
        <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(String(editing.luogo))}`}
          target="_blank" rel="noreferrer">Anteprima su Google Maps</a>
      )}
      {msg && <p className="error">{msg}</p>}
      <div className="contact-actions">
        <button className="primary" onClick={() => void save()}>Salva</button>
        <button onClick={onCancel}>Annulla</button>
      </div>
    </div>
  );
}

export function AdminActions({ sectionId, item, onEdit, onSaved }: {
  sectionId: string; item: Record<string, unknown>;
  onEdit: () => void; onSaved: () => void;
}) {
  return (
    <div className="contact-actions admin-actions" onClick={(e) => e.stopPropagation()}>
      <button onClick={onEdit}>Modifica</button>
      <button onClick={async () => {
        if (confirm('Eliminare questa voce da questa app?')) {
          await saveOverride(sectionId, String(item.codice), {}, true);
          onSaved();
        }
      }}>Elimina</button>
    </div>
  );
}
