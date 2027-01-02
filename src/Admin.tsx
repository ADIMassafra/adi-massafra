import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, Users, BookOpenCheck, ClipboardList, ImageDown, LayoutGrid, Sheet, Fingerprint, ChevronUp, ChevronDown, ChevronRight, Pencil, Trash2, RotateCcw, Copy, Check, ShieldCheck, Smartphone, Tablet, Monitor } from 'lucide-react';
import type { Contents } from './lib/types';
import { ICONS } from './lib/types';
import { fetchRegistrations, reorderVoce, saveOverride, supabase, supabaseConfigured, syncSheet } from './lib/supabase';
import ElencoIscritti, { type Iscrizione } from './Iscritti';
import { currentParams, updateNav } from './lib/nav';
import type { Cancellazione } from './lib/supabase';
import { enrollPasskey, passkeySupported, platformAuthenticatorAvailable, removePasskey, storedPasskey } from './lib/passkey';
import {
  EBOOK_MAX_TOTAL_PAGES, ebookExistingPagesForAppend, parsePagine,
} from './lib/ebook';
import { uploadEbookPdf } from './lib/ebookPdf';
import {
  initialProgrammeTitle, isDefaultProgrammeCode, programmeTitleAfterIcons,
  programmeUnchanged,
} from './lib/programmeEditor';

const ICON_NAMES: Record<string, string> = Object.fromEntries(
  ICONS.map((i) => [i.key, i.nome]));

const OWNER_EMAIL = 'ezio91282@gmail.com';

// Icona Pastore (opzione A scelta da Ezio, 2026-12-31): camicia e
// cravatta con contorno oro, stesso stile/dimensione/tratto dello
// scudo dorato dei collaboratori (ShieldCheck, strokeWidth 2).
export function PastorIcon({ size = 20 }: { size?: number }) {
  return (
    <svg className="pastor-icon" width={size} height={size} viewBox="0 0 24 24"
      fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M8.2 3.2 3.4 5.6 5 10.2 7 9.2V20.8h10V9.2l2 1 1.6-4.6-4.8-2.4L12 6.8Z" />
      <path d="M10.9 5.4h2.2l-.5 2.2h-1.2Z" />
      <path d="m11.4 7.6-.7 7.2 1.3 2 1.3-2-.7-7.2" />
    </svg>
  );
}

// Nome mostrato nella lista Membri autorizzati: solo nome e cognome;
// l'email compare solo per chi non ha ancora nome/cognome salvati
// (es. autorizzato a mano), così resta riconoscibile e toccabile.
// Ezio compare sempre come "Ezio Pignatelli", senza etichette.
export function memberDisplayName(m: { email: string; nome?: string | null; cognome?: string | null; role?: string }): string {
  if (m.role === 'owner' || m.email.toLowerCase() === OWNER_EMAIL) return 'Ezio Pignatelli';
  const name = [m.nome, m.cognome].filter(Boolean).join(' ').trim();
  if (name) return name;
  return m.email;
}
export function memberInitials(m: { email: string; nome?: string | null; cognome?: string | null; role?: string }): string {
  if (m.role === 'owner' || m.email.toLowerCase() === OWNER_EMAIL) return 'EP';
  const parts = [m.nome, m.cognome].filter(Boolean) as string[];
  if (parts.length) return parts.map((p) => p.trim().charAt(0).toUpperCase()).join('').slice(0, 2);
  return memberDisplayName(m).charAt(0).toUpperCase();
}

type Field = { name: string; label: string; type?: 'text' | 'date' | 'time' | 'textarea' | 'checkbox' | 'select' | 'icone'; options?: string[]; desc?: string; placeholder?: string; optional?: string };
const SECTIONS: { id: string; label: string; fields: Field[]; title: (i: Record<string, unknown>) => string }[] = [
  {
    id: 'programmi', label: 'Programmi',
    fields: [
      { name: 'data', label: 'Giorno', type: 'date' }, { name: 'ora', label: 'Ora', type: 'time' },
      { name: 'attivita', label: 'Attività', placeholder: 'Es. Culto, Classe Biblica, Riunione di preghiera' },
      { name: 'icone', label: 'Icone', type: 'icone', optional: '(facoltative, anche più di una)',
        desc: "Toccando un'icona, il suo nome esce in automatico in Attività (più icone, più nomi insieme): puoi sempre modificarlo a piacere. Nell'elenco le icone compariranno accanto al titolo dell'attività, sulla stessa riga." },
      { name: 'luogo', label: 'Luogo', optional: '(facoltativo)', placeholder: 'Es. Taranto, oppure Via Roma 1, Massafra' },
      { name: 'nota', label: 'Nota', type: 'textarea', optional: '(facoltativa)', placeholder: 'Dettagli utili per chi partecipa' },
      { name: 'straordinario', label: 'Programma straordinario', type: 'checkbox',
        desc: "Nell'elenco avrà sfondo e bordo colorati, per risaltare sugli altri." },
      { name: 'iscrizione', label: 'Iscrizione', type: 'checkbox',
        desc: "Per agape, uscite e tutto ciò dove devi sapere chi partecipa: chi legge vede il pulsante «Partecipa» e si iscrive con nome, cognome e numero di partecipanti. L'elenco degli iscritti lo vedete solo tu e i tuoi collaboratori." },
      { name: 'archivio', label: 'Tieni in archivio', type: 'checkbox',
        desc: "Passato il giorno, il programma scompare dall'app ma resta in archivio nel foglio Google. Senza spunta, passato il giorno si cancella in automatico anche dal foglio Google." },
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
    fields: [
      { name: 'titolo', label: 'Titolo' },
      { name: 'link', label: 'Link Canva (solo visualizzazione)', optional: '(facoltativo)' },
    ],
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
      { name: 'pubblico', label: 'Link pubblico', type: 'checkbox',
        desc: 'Con la spunta, la copertina delle Dirette si prende da questo link. Senza spunta il link è privato e la copertina non si prende da qui.' },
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

// Eliminazione voce: per un programma con iscrizione chiede il motivo,
// che resta nell'archivio ("Annullata per: …"), come nell'app Muse.
export async function eliminaVoce(sectionId: string, item: Record<string, unknown>): Promise<boolean> {
  if (sectionId === 'programmi' && item.iscrizione) {
    const motivo = prompt('Perché vuoi cancellare questo programma?');
    if (!motivo || !motivo.trim()) return false;
    await saveOverride(sectionId, String(item.codice), {}, true, {
      motivo: motivo.trim(),
      programma_titolo: String(item.attivita ?? ''),
      programma_data: String(item.data ?? ''),
    });
    return true;
  }
  const domanda = sectionId === 'programmi' && isDefaultProgrammeCode(item.codice)
    ? 'Eliminare solo il programma di questa data? I prossimi programmi settimanali restano come sono.'
    : 'Eliminare questa voce?';
  if (!confirm(domanda)) return false;
  await saveOverride(sectionId, String(item.codice), {}, true);
  return true;
}

// Freccette di posizionamento Contatti/Social, come nell'app Muse:
// scambiano la voce con quella sopra/sotto, ordine salvato nel
// foglio Google, senza badge Novità.
export async function spostaVoce(sectionId: string, items: Record<string, unknown>[],
  index: number, dir: -1 | 1, onSaved: () => void) {
  const other = items[index + dir];
  if (!other || (sectionId !== 'contatti' && sectionId !== 'social')) return;
  try {
    await reorderVoce(sectionId, items[index], other);
    onSaved();
  } catch (e) {
    alert(e instanceof Error ? e.message : 'Spostamento non riuscito: riprova tra poco.');
  }
}

export default function Admin({ contents, onSaved }: { contents: Contents; onSaved: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [user, setUser] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [msg, setMsg] = useState('');
  const [section, setSectionState] = useState(
    () => SECTIONS.find((x) => x.id === currentParams().get('contenuti')) ?? SECTIONS[0]);
  const setSection = (x: typeof SECTIONS[number]) => { setSectionState(x); updateNav({ contenuti: x.id }); };
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [iscrizioni, setIscrizioni] = useState<Iscrizione[]>([]);
  const [cancellazioni, setCancellazioni] = useState<Cancellazione[]>([]);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwMsg, setPwMsg] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [recovery, setRecovery] = useState(() => window.location.hash.includes('type=recovery'));
  const [collaboratori, setCollaboratori] = useState<string[]>([]);
  const [nuovaEmail, setNuovaEmail] = useState('');
  type Lettore = { email: string; nome?: string | null; cognome?: string | null; deviceRegistered: boolean; authorizedAt?: string | null; lastAccessAt?: string | null };
  const [profili, setProfili] = useState<Record<string, { nome: string; cognome: string }>>({});
  const [lettori, setLettori] = useState<Lettore[]>([]);
  // Elenco unico Membri autorizzati con gerarchia: Ezio > Pastore >
  // Collaboratori > Membri. Nella lista solo nome e cognome (camicia
  // e cravatta oro per il Pastore, scudo dorato per i collaboratori); email, pulsanti
  // e ruoli nella scheda del membro.
  type Dispositivo = { id: string; label: string; kind: 'phone' | 'tablet' | 'computer' };
  type Membro = { email: string; nome?: string | null; cognome?: string | null;
    role: 'reader' | 'collaborator' | 'pastor' | 'owner'; deviceRegistered: boolean;
    devices?: Dispositivo[] };
  // Ruolo di chi sta guardando, deciso dal server: decide quali
  // pulsanti di ruolo e rimozione si vedono nella scheda.
  const [actorRole, setActorRole] = useState<'owner' | 'pastor' | 'collaborator' | null>(null);
  const [membri, setMembri] = useState<Membro[]>([]);
  const [membroAperto, setMembroAperto] = useState<string | null>(null);
  // Conferma rimozione dalla scheda: toccando «Rimuovi» si apre
  // solo questa finestra (nome + domanda); la rimozione parte
  // esclusivamente dal pulsante «Rimuovi» della finestra, mentre
  // «Annulla» (o tocco fuori / Esc) la chiude senza fare niente.
  const [rimozioneDaConfermare, setRimozioneDaConfermare] =
    useState<{ email: string; name: string; role: Membro['role'] } | null>(null);
  type Richiesta = { email: string; nome?: string | null; cognome?: string | null; status: 'pending'|'rejected'; requestedAt?: string | null };
  const [richieste, setRichieste] = useState<Richiesta[]>([]);
  const [nuovaEmailLettore, setNuovaEmailLettore] = useState('');
  const [lettoriMsg, setLettoriMsg] = useState('');
  const [lettoriError, setLettoriError] = useState('');
  const [lettoriBusy, setLettoriBusy] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState('');
  const copyEmail = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setCopiedEmail(value);
    window.setTimeout(() => setCopiedEmail((current) => current === value ? '' : current), 2500);
  };
  const copyEmailButton = (value: string, className?: string) => (
    <button type="button" className={className} onClick={() => void copyEmail(value)}>
      {copiedEmail === value
        ? <><Check size={16} aria-hidden /> Email copiata</>
        : <><Copy size={16} aria-hidden /> Copia email</>}
    </button>
  );
  const [collabMsg, setCollabMsg] = useState('');
  const [collabError, setCollabError] = useState('');
  const [addNome,setAddNome]=useState(''); const [addCognome,setAddCognome]=useState(''); const [addPeople,setAddPeople]=useState(1); const [addMsg,setAddMsg]=useState(''); const [addBusy,setAddBusy]=useState(false);
  type AdminView = 'menu'|'password'|'sblocco'|'lettori'|'collaboratori'|'iscritti'|'social'|'contenuti'|'fogli';
  const [view, setViewState] = useState<AdminView>(() => {
    const v = currentParams().get('impostazioni');
    const valid: AdminView[] = ['password','sblocco','lettori','collaboratori','iscritti','social','contenuti','fogli'];
    return v && valid.includes(v as AdminView) ? (v as AdminView) : 'menu';
  });
  // Sottopagina Impostazioni nell'URL: al pull-to-refresh si resta qui.
  const setView = (v: AdminView) => { setViewState(v); setRimozioneDaConfermare(null); if (v !== 'lettori') setMembroAperto(null); updateNav({ impostazioni: v === 'menu' ? null : v }); };
  const isOwner = user?.toLowerCase() === OWNER_EMAIL;
  // Menù Impostazioni del solo proprietario: un collaboratore che
  // arriva da un vecchio link torna al menù con i suoi quattro menù.
  useEffect(() => {
    if (authChecked && user && isAdmin && !isOwner &&
        ['collaboratori', 'social', 'contenuti', 'fogli'].includes(view)) setView('menu');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authChecked, user, isAdmin, isOwner, view]);
  const [passkeyActive, setPasskeyActive] = useState(false);
  const [passkeyPlatformOk, setPasskeyPlatformOk] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyMsg, setPasskeyMsg] = useState('');
  const [passkeyError, setPasskeyError] = useState('');
  useEffect(() => { setPasskeyActive(Boolean(storedPasskey(user))); }, [user]);
  useEffect(() => { void platformAuthenticatorAvailable().then(setPasskeyPlatformOk); }, []);
  const editorRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (editing) editorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [Boolean(editing), section.id]);
  // Banner di conferma (es. "Sincronizzato: …"): si chiude da solo dopo 3 secondi,
  // come il banner "Link copiato". Quello "in corso…" resta finché arriva l'esito.
  useEffect(() => {
    if (!msg || msg.includes('in corso')) return;
    const t = setTimeout(() => setMsg(''), 3000);
    return () => clearTimeout(t);
  }, [msg]);

  const readerAccessAction = useCallback(async (action: string, email?: string,
    extra?: { role?: string; enabled?: boolean; deviceId?: string }) => {
    if (!supabase) throw new Error('Supabase non configurato');
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Accedi di nuovo come responsabile, poi riprova.');
    const res = await fetch('/api/reader-access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ action, email, ...extra }),
    });
    const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string; emailSent?: boolean; readers?: Lettore[]; members?: Membro[]; requests?: Richiesta[]; profiles?: Record<string, { nome: string; cognome: string }>; actorRole?: 'owner' | 'pastor' | 'collaborator' };
    if (!res.ok || !body.ok) throw new Error(body.error || 'Operazione non riuscita: riprova.');
    if (body.readers) setLettori(body.readers);
    if (body.members) setMembri(body.members);
    if (body.requests) setRichieste(body.requests);
    if (body.profiles) setProfili(body.profiles);
    if (body.actorRole) setActorRole(body.actorRole);
    return body;
  }, []);
  const loadLettori = useCallback(async () => {
    if (!isAdmin) return;
    try { await readerAccessAction('list'); }
    catch { setLettoriError('Elenco membri non caricato: riprova.'); }
  }, [isAdmin, readerAccessAction]);
  useEffect(() => { void loadLettori(); }, [loadLettori]);

  const refreshAuth = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.getUser();
    setUser(data.user?.email ?? null);
    if (data.user?.email) {
      if (data.user.email.toLowerCase() === OWNER_EMAIL) {
        setIsAdmin(true); setActorRole('owner');
      } else {
        // Il ruolo (Pastore/Collaboratore, anche storico) lo decide
        // il server: se lo riconosce responsabile, la lista membri
        // si carica e arriva anche il suo ruolo nella gerarchia.
        // Una vecchia riga admin_users di chi è stato rimosso o
        // retrocesso non basta più per entrare in Impostazioni.
        try { await readerAccessAction('list'); setIsAdmin(true); }
        catch { setIsAdmin(false); setActorRole(null); }
      }
    } else { setIsAdmin(false); setActorRole(null); }
    setAuthChecked(true);
  }, [readerAccessAction]);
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
    const r = await fetchRegistrations<Iscrizione>();
    setIscrizioni(r.iscrizioni); setCancellazioni(r.cancellazioni);
  }, [isAdmin]);
  useEffect(() => { void loadIscrizioni(); }, [loadIscrizioni]);

  const loadCollaboratori = useCallback(async () => {
    if (!supabase || !isOwner) return;
    const { data, error } = await supabase.from('admin_users').select('email').order('email');
    if (error) { setCollabError('Elenco collaboratori non caricato: riprova.'); return; }
    const emails = (data ?? []).map((r: { email: string }) => r.email);
    setCollaboratori(emails);
    // Sincronizza l'elenco usato per le notifiche push: il server
    // lo unisce ai ruoli Pastore/Collaboratore assegnati dalla
    // scheda e toglie chi è stato rimosso o retrocesso.
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) {
        await fetch('/api/subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ action: 'sync-collaborators', emails }),
        });
      }
    } catch { /* riproverà alla prossima apertura delle Impostazioni */ }
  }, [isOwner]);
  useEffect(() => { void loadCollaboratori(); }, [loadCollaboratori]);

  // Revoca collaboratore dalla sezione Collaboratori autorizzati
  // (solo Ezio): toglie il ruolo Collaboratore dal server, la
  // persona resta membro. La riga admin_users si toglie anche, per
  // tenere allineato l'elenco storico.
  const revocaCollaboratore = async (em: string): Promise<'ok' | 'cancelled' | 'error'> => {
    if (!confirm(`Revocare l’autorizzazione a ${em}? Resta membro, ma non potrà più entrare come collaboratore.`)) return 'cancelled';
    try {
      await readerAccessAction('set-role', em, { role: 'collaborator', enabled: false });
    } catch { return 'error'; }
    await supabase!.from('admin_users').delete().eq('email', em);
    await loadCollaboratori();
    await loadLettori();
    return 'ok';
  };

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
          <p className="login-note">Accesso riservato ai responsabili, previa autorizzazione.</p>
        </div>
      </main>
    );
  }
  if (!isAdmin) {
    return (
      <main className="section admin">
        <section className="admin-card"><p className="admin-desc">Sei collegato come {user}, ma questa email non è tra i responsabili.
          Ezio o il Pastore possono assegnarti il ruolo Collaboratore dalla tua scheda in Membri autorizzati.</p></section>
        <section className="admin-card"><h3>Cambia password</h3>{passwordForm}</section>
        <button className="admin-exit" onClick={async () => { await supabase!.auth.signOut(); void refreshAuth(); }}>Esci</button>
      </main>
    );
  }

  // Se il server non ha ancora restituito l'elenco unico (vecchia
  // versione in cache), si ripiega sui lettori già caricati.
  const membriVisibili: Membro[] = membri.length ? membri : lettori.map((l) => ({
    email: l.email, nome: l.nome, cognome: l.cognome,
    role: l.email.toLowerCase() === OWNER_EMAIL ? 'owner' as const
      : collaboratori.some((c) => c.toLowerCase() === l.email.toLowerCase()) ? 'collaborator' as const : 'reader' as const,
    deviceRegistered: l.deviceRegistered, devices: [],
  }));
  const membroSel = membroAperto
    ? membriVisibili.find((m) => m.email.toLowerCase() === membroAperto.toLowerCase()) ?? null
    : null;
  // Gerarchia nella scheda: Ezio vede Pastore + Collaboratore, il
  // Pastore solo Collaboratore, i collaboratori nessun pulsante di
  // ruolo. Il server applica le stesse regole anche fuori dall'app.
  const effectiveActor: 'owner' | 'pastor' | 'collaborator' =
    isOwner ? 'owner' : actorRole ?? 'collaborator';
  const actorRank = effectiveActor === 'owner' ? 4 : effectiveActor === 'pastor' ? 3 : 2;
  const targetRank = (role: Membro['role']) =>
    role === 'owner' ? 4 : role === 'pastor' ? 3 : role === 'collaborator' ? 2 : 1;
  const toggleRole = async (membro: Membro, role: 'pastor' | 'collaborator', enabled: boolean) => {
    const name = memberDisplayName(membro);
    const question = role === 'pastor'
      ? enabled
        ? `Assegnare ${name} come Pastore? Avrà gli stessi permessi dei collaboratori e potrà assegnare o togliere il ruolo Collaboratore e rimuovere collaboratori e membri.`
        : `Togliere il ruolo Pastore a ${name}? Resta collaboratore.`
      : enabled
        ? `Assegnare ${name} come collaboratore? Potrà modificare i contenuti, gestire membri e iscritti ed entrare da più dispositivi.`
        : `Togliere il ruolo Collaboratore a ${name}? Resta membro, su un solo dispositivo.`;
    if (!confirm(question)) return;
    setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
    try {
      await readerAccessAction('set-role', membro.email, { role, enabled });
      // Allinea anche l'elenco storico admin_users quando tocca a
      // Ezio (il Pastore non può scriverci: vale il ruolo sul server).
      if (isOwner) {
        if (enabled) await supabase!.from('admin_users').insert({ email: membro.email });
        else if (role === 'collaborator') await supabase!.from('admin_users').delete().eq('email', membro.email);
        void loadCollaboratori();
      }
      setLettoriMsg(role === 'pastor'
        ? enabled ? `${name} è ora Pastore.` : `${name} non è più Pastore: resta collaboratore.`
        : enabled ? `${name} è ora collaboratore.` : `${name} non è più collaboratore: resta membro.`);
    } catch (e) {
      setLettoriError(e instanceof Error ? e.message : 'Cambio ruolo non riuscito: riprova.');
    } finally { setLettoriBusy(false); }
  };
  // Rimozione vera e propria: chiamata SOLO dal pulsante «Rimuovi»
  // della finestra di conferma. Ricontrolla la gerarchia (Ezio >
  // Pastore > Collaboratori > Membri, mai se stesso/proprietario)
  // prima di chiamare il server, che applica le stesse regole.
  const confermaRimozioneMembro = async () => {
    const target = rimozioneDaConfermare;
    if (!target || lettoriBusy) return;
    if (target.role === 'owner' || actorRank <= targetRank(target.role)
        || target.email.toLowerCase() === user?.toLowerCase()) {
      setRimozioneDaConfermare(null);
      setLettoriError('Non puoi rimuovere questa persona.');
      return;
    }
    setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
    try {
      await readerAccessAction('remove', target.email);
      if (isOwner) {
        await supabase!.from('admin_users').delete().eq('email', target.email);
        void loadCollaboratori();
      }
      setRimozioneDaConfermare(null);
      setMembroAperto(null);
      setLettoriMsg(`${target.email} rimosso dai membri autorizzati.`);
    } catch (e) {
      setRimozioneDaConfermare(null);
      setLettoriError(e instanceof Error ? e.message : 'Rimozione non riuscita: riprova.');
    } finally { setLettoriBusy(false); }
  };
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
      {view !== 'iscritti' && <section className="admin-card admin-account">
        <div><strong>{user}</strong><p className="admin-desc">Le modifiche fatte qui vanno nel foglio Google condiviso con l’app Muse: tutt’una.</p></div>
        <button className="admin-exit" onClick={async () => { await supabase!.auth.signOut(); void refreshAuth(); }}>Esci</button>
      </section>}
      {msg && <div className="banner">{msg}</div>}
      {view === 'menu' && passkeySupported() && !passkeyActive && (
        <section className="admin-card">
          <h3>Proteggi questo dispositivo</h3>
          <p className="admin-desc">Attiva lo sblocco con impronta, volto, PIN o segno: ogni volta che entri in Impostazioni o esci dall’anteprima lettori, l’app lo chiederà. Chi non sblocca resta lettore. Vale solo su questo dispositivo: puoi attivarlo anche su telefono e tablet, uno alla volta.</p>
          <button className="primary" onClick={() => setView('sblocco')}>Attiva sblocco con impronta / PIN</button>
        </section>
      )}
      {view === 'menu' ? (
        <nav className="menu" aria-label="Sezioni delle impostazioni">
          {[
            { view: 'password' as const, label: 'Cambio password', sub: 'Password del tuo account', Icon: KeyRound },
            { view: 'sblocco' as const, label: 'Sblocco dispositivo', sub: 'Impronta, volto, PIN o segno', Icon: Fingerprint },
            { view: 'lettori' as const, label: 'Membri autorizzati', sub: richieste.some(r=>r.status==='pending') ? `${richieste.filter(r=>r.status==='pending').length} richieste in attesa` : 'Un solo dispositivo per membro', Icon: BookOpenCheck },
            { view: 'iscritti' as const, label: 'Elenco iscritti', sub: 'Agape e uscite', Icon: ClipboardList },
            ...(isOwner ? [{ view: 'collaboratori' as const, label: 'Collaboratori autorizzati', sub: 'Autorizza o revoca i collaboratori', Icon: Users }] : []),
            ...(isOwner ? [{ view: 'social' as const, label: 'Immagine Social', sub: 'Immagine da scaricare', Icon: ImageDown }] : []),
            ...(isOwner ? [{ view: 'contenuti' as const, label: 'Contenuti', sub: 'Programmi, comunicazioni e altro', Icon: LayoutGrid }] : []),
            ...(isOwner ? [{ view: 'fogli' as const, label: 'Google Fogli', sub: 'Sincronizza con l’app Muse', Icon: Sheet }] : []),
          ].map(({ view: v, label, sub, Icon }, i, arr) => (
            <button key={v} className={`menu-btn${i === arr.length - 1 && arr.length % 2 === 1 ? ' wide' : ''}`}
              onClick={() => setView(v)}>
              <span className="menu-icon"><Icon aria-hidden /></span>
              <span className="menu-label">{label}</span>
              <span className="menu-sub">{sub}</span>
            </button>
          ))}
        </nav>
      ) : view === 'lettori' && membroSel ? (
        <button className="admin-back" onClick={() => { setRimozioneDaConfermare(null); setMembroAperto(null); }}>‹ Membri autorizzati</button>
      ) : (
        <button className="admin-back" onClick={() => setView('menu')}>← Impostazioni</button>
      )}
      {view === 'password' && <section className="admin-card"><h3>Cambio password</h3>
      <p className="admin-desc">Qui cambi la password del tuo account collaboratore.</p>
      {passwordForm}</section>}
      {view === 'sblocco' && <section className="admin-card">
        <h3>Sblocco con impronta / PIN</h3>
        <p className="admin-desc">
          {passkeyActive
            ? 'Attivo su questo dispositivo. Ogni volta che entri in Impostazioni o esci dall’anteprima lettori, l’app chiede impronta, volto, PIN o segno di questo dispositivo; in alternativa puoi sempre usare la password. Chi non sblocca resta lettore.'
            : 'Non ancora attivo su questo dispositivo. Attivandolo, ogni volta che entri in Impostazioni o esci dall’anteprima lettori, l’app chiederà impronta, volto, PIN o segno di questo dispositivo; in alternativa potrai sempre usare la password. Chi non sblocca resta lettore.'}
        </p>
        <p className="admin-desc">L’attivazione vale solo per questo dispositivo e per il tuo account: se hai telefono e tablet, attivalo su entrambi, uno alla volta. La chiave resta sul dispositivo, non viene inviata da nessuna parte. Durante l’attivazione il dispositivo chiede di confermare due volte con impronta/PIN: la prima crea lo sblocco, la seconda lo prova subito, così sei sicuro che su questo dispositivo funziona.</p>
        {!passkeySupported() && <p className="error">Questo dispositivo o browser non supporta lo sblocco con impronta/PIN: continuerai a entrare con la password.</p>}
        {passkeySupported() && !passkeyPlatformOk && !passkeyActive && <p className="admin-desc">Se questo dispositivo ha impronta, volto, PIN o segno, tocca il pulsante qui sotto per attivarlo anche qui: ogni dispositivo del collaboratore ha il suo sblocco.</p>}
        {passkeyError && <p className="error">{passkeyError}</p>}
        {passkeyMsg && <p className="success">{passkeyMsg}</p>}
        {passkeySupported() && !passkeyActive && (
          <button className="primary" disabled={passkeyBusy} onClick={async () => {
            if (!user) return;
            setPasskeyBusy(true); setPasskeyMsg(''); setPasskeyError('');
            try {
              await enrollPasskey(user);
              setPasskeyActive(true);
              setPasskeyMsg('Sblocco attivato su questo dispositivo.');
            } catch (e) {
              setPasskeyError(e instanceof Error && e.message
                ? e.message
                : 'Attivazione annullata o non riuscita: puoi riprovare, oppure continuare con la password.');
            } finally { setPasskeyBusy(false); }
          }}>{passkeyBusy ? 'Attendi…' : 'Attiva su questo dispositivo'}</button>
        )}
        {passkeyActive && (<>
          <button className="admin-secondary" disabled={passkeyBusy} onClick={async () => {
            if (!user) return;
            setPasskeyBusy(true); setPasskeyMsg(''); setPasskeyError('');
            try {
              await enrollPasskey(user);
              setPasskeyActive(true);
              setPasskeyMsg('Sblocco riattivato su questo dispositivo.');
            } catch (e) {
              setPasskeyActive(Boolean(storedPasskey(user)));
              setPasskeyError(e instanceof Error && e.message
                ? e.message
                : 'Riattivazione annullata o non riuscita: puoi riprovare, oppure continuare con la password.');
            } finally { setPasskeyBusy(false); }
          }}>{passkeyBusy ? 'Attendi…' : 'Riattiva su questo dispositivo'}</button>
          <button className="admin-exit" disabled={passkeyBusy} onClick={() => {
            if (!user) return;
            if (!confirm('Disattivare lo sblocco con impronta/PIN su questo dispositivo? Tornerai a entrare con la password.')) return;
            removePasskey(user);
            setPasskeyActive(false);
            setPasskeyMsg('Sblocco disattivato su questo dispositivo: si torna alla password.');
          }}>Disattiva su questo dispositivo</button>
        </>)}
      </section>}
      {view === 'lettori' && isAdmin && membroSel && (
        <section className="admin-card member-detail-card">
          <h3>Scheda membro</h3>
          {lettoriError && <p className="error">{lettoriError}</p>}
          {lettoriMsg && <p className="success">{lettoriMsg}</p>}
          <div className="member-detail">
            <span className="member-avatar large" aria-hidden>{memberInitials(membroSel)}</span>
            <strong className="member-detail-name">{memberDisplayName(membroSel)}</strong>
            {membroSel.role === 'pastor' && (
              <span className="member-role-pill pastor">
                <PastorIcon size={17} /> Pastore
              </span>
            )}
            {membroSel.role === 'collaborator' && (
              <span className="member-role-pill">
                <ShieldCheck size={17} aria-hidden /> Collaboratore
              </span>
            )}
            <span className="member-email-label">Email</span>
            <span className="member-email-box">{membroSel.email}</span>
          </div>
          <div className="member-actions">
            {copyEmailButton(membroSel.email, 'member-action')}
            <button type="button" className="member-action"
              disabled={lettoriBusy}
              onClick={async () => {
                // Mai un pulsante morto: se il reset non si può fare,
                // toccandolo si legge subito il perché.
                if (membroSel.role === 'owner') {
                  setLettoriMsg(''); setLettoriError('Da qui non si può resettare.');
                  return;
                }
                if (membroSel.role !== 'reader') {
                  setLettoriMsg('');
                  setLettoriError('Entra da più dispositivi: rimuovi il singolo dispositivo dall’elenco qui sotto.');
                  return;
                }
                if (!membroSel.deviceRegistered) {
                  setLettoriMsg('');
                  setLettoriError('Nessun dispositivo collegato: deve prima entrare nell’app; il primo accesso collegherà il suo dispositivo. Dopo, Reset dispositivo si potrà usare per cambiarlo.');
                  return;
                }
                if (!confirm(`Reset dispositivo per ${membroSel.email}? Il vecchio dispositivo non potrà più entrare e il nuovo primo accesso collegherà il nuovo dispositivo.`)) return;
                setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
                try {
                  await readerAccessAction('reset-device', membroSel.email);
                  setLettoriMsg(`Dispositivo resettato per ${membroSel.email}: ora può accedere dal nuovo dispositivo.`);
                } catch (e) {
                  setLettoriError(e instanceof Error ? e.message : 'Reset non riuscito: riprova.');
                } finally { setLettoriBusy(false); }
              }}><RotateCcw size={16} aria-hidden /> {lettoriBusy ? 'Attendi…' : 'Reset dispositivo'}</button>
            {/* Apre solo la finestra di conferma: qui non si rimuove
                ancora nessuno, serve il «Rimuovi» della finestra. */}
            <button type="button" className="member-action danger"
              disabled={lettoriBusy || membroSel.role === 'owner'
                || actorRank <= targetRank(membroSel.role)}
              onClick={() => setRimozioneDaConfermare({
                email: membroSel.email,
                name: memberDisplayName(membroSel),
                role: membroSel.role,
              })}><Trash2 size={16} aria-hidden /> Rimuovi</button>
          </div>
          <div className="member-devices">
            <h4>Dispositivi collegati ({membroSel.devices?.length ?? 0})</h4>
            {(membroSel.devices?.length ?? 0) === 0 ? (
              <p className="member-devices-empty">Nessun dispositivo collegato: comparirà qui dopo il primo accesso nell’app.</p>
            ) : membroSel.devices!.map((d) => (
              <div key={d.id} className="member-device-row">
                <span className="member-device-icon" aria-hidden>
                  {d.kind === 'tablet' ? <Tablet size={22} /> : d.kind === 'computer' ? <Monitor size={22} /> : <Smartphone size={22} />}
                </span>
                <strong className="member-device-label">{d.label}</strong>
                {membroSel.role === 'owner' ? (
                  <span className="member-device-protected">Protetto</span>
                ) : actorRank > targetRank(membroSel.role) ? (
                  <button type="button" className="member-device-remove" disabled={lettoriBusy}
                    onClick={async () => {
                      if (!confirm(`Rimuovere ${d.label} dai dispositivi collegati di ${memberDisplayName(membroSel)}? Solo questo dispositivo non potrà più entrare; gli altri restano collegati.`)) return;
                      setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
                      try {
                        await readerAccessAction('remove-device', membroSel.email, { deviceId: d.id });
                        setLettoriMsg(`Dispositivo rimosso: ${d.label}.`);
                      } catch (e) {
                        setLettoriError(e instanceof Error ? e.message : 'Rimozione dispositivo non riuscita: riprova.');
                      } finally { setLettoriBusy(false); }
                    }}>Rimuovi</button>
                ) : null}
              </div>
            ))}
            <p className="member-devices-note">
              {membroSel.role === 'owner'
                ? 'I tuoi dispositivi: nessuno può rimuoverli.'
                : actorRank > targetRank(membroSel.role)
                  ? 'Rimuovi solo il dispositivo che scegli.'
                  : 'Dispositivi collegati a questa persona.'}
            </p>
          </div>
          {membroSel.role !== 'owner' && effectiveActor !== 'collaborator' && (
            <div className="member-role-actions" aria-label="Ruoli">
              {effectiveActor === 'owner' && (
                <button type="button"
                  className={`member-role-toggle pastor${membroSel.role === 'pastor' ? ' active' : ''}`}
                  aria-pressed={membroSel.role === 'pastor'}
                  disabled={lettoriBusy}
                  onClick={() => void toggleRole(membroSel, 'pastor', membroSel.role !== 'pastor')}>
                  <PastorIcon size={17} /> Pastore
                  {membroSel.role === 'pastor' && <Check size={16} aria-hidden />}
                </button>
              )}
              <button type="button"
                className={`member-role-toggle${membroSel.role === 'collaborator' || membroSel.role === 'pastor' ? ' active' : ''}`}
                aria-pressed={membroSel.role === 'collaborator' || membroSel.role === 'pastor'}
                disabled={lettoriBusy || membroSel.role === 'pastor'}
                title={membroSel.role === 'pastor' ? 'Il Pastore è collaboratore in automatico' : undefined}
                onClick={() => void toggleRole(membroSel, 'collaborator', membroSel.role === 'reader')}>
                <ShieldCheck size={17} aria-hidden /> Collaboratore
                {(membroSel.role === 'collaborator' || membroSel.role === 'pastor') && <Check size={16} aria-hidden />}
              </button>
            </div>
          )}
          <p className="member-note">
            {membroSel.role === 'owner'
              ? 'Da qui non si può rimuovere né resettare.'
              : membroSel.role === 'pastor'
                ? 'È il Pastore: ha gli stessi permessi dei collaboratori, può assegnare o togliere il ruolo Collaboratore e rimuovere collaboratori e membri. Entra da più dispositivi: da qui puoi rimuovere un singolo dispositivo.'
                : membroSel.role === 'collaborator'
                  ? actorRank > targetRank(membroSel.role)
                    ? 'È un collaboratore: può entrare da più dispositivi, rimuovibili uno alla volta qui sopra. Con Rimuovi perde subito accesso e notifiche.'
                    : 'È un collaboratore: può entrare da più dispositivi. I suoi dispositivi li possono rimuovere solo Ezio e il Pastore.'
                  : membroSel.deviceRegistered
                    ? 'Dispositivo collegato: da qui puoi copiare l’email, resettare il dispositivo o rimuoverlo.'
                    : 'Nessun dispositivo collegato: deve prima entrare nell’app e il primo accesso collegherà il suo dispositivo.'}
          </p>
          {rimozioneDaConfermare && (
            <div className="member-remove-overlay"
              onClick={() => { if (!lettoriBusy) setRimozioneDaConfermare(null); }}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !lettoriBusy) setRimozioneDaConfermare(null);
              }}>
              <div className="admin-card member-remove-card" role="alertdialog" aria-modal="true"
                aria-labelledby="member-remove-question"
                aria-describedby="member-remove-consequence"
                onClick={(e) => e.stopPropagation()}>
                <strong className="member-remove-name">{rimozioneDaConfermare.name}</strong>
                <span className="member-remove-email">{rimozioneDaConfermare.email}</span>
                <p id="member-remove-question" className="member-remove-question">
                  {'Vuoi rimuovere proprio questa persona dall\'app?'}
                </p>
                <p id="member-remove-consequence" className="admin-desc">
                  Viene cancellato tutto: account, dispositivo e notifiche. Per rientrare dovrà rifare Primo accesso e attendere una nuova autorizzazione.
                </p>
                <div className="member-remove-actions">
                  {/* Annulla chiude e basta: nessuna chiamata, nessuna rimozione. */}
                  <button type="button" className="member-remove-cancel" autoFocus
                    disabled={lettoriBusy}
                    onClick={() => setRimozioneDaConfermare(null)}>Annulla</button>
                  <button type="button" className="member-remove-confirm"
                    disabled={lettoriBusy}
                    onClick={() => void confermaRimozioneMembro()}>
                    <Trash2 size={17} aria-hidden /> Rimuovi
                  </button>
                </div>
              </div>
            </div>
          )}
        </section>
      )}
      {view === 'lettori' && isAdmin && !membroSel && (
        <section className="admin-card">
          <h3>Membri autorizzati</h3>
          <p className="admin-desc">Tocca un nome per aprire la sua scheda.</p>
          {lettoriError && <p className="error">{lettoriError}</p>}
          {lettoriMsg && <p className="success">{lettoriMsg}</p>}
          {(richieste.some(r=>r.status==='pending') || richieste.some(r=>r.status==='rejected')) && <>
          <p className="admin-desc">Chi si iscrive con Primo accesso compare qui sotto: tocca «Autorizza» e gli arriva un’email con il link per entrare, sul suo unico dispositivo.</p>
          <h4>Richieste in attesa</h4>
          {richieste.filter(r=>r.status==='pending').length===0 && <p className="admin-desc">Nessuna richiesta in attesa.</p>}
          {richieste.filter(r=>r.status==='pending').map((q)=>(
            <div key={q.email} className="card">
              {q.nome && q.cognome ? <><strong className="person-name">{q.nome} {q.cognome}</strong><p className="person-email">{q.email}</p></> : <strong>{q.email}</strong>}
              <div className="contact-actions">
                {copyEmailButton(q.email)}
                <button disabled={lettoriBusy} onClick={async()=>{
                  setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
                  try { const b=await readerAccessAction('approve',q.email);
                    setLettoriMsg(b.emailSent ? `Autorizzato: email con il link di accesso inviata a ${q.email}. Deve aprirla sul dispositivo che userà.` : `Autorizzato ${q.email}, ma l’email non è partita: può entrare con email e password.`);
                  } catch(e){ setLettoriError(e instanceof Error?e.message:'Autorizzazione non riuscita: riprova.'); }
                  finally{ setLettoriBusy(false); }
                }}>Autorizza</button>
                <button disabled={lettoriBusy} onClick={async()=>{
                  if(!confirm(`Rifiutare la richiesta di ${q.email}? Non potrà entrare.`)) return;
                  setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
                  try{ await readerAccessAction('reject',q.email); setLettoriMsg(`Richiesta di ${q.email} rifiutata.`); }
                  catch(e){ setLettoriError(e instanceof Error?e.message:'Rifiuto non riuscito: riprova.'); }
                  finally{ setLettoriBusy(false); }
                }}>Rifiuta</button>
              </div>
            </div>
          ))}
          {richieste.some(r=>r.status==='rejected') && <>
            <h4>Richieste rifiutate</h4>
            {richieste.filter(r=>r.status==='rejected').map((q)=>(
              <div key={q.email} className="card">
                {q.nome && q.cognome ? <><strong className="person-name">{q.nome} {q.cognome}</strong><p className="person-email">{q.email}</p></> : <strong>{q.email}</strong>}
                <div className="contact-actions">{copyEmailButton(q.email)}<button disabled={lettoriBusy} onClick={async()=>{
                  setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
                  try{ const b=await readerAccessAction('approve',q.email);
                    setLettoriMsg(b.emailSent?`Autorizzato: email con il link inviata a ${q.email}.`:`Autorizzato ${q.email}: può entrare con email e password.`);
                  }catch(e){ setLettoriError(e instanceof Error?e.message:'Autorizzazione non riuscita.'); }
                  finally{ setLettoriBusy(false); }
                }}>Autorizza</button></div>
              </div>
            ))}
          </>}
          </>}
          <div className="member-legend">
            <span className="member-legend-left">
              <span className="member-legend-item"><PastorIcon size={20} /> = Pastore</span>
              <span className="member-legend-item"><ShieldCheck size={20} aria-hidden /> = collaboratore</span>
            </span>
            <span className="member-count">
              {membriVisibili.length === 1 ? '1 membro' : `${membriVisibili.length} membri`}
            </span>
          </div>
          {membriVisibili.length === 0 && <p className="admin-desc">Nessun membro autorizzato.</p>}
          <div className="member-list">
            {membriVisibili.map((membro) => (
              <button key={membro.email} type="button" className="member-row"
                aria-label={membro.role === 'pastor'
                  ? `${memberDisplayName(membro)}, Pastore`
                  : membro.role === 'collaborator'
                    ? `${memberDisplayName(membro)}, collaboratore`
                    : memberDisplayName(membro)}
                onClick={() => { setLettoriMsg(''); setLettoriError(''); setRimozioneDaConfermare(null); setMembroAperto(membro.email); }}>
                <span className="member-avatar" aria-hidden>{memberInitials(membro)}</span>
                <span className="member-row-name">{memberDisplayName(membro)}</span>
                {membro.role === 'pastor' && (
                  <span className="member-shield pastor" aria-hidden><PastorIcon size={19} /></span>
                )}
                {membro.role === 'collaborator' && (
                  <span className="member-shield" aria-hidden><ShieldCheck size={19} /></span>
                )}
                <ChevronRight className="member-chevron" size={20} aria-hidden />
              </button>
            ))}
          </div>
          <p className="member-note">
            <strong>Nella lista si vedono solo i nomi.</strong><br />
            Email e pulsanti sono nella scheda.
          </p>
          <div className="form">
            <label>Autorizza a mano (facoltativo)
              <input type="email" value={nuovaEmailLettore} onChange={(e) => setNuovaEmailLettore(e.target.value)}
                placeholder="nome@esempio.it" /></label>
            <button className="primary" disabled={lettoriBusy} onClick={async () => {
              const em = nuovaEmailLettore.trim().toLowerCase();
              setLettoriMsg(''); setLettoriError(''); setLettoriBusy(true);
              try {
                await readerAccessAction('add', em);
                setNuovaEmailLettore('');
                setLettoriMsg(`${em} è ora autorizzato come membro.`);
              } catch (e) {
                setLettoriError(e instanceof Error ? e.message : 'Autorizzazione non riuscita: riprova.');
              } finally { setLettoriBusy(false); }
            }}>{lettoriBusy ? 'Attendi…' : 'Autorizza membro'}</button>
          </div>
        </section>
      )}
      {view === 'collaboratori' && isOwner && (
        <section className="admin-card">
          <h3>Collaboratori autorizzati</h3>
          <p className="admin-desc">Sezione solo per te, Ezio: qui autorizzi o revochi i collaboratori. Il Pastore si assegna dalla scheda in Membri autorizzati, e anche il Pastore può assegnare o togliere il ruolo Collaboratore dalle schede. Dopo l’autorizzazione, il collaboratore fa il primo accesso con la sua email e sceglie la sua password.</p>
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
              if (membriVisibili.some((m) => m.email.toLowerCase() === em
                && (m.role === 'collaborator' || m.role === 'pastor'))) {
                setCollabError('Questa email è già autorizzata.'); return;
              }
              try {
                await readerAccessAction('set-role', em, { role: 'collaborator', enabled: true });
              } catch (e) {
                setCollabError(e instanceof Error ? e.message : 'Autorizzazione non riuscita: riprova.');
                return;
              }
              await supabase!.from('admin_users').insert({ email: em });
              setNuovaEmail(''); setCollabMsg(`${em} è ora autorizzato come collaboratore.`);
              void loadCollaboratori(); void loadLettori();
            }}>Autorizza collaboratore</button>
          </div>
          {membriVisibili.filter((m) => m.role === 'pastor' || m.role === 'collaborator').map((m) => (
            <div key={m.email} className="card">
              <strong className="person-name">
                {m.role === 'pastor' && <><PastorIcon size={20} />{' '}</>}{memberDisplayName(m)}
              </strong>
              <p className="person-email">{m.email}{m.role === 'pastor' ? ' — Pastore' : ''}</p>
              {m.role === 'pastor'
                ? <p className="admin-desc">Il ruolo Pastore si toglie dalla sua scheda in Membri autorizzati.</p>
                : (
                  <div className="contact-actions">
                    <button onClick={async () => {
                      setCollabMsg(''); setCollabError('');
                      const esito = await revocaCollaboratore(m.email);
                      if (esito === 'ok') setCollabMsg(`Autorizzazione revocata a ${m.email}: resta membro.`);
                      else if (esito === 'error') setCollabError('Revoca non riuscita: riprova.');
                    }}>Revoca</button>
                  </div>
                )}
            </div>
          ))}
        </section>
      )}
      {view === 'iscritti' && <section className="iscritti-page">
      {(() => {
        const oggi = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
        type Gruppo={titolo:string;data:string;ora?:string;voci:Iscrizione[];motivo?:string};
        const gruppi = new Map<string, Gruppo>();
        for (const pr of contents.programmi) if (pr.iscrizione && pr.data>=oggi)
          gruppi.set(pr.codice,{titolo:pr.attivita,data:pr.data,ora:pr.ora,voci:[]});
        for (const i of iscrizioni) {
          const k=i.programma_codice||`${i.programma_titolo}|${i.programma_data}`;
          if(!gruppi.has(k)) gruppi.set(k,{titolo:i.programma_titolo,data:i.programma_data,voci:[]});
          gruppi.get(k)!.voci.push(i);
        }
        for (const c of cancellazioni) {
          const g=gruppi.get(c.programma_codice)??{titolo:c.programma_titolo,data:c.programma_data,voci:[]};
          g.motivo=c.motivo; gruppi.set(c.programma_codice,g);
        }
        const tutti=[...gruppi.entries()].sort((a,b)=>a[1].data.localeCompare(b[1].data));
        // Solo iscrizioni in arrivo: programmi passati o annullati non
        // compaiono nell'app (l'archivio resta nel foglio Google/backend).
        const inArrivo=tutti.filter(([,g])=>!g.motivo&&g.data>=oggi);
        return(<>
          {inArrivo.length===0&&<p className="admin-desc">Nessuna iscrizione in arrivo.</p>}
          {inArrivo.map(([k,g])=>(
            <ElencoIscritti key={k} codice={k} titolo={g.titolo} data={g.data} ora={g.ora}
              voci={g.voci} onReload={loadIscrizioni} />))}
        </>);
      })()}
      </section>}
      {view === 'social' && isOwner && <section className="admin-card"><h3>Immagine Social da scaricare</h3>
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
          setMsg('Immagine rimossa.'); onSaved();
        }}>Rimuovi immagine</button>
       )}</section>}
      {view === 'fogli' && isOwner && <section className="admin-card"><h3>Google Fogli</h3>
      <p className="admin-desc">Qui sposti nel foglio Google condiviso le modifiche rimaste su Supabase. Dopo il collegamento, ogni inserimento dall’app esterna va direttamente nel foglio, come nell’app Muse.</p>
      <button className="primary" onClick={async () => {
        setMsg('Sincronizzazione in corso…');
        try {
          const r = await syncSheet();
          setMsg(r.ok ? `Sincronizzato: ${r.synced ?? 0} modifiche spostate nel foglio Google.` : (r.error || 'Sincronizzazione non riuscita.'));
          if (r.ok) onSaved();
        } catch (e) { setMsg(e instanceof Error ? e.message : 'Sincronizzazione non riuscita.'); }
      }}>Sincronizza ora</button>
      </section>}
      {view === 'contenuti' && isOwner && <section className="admin-card"><h3>Contenuti</h3>
      <div className="admin-sections">
        {SECTIONS.map((s) => (
          <button key={s.id} className={section.id === s.id ? 'active' : ''}
            onClick={() => { setSection(s); setEditing(null); }}>{s.label}</button>
        ))}
      </div>
      <button className="primary admin-add" onClick={() => setEditing({})}>Aggiungi</button>
      {editing && (
        <ContentEditor key={String(editing.codice ?? 'nuovo')} sectionId={section.id} initial={editing}
          onDone={() => { setEditing(null); setMsg('Salvato.'); onSaved(); }}
          onCancel={() => setEditing(null)} />
      )}
      {!editing && <>
      <div className="cards">
        {items.slice(0, section.id === 'cantici' ? 30 : 200).map((item, index) => (
          <div key={String(item.codice)} className="card">
            <div className="card-row"><strong>{section.title(item)}</strong></div>
            <AdminActions sectionId={section.id} item={item}
              onEdit={() => setEditing({ ...item })} onSaved={onSaved}
              onMoveUp={section.id === 'contatti' || section.id === 'social'
                ? () => void spostaVoce(section.id, items, index, -1, onSaved) : undefined}
              onMoveDown={section.id === 'contatti' || section.id === 'social'
                ? () => void spostaVoce(section.id, items, index, 1, onSaved) : undefined}
              moveUpDisabled={index === 0} moveDownDisabled={index === items.length - 1} />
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
  // Programmi: il titolo di un predefinito (es. «Studio Biblico» del
  // venerdì, icona «Classe Biblica») segue le icone finché non viene
  // scritto a mano; vedi lib/programmeEditor.
  const titoloIniziale = section.id === 'programmi'
    ? initialProgrammeTitle(initial, ICON_NAMES) : null;
  const [attivitaAutomatica, setAttivitaAutomatica] = useState(
    titoloIniziale?.automatica ?? false);
  const [editing, setEditing] = useState<Record<string, unknown>>(() => (
    section.id === 'ebook'
      ? { ...initial, pagine: parsePagine(initial.pagine) }
      : titoloIniziale
        ? { ...initial, attivita: titoloIniziale.attivita }
        : { ...initial }
  ));
  const [msg, setMsg] = useState('');
  const [saving, setSaving] = useState(false);
  // Ebook PDF: caricamento pagine (solo responsabili, l'editor si
  // vede solo da responsabili e il server ricontrolla il ruolo).
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfMsg, setPdfMsg] = useState('');
  const pdfMode = useRef<'carica' | 'aggiungi' | 'sostituisci'>('carica');
  const pdfInput = useRef<HTMLInputElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, []);
  const ebookPagine = section.id === 'ebook' ? parsePagine(editing.pagine) : [];
  // Per Etica Biblica senza pagine salvate, quelle presenti sono le
  // 30 incluse nell'app: «Aggiungi» le conserva davanti alle nuove.
  const ebookPaginePresenti = section.id === 'ebook'
    ? ebookExistingPagesForAppend({
      codice: initial.codice, titolo: initial.titolo, pagine: ebookPagine,
    })
    : [];
  const scegliPdf = (mode: 'carica' | 'aggiungi' | 'sostituisci') => {
    if (mode === 'sostituisci'
      && !confirm('Sostituire tutte le pagine attuali con quelle del nuovo PDF?')) return;
    pdfMode.current = mode;
    pdfInput.current?.click();
  };
  const caricaPdf = async (file: File) => {
    const mode = pdfMode.current;
    setMsg('');
    setPdfBusy(true);
    setPdfMsg('Apertura del PDF…');
    try {
      const codice = String(editing.codice || `ebook-${Date.now().toString(36)}`);
      const maxPages = mode === 'aggiungi'
        ? EBOOK_MAX_TOTAL_PAGES - ebookPaginePresenti.length
        : undefined;
      const urls = await uploadEbookPdf(file, codice, setPdfMsg, maxPages);
      const pagine = mode === 'aggiungi' ? [...ebookPaginePresenti, ...urls] : urls;
      setEditing((prev) => ({ ...prev, pagine }));
      setPdfMsg(mode === 'aggiungi'
        ? `Aggiunte ${urls.length} pagine (totale ${pagine.length}). Premi «Salva ebook» per pubblicarle.`
        : `Caricate ${urls.length} pagine. Premi «Salva ebook» per pubblicarle.`);
    } catch (e) {
      setPdfMsg('');
      setMsg(e instanceof Error ? e.message : 'Caricamento del PDF non riuscito: riprova.');
    } finally {
      setPdfBusy(false);
      if (pdfInput.current) pdfInput.current.value = '';
    }
  };
  const save = async () => {
    if (pdfBusy || saving) return;
    try {
      if (section.id === 'ebook' && !String(editing.titolo ?? '').trim()) {
        setMsg('Scrivi il titolo dell’ebook, poi salva.');
        return;
      }
      // Programma risalvato identico (in particolare un predefinito
      // settimanale aperto e salvato senza toccare niente): chiudi
      // senza scrivere, così non parte badge Novità né notifica.
      if (section.id === 'programmi' && editing.codice
          && programmeUnchanged(initial, editing)) {
        onDone();
        return;
      }
      setSaving(true);
      const codice = String(editing.codice || `${section.id}-${Date.now().toString(36)}`);
      const { codice: _c, aggiornato: _a, predefinito: _p, ...dati } = editing;
      if (section.id === 'ebook') {
        dati.titolo = String(dati.titolo ?? '').trim();
        dati.link = String(dati.link ?? '').trim();
        dati.pagine = ebookPagine;
      }
      if (section.id === 'cantici') dati.numero = Number(dati.numero) || 0;
      if (section.id === 'social' && !dati.nome && dati.tipo) {
        dati.nome = String(dati.tipo).charAt(0).toUpperCase() + String(dati.tipo).slice(1);
      }
      await saveOverride(section.id, codice, dati);
      onDone();
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Salvataggio non riuscito.'); }
    finally { setSaving(false); }
  };
  const toggleIcon = (key: string) => {
    const cur = Array.isArray(editing.icone) ? [...(editing.icone as string[])] : [];
    const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
    setEditing({ ...editing, icone: next,
      attivita: programmeTitleAfterIcons(next, editing.attivita, attivitaAutomatica,
        ICON_NAMES, titoloIniziale?.aliasStudioBiblico ?? false) });
  };
  const renderField = (f: Field) => {
    if (f.type === 'icone') {
      const chosen = Array.isArray(editing.icone) ? (editing.icone as string[]) : [];
      return (
        <fieldset key={f.name} className="icon-field">
          <legend>{f.label} {f.optional && <span className="opt">{f.optional}</span>}</legend>
          {f.desc && <p className="field-desc">{f.desc}</p>}
          <div className="icon-grid">
            {ICONS.map((icon) => (
              <label key={icon.key} className={`icon-card${chosen.includes(icon.key) ? ' chosen' : ''}`}>
                <input type="checkbox" checked={chosen.includes(icon.key)}
                  onChange={() => toggleIcon(icon.key)} />
                <span className="icon-emoji" aria-hidden>{icon.emoji}</span>
                <span>{icon.nome}</span>
              </label>
            ))}
          </div>
          <div className="icon-foot">
            <p>{chosen.length === 0 ? 'Nessuna icona scelta' : chosen.length === 1 ? '1 icona scelta' : `${chosen.length} icone scelte`}</p>
            <button type="button" className="small-btn" onClick={() => {
              const all = chosen.length === ICONS.length ? [] : ICONS.map((i) => i.key);
              setEditing({ ...editing, icone: all,
                attivita: programmeTitleAfterIcons(all, editing.attivita, attivitaAutomatica,
                  ICON_NAMES, titoloIniziale?.aliasStudioBiblico ?? false) });
            }}>{chosen.length === ICONS.length ? 'Togli tutte' : 'Seleziona tutte'}</button>
          </div>
        </fieldset>
      );
    }
    if (f.type === 'checkbox') {
      const on = Boolean(editing[f.name]);
      return (
        <label key={f.name} className={`option-card${on ? ' chosen' : ''}${f.name === 'straordinario' ? ' straordinario' : ''}`}>
          <input type="checkbox" checked={on}
            onChange={(e) => setEditing({ ...editing, [f.name]: e.target.checked })} />
          <span><strong>{f.label}</strong>{f.desc && <small>{f.desc}</small>}</span>
        </label>
      );
    }
    return (
      <label key={f.name}>{f.label} {f.optional && <span className="opt">{f.optional}</span>}
        {f.type === 'textarea' ? (
          <textarea rows={3} placeholder={f.placeholder} value={String(editing[f.name] ?? '')}
            onChange={(e) => setEditing({ ...editing, [f.name]: e.target.value })} />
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
        ) : (
          <input type={f.type ?? 'text'} placeholder={f.placeholder} value={String(editing[f.name] ?? '')}
            onChange={(e) => {
              // Titolo programma scritto a mano: le icone non lo
              // sovrascrivono più (svuotandolo torna automatico).
              if (section.id === 'programmi' && f.name === 'attivita') {
                setAttivitaAutomatica(e.target.value.trim() === '');
              }
              setEditing({ ...editing, [f.name]: e.target.value });
            }} />
        )}
        {section.id === 'programmi' && f.name === 'luogo' && Boolean(editing.luogo) && (<>
          <a className="small-btn maps-btn" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(String(editing.luogo))}`}
            target="_blank" rel="noreferrer">📍 Anteprima su Google Maps</a>
          <span className="field-desc">Controlla che il punto sia preciso: se non lo è, correggi il luogo qui sopra prima di salvare.</span>
        </>)}
      </label>
    );
  };
  const titles: Record<string, [string, string, string]> = {
    programmi: ['Nuovo programma', 'Modifica programma', 'Salva programma'],
    comunicazioni: ['Nuova comunicazione', 'Modifica comunicazione', 'Salva comunicazione'],
    ebook: ['Nuovo ebook', 'Modifica ebook', 'Salva ebook'],
    cantici: ['Nuovo cantico', 'Modifica cantico', 'Salva cantico'],
    dirette: ['Nuova diretta', 'Modifica diretta', 'Salva diretta'],
    contatti: ['Nuovo contatto', 'Modifica contatto', 'Salva contatto'],
    social: ['Nuovo social', 'Modifica social', 'Salva social'],
  };
  const [newTitle, editTitle, saveLabel] = titles[section.id] ?? ['Aggiungi', 'Modifica', 'Salva'];
  const fields = section.fields;
  const dateTime = section.id === 'programmi' ? fields.slice(0, 2) : [];
  const rest = section.id === 'programmi' ? fields.slice(2) : fields;
  return (
    <div className="form editor muse-form" ref={ref}>
      <h3>{editing.codice ? editTitle : newTitle}</h3>
      {section.id === 'programmi' && isDefaultProgrammeCode(editing.codice) && (
        <p className="field-desc">Stai modificando solo il programma di questa data: i prossimi programmi settimanali restano come sono.</p>
      )}
      {dateTime.length > 0 && <div className="datetime-grid">{dateTime.map(renderField)}</div>}
      {rest.map(renderField)}
      {section.id === 'ebook' && (
        <div className="ebook-pdf-editor">
          <p className="field-desc">
            {ebookPaginePresenti.length
              ? `${ebookPaginePresenti.length} ${ebookPaginePresenti.length === 1 ? 'pagina presente' : 'pagine presenti'}.`
              : 'Nessuna pagina caricata.'}
            {' '}PDF massimo 50 MB e 200 pagine per caricamento: le pagine
            vengono ottimizzate automaticamente. Con le pagine caricate si
            leggono quelle; il Link Canva resta facoltativo.
          </p>
          <input ref={pdfInput} type="file" accept="application/pdf,.pdf" hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void caricaPdf(file);
            }} />
          <div className="ebook-pdf-actions">
            {ebookPaginePresenti.length === 0 ? (
              <button type="button" className="small-btn" disabled={pdfBusy || saving}
                onClick={() => scegliPdf('carica')}>Carica PDF</button>
            ) : (
              <>
                <button type="button" className="small-btn" disabled={pdfBusy || saving}
                  onClick={() => scegliPdf('aggiungi')}>Aggiungi pagine PDF</button>
                <button type="button" className="small-btn" disabled={pdfBusy || saving}
                  onClick={() => scegliPdf('sostituisci')}>Sostituisci PDF</button>
              </>
            )}
          </div>
          {pdfMsg && <p className="ebook-pdf-progress" aria-live="polite">{pdfMsg}</p>}
        </div>
      )}
      {msg && <p className="error">{msg}</p>}
      <button className="primary save-btn" disabled={pdfBusy || saving}
        onClick={() => void save()}>{saving ? 'Salvataggio…' : saveLabel}</button>
      <button className="ghost-btn" disabled={pdfBusy} onClick={onCancel}>Annulla</button>
    </div>
  );
}

export function AdminActions({ sectionId, item, onEdit, onSaved,
  onMoveUp, onMoveDown, moveUpDisabled, moveDownDisabled }: {
  sectionId: string; item: Record<string, unknown>;
  onEdit: () => void; onSaved: () => void;
  onMoveUp?: () => void; onMoveDown?: () => void;
  moveUpDisabled?: boolean; moveDownDisabled?: boolean;
}) {
  return (
    <div className={`contact-actions admin-actions${onMoveUp || onMoveDown ? ' with-move' : ''}`}
      onClick={(e) => e.stopPropagation()}>
      {onMoveUp && (
        <button className="move-btn" aria-label="Sposta su" title="Sposta su"
          disabled={moveUpDisabled} onClick={onMoveUp}><ChevronUp size={20} /></button>
      )}
      {onMoveDown && (
        <button className="move-btn" aria-label="Sposta giù" title="Sposta giù"
          disabled={moveDownDisabled} onClick={onMoveDown}><ChevronDown size={20} /></button>
      )}
      <button onClick={onEdit}><Pencil size={16} /> Modifica</button>
      <button onClick={async () => {
        if (await eliminaVoce(sectionId, item)) onSaved();
      }}><Trash2 size={16} /> Elimina</button>
    </div>
  );
}
