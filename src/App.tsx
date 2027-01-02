import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  siFacebook, siInstagram, siYoutube, siWhatsapp, siTelegram, siTiktok,
  siX, siThreads, siMessenger, siSpotify,
} from 'simple-icons';
import { Contents, Programme, Notice, Ebook, Hymn, Diretta, Contact, Social, emptyContents, iconEmoji, iconName } from './lib/types';
import { loadContents } from './lib/sheets';
import { ebookPages, ebookPreview } from './lib/ebook';
import { verseOfDay } from './lib/verses';
import { currentParams, updateNav } from './lib/nav';
import { registerParticipation, requestMusicistiProof, saveOverride, saveTrasposizione, supabase, uploadDiretteCover } from './lib/supabase';
import Admin, { AdminActions, ContentEditor, spostaVoce } from './Admin';
import { storedPasskey, verifyPasskey } from './lib/passkey';
import { getDeviceId, getDeviceLabel } from './lib/device';
import { applyPuntoZero, isNewItem, markSeen, migratedSeenState, newSeenState, snapshotSeen, type SeenState } from './lib/seen';
import ElencoIscritti from './Iscritti';
import { currentPushState, enableNotifications, ensureSubscribed, removePushRegistration, isIOS, isStandalone, pushSupported, registerServiceWorker, type PushState } from './lib/push';
import { hasInstallPrompt, isAndroidDevice, isIOSDevice, promptInstall, subscribeInstallPrompt, wasInstalled } from './lib/install';
import { CalendarDays, Megaphone, BookOpen, Music, MonitorPlay, ContactRound, AtSign, MapPin, Pin, ArrowLeft, Eye, EyeOff, Minus, Plus, BookUser, Briefcase, ChevronLeft, ChevronRight, Fingerprint, LockKeyhole, X } from 'lucide-react';

type View = 'home' | 'programmi' | 'comunicazioni' | 'ebook' | 'cantici' | 'dirette' | 'contatti' | 'social' | 'admin';

const todayRome = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(new Date());
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const fmtDateShort = (iso: string) => iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
const fmtDate = (iso: string) => iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';

// Punto zero dichiarato da Ezio il 2027-01-01 alle 19:18.
// Badge per utente su questo dispositivo (vedi lib/seen.ts):
// nuovo membro vede Novità solo per contenuti inseriti dopo il suo
// primo accesso autorizzato; contenuti già presenti niente badge.
// Punto zero preservato anche se un dispositivo riapre dopo.
const BASELINE_VERSION = '2027-01-01-2128-punto-zero';

function useSeen(contents: Contents, loadedOk: boolean, email: string, allowed: boolean) {
  const [state, setState] = useState<SeenState | null>(null);
  const stateEmail = useRef('');
  useEffect(() => {
    const key = email.trim().toLowerCase();
    if (!allowed || !key || stateEmail.current === key) return;
    stateEmail.current = key;
    let next: SeenState | null = null;
    try {
      const raw = localStorage.getItem(`adi-seen-v2:${key}`);
      if (raw) next = applyPuntoZero(JSON.parse(raw) as SeenState, BASELINE_VERSION);
    } catch { next = null; }
    if (!next) {
      // Migrazione una tantum dal vecchio stato globale del
      // dispositivo: lo eredita solo il primo utente dopo
      // l'aggiornamento; gli altri partono dal loro primo accesso.
      const legacyBaseline = localStorage.getItem('adi-baseline');
      const legacySeenRaw = localStorage.getItem('adi-seen');
      if ((legacyBaseline || legacySeenRaw) && !localStorage.getItem('adi-seen-v2-claimed')) {
        let legacySeen: Record<string, string> = {};
        try { legacySeen = JSON.parse(legacySeenRaw || '{}'); } catch { legacySeen = {}; }
        next = migratedSeenState(BASELINE_VERSION, legacySeen);
        localStorage.setItem('adi-seen-v2-claimed', '1');
      } else {
        next = newSeenState(BASELINE_VERSION, new Date().toISOString());
      }
    }
    setState(next);
  }, [allowed, email]);
  useEffect(() => {
    if (!state || !stateEmail.current) return;
    try { localStorage.setItem(`adi-seen-v2:${stateEmail.current}`, JSON.stringify(state)); } catch { /* ignore */ }
  }, [state]);
  useEffect(() => {
    if (!state || state.snapshotReady || !loadedOk) return;
    const all = [...contents.programmi, ...contents.comunicazioni, ...contents.ebook, ...contents.cantici, ...contents.dirette, ...contents.contatti, ...contents.social];
    const items = contents.immagineSocialAggiornato
      ? [...all, { codice: 'immagine-social', aggiornato: contents.immagineSocialAggiornato }]
      : all;
    setState((s) => (s ? snapshotSeen(s, items) : s));
  }, [contents, loadedOk, state]);
  const isNew = useCallback((codice: string, aggiornato: string) =>
    isNewItem(state, codice, aggiornato), [state]);
  const mark = useCallback((codice: string, aggiornato: string) =>
    setState((s) => (s ? markSeen(s, codice, aggiornato) : s)), []);
  return { isNew, mark };
}

const Badge = ({ n }: { n: number }) => n > 0 ? <span className="badge">Novità - {n}</span> : null;
const Pill = () => <span className="pill">Novità</span>;
const PinnedIcon = () => <span className="pin" aria-hidden="true"><Pin size={19} strokeWidth={2.2} /></span>;

export default function App() {
  const [view, setView] = useState<View>(() => {
    const sezione = currentParams().get('sezione');
    const valid: View[] = ['programmi', 'comunicazioni', 'ebook', 'cantici', 'dirette', 'contatti', 'social', 'admin'];
    return sezione && valid.includes(sezione as View) ? (sezione as View) : 'home';
  });
  const [contents, setContents] = useState<Contents>(emptyContents);
  const [loaded, setLoaded] = useState(false);
  const [loadedOk, setLoadedOk] = useState(false);
  const [error, setError] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  // Solo il proprietario (non i collaboratori) salva la tonalità
  // dei cantici per tutti: serve distinguere i due ruoli.
  const [isOwner, setIsOwner] = useState(false);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  // Accesso lettori: senza email autorizzata e dispositivo collegato
  // non si caricano e non si mostrano i contenuti. Proprietario e
  // collaboratori usano lo stesso account, anche su più dispositivi.
  const [accessState, setAccessState] = useState<'checking'|'login'|'blocked'|'allowed'|'error'|'recovery'|'profile'>(
    () => window.location.hash.includes('type=recovery') ? 'recovery' : 'checking');
  const [accessEmail, setAccessEmail] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const accessCheckSeq = useRef(0);
  // Blocco collaboratori: a ogni apertura dell'app la modalità
  // collaboratore è chiusa. Si apre con impronta/volto/PIN/segno del
  // dispositivo (o password) toccando «Accesso responsabili» in home
  // o uscendo dall'anteprima lettori, restando sulla vista corrente;
  // chi non sblocca resta lettore. Solo dopo lo sblocco il piccolo
  // link in home diventa «Impostazioni» e apre le impostazioni.
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [lockOpen, setLockOpen] = useState(false);
  const pendingUnlock = useRef<(() => void) | null>(null);
  const unlockScroll = useRef(0);
  const [preview, setPreview] = useState(() => currentParams().get('anteprima') === '1');
  const { isNew, mark } = useSeen(contents, loadedOk, accessEmail, accessState === 'allowed');
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    try {
      setContents(await loadContents());
      setLoadedOk(true);
      setError('');
    } catch {
      setLoadedOk(false);
      setError('Contenuti non aggiornati: controlla la connessione e ricarica la pagina trascinando giù.');
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { void registerServiceWorker(); }, []);
  const contentsRequested = useRef(false);
  useEffect(() => {
    // Senza accesso autorizzato nessuna notifica su questo telefono,
    // anche con l'app installata: l'iscrizione push viene cancellata.
    if (accessState === 'login' || accessState === 'blocked') {
      void removePushRegistration();
      return;
    }
    if (accessState !== 'allowed') return;
    void ensureSubscribed();
    if (!contentsRequested.current) {
      contentsRequested.current = true;
      void load();
    }
  }, [accessState, load]);
  // Posizione di scorrimento: salvata per pagina e ripristinata una
  // sola volta dopo il ricaricamento, quando i contenuti sono arrivati.
  const scrollRestored = useRef(false);
  useEffect(() => {
    const onScroll = () => {
      try { sessionStorage.setItem(`adi-scroll:${window.location.search}`, String(window.scrollY)); } catch { /* ignore */ }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => {
    if (!loaded || scrollRestored.current) return;
    scrollRestored.current = true;
    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const y = Number(sessionStorage.getItem(`adi-scroll:${window.location.search}`) || 0);
      if (nav?.type === 'reload' && y > 0) window.scrollTo(0, y);
    } catch { /* ignore */ }
  }, [loaded]);
  // Verse/expiry rollover while the app stays open.
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 60000);
    return () => clearInterval(t);
  }, []);
  const verifyAccess = useCallback(async (quiet = false) => {
    const sb = supabase;
    if (!sb) { setAccessState('error'); return; }
    const seq = ++accessCheckSeq.current;
    const { data: { session } } = await sb.auth.getSession();
    if (seq !== accessCheckSeq.current) return;
    if (!session) {
      setIsAdmin(false); setIsOwner(false); setAdminEmail(null); setAdminUnlocked(false);
      if (window.location.hash.includes('type=recovery')) setAccessState('recovery');
      else setAccessState('login');
      return;
    }
    try {
      const res = await fetch('/api/reader-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: 'check', deviceId: getDeviceId(), deviceLabel: getDeviceLabel(), claimDevice: !quiet }),
      });
      const body = await res.json().catch(() => ({})) as {
        ok?: boolean; email?: string; role?: string; code?: string;
      };
      if (seq !== accessCheckSeq.current) return;
      if (res.ok && body.ok) {
        setAccessEmail(body.email || session.user.email || '');
        setAdminEmail(body.email || session.user.email || null);
        setIsAdmin(body.role === 'owner' || body.role === 'pastor' || body.role === 'collaborator');
        setIsOwner(body.role === 'owner');
        setAccessCode('');
        setAccessState(window.location.hash.includes('type=recovery') ? 'recovery' : 'allowed');
        return;
      }
      if (res.status === 401) {
        setIsAdmin(false); setIsOwner(false); setAdminEmail(null); setAdminUnlocked(false);
        setAccessState('login');
        return;
      }
      if (res.status === 403) {
        setContents(emptyContents); contentsRequested.current = false;
        setLoaded(false); setLoadedOk(false);
        setIsAdmin(false); setIsOwner(false); setAdminUnlocked(false);
        setAccessEmail(body.email || session.user.email || '');
        setAdminEmail(null);
        setAccessCode(body.code || 'unauthorized');
        // Account già esistente senza nome/cognome: li scrive una
        // sola volta, poi entra normalmente.
        setAccessState(body.code === 'profile' ? 'profile' : 'blocked');
        return;
      }
      if (!quiet) setAccessState('error');
    } catch {
      if (!quiet) setAccessState('error');
    }
  }, []);

  useEffect(() => {
    const sb = supabase;
    if (!sb) { setAccessState('error'); return; }
    void verifyAccess();
    const { data: sub } = sb.auth.onAuthStateChange((event) => {
      // Accesso appena fatto con email e password: già verificato.
      if (event === 'SIGNED_IN') setAdminUnlocked(true);
      if (event === 'SIGNED_OUT') {
        setAdminUnlocked(false); setIsAdmin(false); setIsOwner(false); setAdminEmail(null);
        setContents(emptyContents); contentsRequested.current = false;
        setAccessState('login');
        return;
      }
      if (event === 'PASSWORD_RECOVERY') { setAccessState('recovery'); return; }
      if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') return;
      void verifyAccess();
    });
    return () => sub.subscription.unsubscribe();
  }, [verifyAccess]);

  // Se il proprietario rimuove un lettore o resetta il dispositivo,
  // l'app aperta se ne accorge al ritorno in primo piano e comunque
  // entro un minuto. Un errore di rete momentaneo non chiude l'app.
  useEffect(() => {
    if (accessState !== 'allowed') return;
    const check = () => { if (document.visibilityState === 'visible') void verifyAccess(true); };
    const t = setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, [accessState, verifyAccess]);

  useEffect(() => {
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 2 * 60 * 1000) setAdminUnlocked(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const today = todayRome();
  const programmiVisibili = contents.programmi.filter((p) => p.data >= today);
  // Programmi di oggi (Europe/Rome, fissi mer/ven/dom inclusi: sono già
  // in contents.programmi), in ordine cronologico, visibili tutto il
  // giorno fino alle 23:59 come nell'elenco Programmi. Servono alla
  // barra «Oggi» in home, mostrata solo se ce n'è almeno uno.
  const programmiOggi = programmiVisibili
    .filter((p) => p.data === today)
    .sort((a, b) => `${a.ora}T${a.attivita}`.localeCompare(`${b.ora}T${b.attivita}`));
  const comunicazioniVisibili = contents.comunicazioni.filter((n) => {
    if (!n.dataFine) return true;
    if (n.dataFine > today) return true;
    if (n.dataFine < today) return false;
    if (!n.oraFine) return true;
    const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
    return now <= n.oraFine;
  });
  const counts = {
    programmi: programmiVisibili.filter((p) => isNew(p.codice, p.aggiornato)).length,
    comunicazioni: comunicazioniVisibili.filter((n) => isNew(n.codice, n.aggiornato)).length,
    ebook: contents.ebook.filter((e) => isNew(e.codice, e.aggiornato)).length,
    cantici: contents.cantici.filter((h) => isNew(h.codice, h.aggiornato)).length,
    dirette: contents.dirette.filter((d) => d.link && isNew(d.codice, d.aggiornato)).length,
    contatti: 0, // Contatti: mai badge Novità (decisione Ezio 2026-12-28)
    social: contents.social.filter((s) => isNew(s.codice, s.aggiornato)).length
      + (contents.immagineSocial && isNew('immagine-social', contents.immagineSocialAggiornato) ? 1 : 0),
  };
  const showAdmin = isAdmin && adminUnlocked && !preview;
  const [headerBack, setHeaderBack] = useState<(() => void) | null>(null);
  // Wrap the setter: passing a callback straight to setHeaderBack would make
  // React invoke it as a state updater, closing the detail immediately.
  const setHeader = useCallback((f: (() => void) | null) => setHeaderBack(() => f), []);
  // Badge Novità Programmi: in alto a destra, in linea con Menù/Indietro.
  const [headerBadge, setHeaderBadgeState] = useState<{ n: number; onClick: () => void } | null>(null);
  const setHeaderBadge = useCallback((b: { n: number; onClick: () => void } | null) => setHeaderBadgeState(b), []);
  const sectionTitle: Record<string,string> = { programmi:'Programmi', comunicazioni:'Comunicazioni', ebook:'Ebook Classe Biblica', cantici:'Cantici', dirette:'Dirette', contatti:'Contatti', social:'Social', admin: isAdmin ? 'Impostazioni' : 'Accesso responsabili' };
  const requestUnlock = (after: () => void) => {
    // Lo sblocco è richiesto da «Accesso responsabili» in home e
    // dall'uscita dall'anteprima: finché non riesce, si resta lettori.
    setAdminUnlocked(false);
    unlockScroll.current = window.scrollY;
    pendingUnlock.current = after;
    setLockOpen(true);
  };
  const go = (v: View) => {
    goNow(v);
  };
  // Piccolo link sotto il menù in home. Da bloccato (o in anteprima)
  // chiede lo sblocco e RESTA in home: il link diventa
  // «Impostazioni». Da già sbloccato apre subito le impostazioni,
  // senza un secondo sblocco. I lettori vedono come prima la scheda
  // «Accesso riservato ai responsabili, previa autorizzazione.».
  // Annullando lo sblocco si resta in home da lettori.
  const onAdminAccess = () => {
    if (!isAdmin) { goNow('admin'); return; }
    if (adminUnlocked && !preview) { goNow('admin'); return; }
    requestUnlock(() => {
      if (preview) { updateNav({ anteprima: null }); setPreview(false); }
    });
  };
  const goNow = (v: View) => {
    setHeaderBack(null); setHeaderBadgeState(null); setView(v); window.scrollTo(0, 0);
    // L'URL segue la navigazione: al pull-to-refresh si resta qui.
    updateNav({ sezione: v === 'home' ? null : v, dettaglio: null, elenco: null,
      cartella: null, pagina: null, modo: null, giorno: null, mese: null,
      impostazioni: null, contenuti: null });
  };
  // Tocco al centro della barra «Oggi» in home: apre il dettaglio del
  // programma mostrato (come toccando la sua scheda in Programmi) e
  // gli toglie il badge Novità. Il dettaglio vive nell'URL, così al
  // pull-to-refresh si resta lì; «Indietro» torna all'elenco.
  const openTodayProgramme = (p: Programme) => {
    mark(p.codice, p.aggiornato);
    setHeaderBack(null); setHeaderBadgeState(null); setView('programmi'); window.scrollTo(0, 0);
    updateNav({ sezione: 'programmi', dettaglio: p.codice, elenco: null,
      cartella: null, pagina: null, modo: null, giorno: null, mese: null,
      impostazioni: null, contenuti: null });
  };

  if (accessState !== 'allowed') {
    return <ReaderAccessGate state={accessState} email={accessEmail} code={accessCode}
      onRetry={() => { setAccessState('checking'); void verifyAccess(); }}
      onAuthenticated={() => { setAccessState('checking'); void verifyAccess(); }} />;
  }

  return (
    <div className="app">
      {view !== 'home' && (
        <header className="topbar">
          <button className="back" onClick={() => headerBack ? headerBack() : go('home')}><ArrowLeft size={16} aria-hidden /> {headerBack ? 'Indietro' : 'Menù'}</button>
          <span className="topbar-title">{sectionTitle[view]}</span>
          {view === 'programmi' && headerBadge && (
            <button className="badge badge-btn topbar-badge" onClick={headerBadge.onClick}>Novità - {headerBadge.n}</button>
          )}
        </header>
      )}
      {error && <div className="error">{error}</div>}
      {!loaded && <p className="loading">Caricamento…</p>}

      {view === 'home' && (
        <Home counts={counts} onGo={go} adminUnlocked={showAdmin} onAdminAccess={onAdminAccess}
          todayProgrammes={programmiOggi} onOpenToday={openTodayProgramme} />
      )}
      {view === 'programmi' && (
        <Programmi items={programmiVisibili} isNew={isNew} mark={mark} today={today} onHeader={setHeader} onHeaderBadge={setHeaderBadge} isAdmin={showAdmin} onSaved={() => void load()} />
      )}
      {view === 'comunicazioni' && (
        <Comunicazioni items={comunicazioniVisibili} isNew={isNew} mark={mark} showDate={showAdmin} onHeader={setHeader} isAdmin={showAdmin} onSaved={() => void load()} />
      )}
      {view === 'ebook' && <Ebooks items={contents.ebook} isNew={isNew} mark={mark} onHeader={setHeader} isAdmin={showAdmin} onSaved={() => void load()} />}
      {view === 'cantici' && <Cantici items={contents.cantici} isNew={isNew} mark={mark} isAdmin={showAdmin}
        isOwner={isOwner && !preview} ownerUnlocked={adminUnlocked && !preview}
        onRequestUnlock={requestUnlock} onSaved={() => void load()} onHeader={setHeader} />}
      {view === 'dirette' && <Dirette items={contents.dirette} isNew={isNew} mark={mark} onHeader={setHeader} isAdmin={showAdmin} onSaved={() => void load()} />}
      {view === 'contatti' && <Contatti items={contents.contatti} isNew={isNew} mark={mark} onHeader={setHeader} isAdmin={showAdmin} onSaved={() => void load()} />}
      {view === 'social' && (
        <SocialSection items={contents.social} immagine={contents.immagineSocial}
          immagineAgg={contents.immagineSocialAggiornato} isNew={isNew} mark={mark}
          isAdmin={showAdmin} onSaved={() => void load()} />
      )}
      {view === 'admin' && isAdmin && !adminUnlocked && (
        <main className="section admin">
          <section className="admin-card lock-card">
            <span className="lock-icon"><LockKeyhole size={28} aria-hidden /></span>
            <h3>Impostazioni bloccate</h3>
            <p className="admin-desc">Sblocca con impronta, volto, PIN o segno di questo dispositivo, oppure con la tua password. Senza sblocco resti lettore.</p>
            <button className="primary" onClick={() => requestUnlock(() => {})}>Sblocca</button>
            <button className="admin-secondary" onClick={() => goNow('home')}>Resta lettore</button>
          </section>
        </main>
      )}
      {view === 'admin' && !isAdmin && (
        <main className="section admin">
          <section className="admin-card lock-card">
            <span className="lock-icon"><LockKeyhole size={28} aria-hidden /></span>
            <h3>Accesso responsabili</h3>
            <p className="admin-desc">Accesso riservato ai responsabili, previa autorizzazione.</p>
            <button className="admin-secondary" onClick={() => goNow('home')}>Torna alla home</button>
          </section>
        </main>
      )}
      {view === 'admin' && isAdmin && adminUnlocked && <Admin contents={contents} onSaved={() => void load()} />}

      {/* Scritta piccola in basso al centro, come in home, in ogni
          menù e sottomenù: sblocca sul posto restando nella stessa
          pagina; da sbloccato diventa «Impostazioni». Visibilità
          come in home (anche i lettori la vedono). */}
      {view !== 'home' && view !== 'admin' && (
        <div className="accesso-footer">
          <button className="link-btn accesso" onClick={onAdminAccess}>{showAdmin ? 'Impostazioni' : 'Accesso responsabili'}</button>
        </div>
      )}

      {view === 'home' && <InstallBanner />}

      {lockOpen && adminEmail && (
        <CollaboratorLock email={adminEmail}
          onSuccess={() => {
            setLockOpen(false); setAdminUnlocked(true);
            const after = pendingUnlock.current; pendingUnlock.current = null; after?.();
            // Sblocco sul posto: stessa pagina, stessa posizione.
            requestAnimationFrame(() => window.scrollTo(0, unlockScroll.current));
          }}
          onCancel={() => { setLockOpen(false); pendingUnlock.current = null; }} />
      )}

      {isAdmin && (adminUnlocked || preview) && (
        <button className={`preview-pill ${preview ? 'exit' : ''}`} onClick={() => {
          if (preview) {
            requestUnlock(() => { updateNav({ anteprima: null }); setPreview(false); });
          } else {
            updateNav({ anteprima: '1' }); setPreview(true); setAdminUnlocked(false);
          }
        }}>
          {preview ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
          {preview ? 'Esci dall’anteprima' : 'Anteprima lettori'}
        </button>
      )}
    </div>
  );
}



// Primo avvio lettore: schermata minimal approvata da Ezio. Nessun
// contenuto viene caricato finché email e dispositivo non sono ok.
function ReaderAccessGate({ state, email: blockedEmail, code, onRetry, onAuthenticated }: {
  state: 'checking'|'login'|'blocked'|'error'|'recovery'|'profile';
  email: string; code: string; onRetry: () => void; onAuthenticated: () => void;
}) {
  const [nome, setNome] = useState('');
  const [cognome, setCognome] = useState('');
  const [firstAccess, setFirstAccess] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const shell = (children: React.ReactNode) => (
    <main className="reader-gate">
      <img className="reader-gate-logo" src="/logo.jpg" alt="Logo Adi Massafra" />
      <h1>ADI Massafra</h1>
      <p className="reader-gate-sub">Accesso riservato ai membri comunitari</p>
      {children}
      <InstallBanner />
    </main>
  );

  if (state === 'checking') return shell(<p className="reader-gate-msg">Attendi…</p>);
  if (state === 'error') return shell(<>
    <p className="reader-gate-msg">Accesso non verificato: controlla la connessione.</p>
    <button className="reader-gate-primary" onClick={onRetry}>Riprova</button>
  </>);
  if (state === 'blocked') return shell(<>
    <p className="reader-gate-msg">
      {code === 'device'
        ? 'Questo account è già collegato a un altro dispositivo. Per cambiare dispositivo chiedi il reset al responsabile.'
        : code === 'pending'
          ? 'Attendi autorizzazione.'
          : code === 'rejected'
            ? 'La tua richiesta non è stata autorizzata. Parla con il responsabile.'
            : 'Questa email non è ancora autorizzata. Chiedi l’autorizzazione al responsabile.'}
    </p>
    {blockedEmail && <p className="reader-gate-email">{blockedEmail}</p>}
    <button className="reader-gate-link" disabled={busy} onClick={async () => {
      setBusy(true);
      await supabase?.auth.signOut();
      setBusy(false);
    }}>Usa un’altra email</button>
  </>);
  if (state === 'profile') return shell(<div className="reader-gate-form">
    <input type="text" autoComplete="given-name" placeholder="Nome"
      value={nome} onChange={(e) => setNome(e.target.value)} />
    <input type="text" autoComplete="family-name" placeholder="Cognome"
      value={cognome} onChange={(e) => setCognome(e.target.value)} />
    {msg && <p className="reader-gate-msg">{msg}</p>}
    <button className="reader-gate-primary" disabled={busy} onClick={async () => {
      if (!nome.trim()) { setMsg('Inserisci il nome.'); return; }
      if (!cognome.trim()) { setMsg('Inserisci il cognome.'); return; }
      if (!supabase) return;
      setBusy(true); setMsg('');
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) { setMsg('Accedi di nuovo, poi riprova.'); return; }
        const res = await fetch('/api/reader-access', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: JSON.stringify({ action: 'save-profile', deviceId: getDeviceId(), deviceLabel: getDeviceLabel(), nome: nome.trim(), cognome: cognome.trim() }),
        });
        const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
        if (!res.ok || !body.ok) { setMsg(body.error || 'Salvataggio non riuscito: riprova tra poco.'); return; }
        // Anche nei dati dell'account, così restano collegati all'email.
        await supabase.auth.updateUser({ data: { nome: nome.trim(), cognome: cognome.trim() } }).catch(() => null);
        onAuthenticated();
      } catch {
        setMsg('Salvataggio non riuscito: controlla la connessione e riprova.');
      } finally { setBusy(false); }
    }}>{busy ? 'Attendi…' : 'Salva e accedi'}</button>
  </div>);
  if (state === 'recovery') return shell(<div className="reader-gate-form">
    <input type="password" autoComplete="new-password" placeholder="Nuova password"
      value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
    <input type="password" autoComplete="new-password" placeholder="Ripeti la nuova password"
      value={repeatPassword} onChange={(e) => setRepeatPassword(e.target.value)} />
    {msg && <p className="reader-gate-msg">{msg}</p>}
    <button className="reader-gate-primary" disabled={busy} onClick={async () => {
      if (!supabase) return;
      if (newPassword.length < 6) { setMsg('La nuova password deve avere almeno 6 caratteri.'); return; }
      if (newPassword !== repeatPassword) { setMsg('Le due password non coincidono.'); return; }
      setBusy(true); setMsg('');
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      setBusy(false);
      if (error) { setMsg('Cambio password non riuscito: riprova dal link ricevuto via email.'); return; }
      history.replaceState(null, '', window.location.pathname + window.location.search);
      onAuthenticated();
    }}>{busy ? 'Attendi…' : 'Imposta la nuova password'}</button>
  </div>);

  const cleanEmail = email.trim().toLowerCase();
  const signIn = async () => {
    if (!supabase || !cleanEmail || !password) { setMsg('Scrivi email e password.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
    setBusy(false);
    if (error) setMsg('Accesso non riuscito: controlla email e password.');
    else onAuthenticated();
  };
  const signUp = async () => {
    if (!nome.trim()) { setMsg('Inserisci il nome.'); return; }
    if (!cognome.trim()) { setMsg('Inserisci il cognome.'); return; }
    if (!supabase || !cleanEmail || password.length < 6) {
      setMsg('Per il primo accesso scrivi la tua email e scegli una password di almeno 6 caratteri.');
      return;
    }
    setBusy(true); setMsg('');
    try {
      // Nessuna email di conferma per i lettori: il server crea
      // l'account già confermato e la richiesta arriva subito al
      // responsabile, che vede nome e cognome e autorizza.
      const res = await fetch('/api/reader-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'signup', nome: nome.trim(), cognome: cognome.trim(),
          email: cleanEmail, password,
        }),
      });
      const body = await res.json().catch(() => ({})) as {
        ok?: boolean; error?: string; needsConfirmation?: boolean;
      };
      if (!res.ok || !body.ok) {
        setMsg(body.error || 'Primo accesso non riuscito: riprova tra poco.');
        return;
      }
      if (body.needsConfirmation) {
        // Solo email già autorizzate come responsabile/collaboratore
        // o lettore manuale: per loro resta la conferma via email,
        // così nessuno può prendere l'accesso di un altro.
        const { data, error } = await supabase.auth.signUp({
          email: cleanEmail, password,
          options: { data: { nome: nome.trim(), cognome: cognome.trim() } },
        });
        if (error) setMsg('Primo accesso non riuscito: forse hai già un account, prova ad accedere.');
        else if (!data.session) setMsg('Controlla la tua email e conferma l’account, poi accedi.');
        else onAuthenticated();
        return;
      }
      const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
      if (error) setMsg('Account creato: torna ad Accedi e usa la tua password.');
      else onAuthenticated();
    } catch {
      setMsg('Primo accesso non riuscito: controlla la connessione e riprova.');
    } finally { setBusy(false); }
  };
  const forgot = async () => {
    if (!supabase || !cleanEmail) { setMsg('Scrivi prima la tua email.'); return; }
    setBusy(true); setMsg('');
    const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
      redirectTo: `${window.location.origin}/`,
    });
    setBusy(false);
    setMsg(error
      ? (error.status === 429 ? 'Troppe richieste: aspetta qualche minuto e riprova.' : 'Invio non riuscito: riprova tra poco.')
      : 'Ti abbiamo inviato un’email con il link per impostare una nuova password.');
  };

  return shell(<div className="reader-gate-form">
    {firstAccess && <>
      <input type="text" autoComplete="given-name" placeholder="Nome"
        value={nome} onChange={(e) => setNome(e.target.value)} />
      <input type="text" autoComplete="family-name" placeholder="Cognome"
        value={cognome} onChange={(e) => setCognome(e.target.value)} />
    </>}
    <input type="email" autoComplete="email" inputMode="email" placeholder="Email"
      value={email} onChange={(e) => setEmail(e.target.value)} />
    <input type="password" autoComplete={firstAccess ? 'new-password' : 'current-password'} placeholder="Password"
      value={password} onChange={(e) => setPassword(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter') void (firstAccess ? signUp() : signIn()); }} />
    {msg && <p className="reader-gate-msg">{msg}</p>}
    {firstAccess ? <>
      <button className="reader-gate-primary" disabled={busy} onClick={() => void signUp()}>
        {busy ? 'Attendi…' : 'Crea account'}
      </button>
      <button className="reader-gate-link" disabled={busy}
        onClick={() => { setFirstAccess(false); setMsg(''); }}>Torna ad Accedi</button>
    </> : <>
      <button className="reader-gate-primary" disabled={busy} onClick={() => void signIn()}>
        {busy ? 'Attendi…' : 'Accedi'}
      </button>
      <button className="reader-gate-first" disabled={busy}
        onClick={() => { setFirstAccess(true); setMsg(''); }}>Primo accesso</button>
      <button className="reader-gate-link" disabled={busy} onClick={() => void forgot()}>Password dimenticata?</button>
    </>}
  </div>);
}

// Schermata di sblocco collaboratore: impronta/volto/PIN/segno del
// dispositivo se attivati su questo dispositivo, altrimenti (o in
// alternativa) la password dell'account. Chi annulla o sbaglia resta lettore.
function CollaboratorLock({ email, onSuccess, onCancel }: {
  email: string; onSuccess: () => void; onCancel: () => void;
}) {
  const hasPasskey = Boolean(storedPasskey(email));
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(!hasPasskey);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  // Dispositivo già riconosciuto: lo sblocco parte subito, senza menu.
  const [autoTrying, setAutoTrying] = useState(hasPasskey);
  const autoTried = useRef(false);

  const unlockWithDevice = async () => {
    setBusy(true); setMsg('');
    try {
      if (await verifyPasskey(email)) { onSuccess(); return; }
      setMsg('Sblocco non riuscito: riprova, oppure usa la password.');
      setShowPassword(true);
    } catch {
      setMsg('Sblocco annullato o non riuscito: riprova, oppure usa la password. Se il dispositivo dice che non c’è nessuna passkey, entra con la password e riattiva lo sblocco in Impostazioni → Sblocco dispositivo.');
      setShowPassword(true);
    } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!hasPasskey || autoTried.current) return;
    autoTried.current = true;
    void (async () => {
      try {
        if (await verifyPasskey(email)) { onSuccess(); return; }
        setMsg('Sblocco non riuscito: riprova, oppure usa la password.');
      } catch {
        setMsg('Sblocco annullato o non riuscito: riprova, oppure usa la password. Se il dispositivo dice che non c’è nessuna passkey, entra con la password e riattiva lo sblocco in Impostazioni → Sblocco dispositivo.');
      }
      setShowPassword(true);
      setAutoTrying(false);
    })();
    // Solo al primo montaggio, subito dopo il tocco su Accesso
    // responsabili / Esci dall'anteprima, così il prompt è diretto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const unlockWithPassword = async () => {
    if (!supabase || !password) return;
    setBusy(true); setMsg('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) { setMsg('Password non corretta: resti lettore.'); return; }
    onSuccess();
  };

  if (autoTrying) return null;

  return (
    <div className="lock-overlay" role="dialog" aria-modal="true" aria-label="Sblocco collaboratore">
      <section className="admin-card lock-card">
        <span className="lock-icon"><Fingerprint size={30} aria-hidden /></span>
        <h3>Sei un responsabile?</h3>
        <p className="admin-desc">
          {hasPasskey
            ? 'Sblocca con impronta, volto, PIN o segno di questo dispositivo per entrare come collaboratore. Senza sblocco resti lettore.'
            : 'Inserisci la password del tuo account collaboratore per entrare. Senza password resti lettore. Dopo l’accesso potrai attivare lo sblocco con impronta/PIN su questo dispositivo.'}
        </p>
        {msg && <p className="error">{msg}</p>}
        {hasPasskey && (
          <button className="primary" disabled={busy} onClick={() => void unlockWithDevice()}>
            {busy ? 'Attendi…' : 'Sblocca con impronta / PIN'}
          </button>
        )}
        {showPassword ? (
          <div className="form">
            <label>Password
              <input type="password" autoComplete="current-password" value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void unlockWithPassword(); }} />
            </label>
            <button className="primary" disabled={busy || !password} onClick={() => void unlockWithPassword()}>
              {busy ? 'Attendi…' : 'Entra con la password'}
            </button>
          </div>
        ) : (
          <button className="admin-secondary" disabled={busy} onClick={() => setShowPassword(true)}>
            Usa la password
          </button>
        )}
        <button className="admin-secondary" disabled={busy} onClick={onCancel}>Resta lettore</button>
      </section>
    </div>
  );
}

// Banner «Installa l'app» (anteprima approvata da Ezio, 2026-12-30):
// compare in basso solo aprendo il link nel browser del telefono
// (schermata di accesso e home), mai nell'app già installata.
// Android/Chrome: «Installa» apre la finestra di installazione del
// telefono; se il browser non la offre (o si apre da WhatsApp),
// mostra i passaggi dal menu. iPhone/iPad: Safari non offre una
// finestra automatica, quindi «Installa» mostra Condividi →
// «Aggiungi a schermata Home». La × lo rimanda di 7 giorni.
function InstallBanner() {
  const android = isAndroidDevice();
  const ios = isIOSDevice();
  const [standalone, setStandalone] = useState(() => isStandalone());
  const [installed, setInstalled] = useState(() => wasInstalled());
  const [promptReady, setPromptReady] = useState(() => hasInstallPrompt());
  const [dismissed, setDismissed] = useState(() => {
    try { return Date.now() < Number(localStorage.getItem('adi-installa-banner-rimanda') || 0); }
    catch { return false; }
  });
  const [showHelp, setShowHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkingInstalled, setCheckingInstalled] = useState(
    () => android && 'getInstalledRelatedApps' in navigator,
  );

  useEffect(() => subscribeInstallPrompt(() => {
    setPromptReady(hasInstallPrompt());
    setInstalled(wasInstalled());
  }), []);
  useEffect(() => {
    const media = window.matchMedia('(display-mode: standalone)');
    const onChange = () => setStandalone(isStandalone());
    media.addEventListener?.('change', onChange);
    return () => media.removeEventListener?.('change', onChange);
  }, []);
  useEffect(() => {
    // Android/Chrome sa dire se questa stessa app è già installata:
    // in quel caso, anche aprendo il link nel browser, niente banner.
    const nav = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<unknown[]>;
    };
    if (!android || !nav.getInstalledRelatedApps) return;
    let cancelled = false;
    nav.getInstalledRelatedApps()
      .then((apps) => {
        if (cancelled) return;
        if (apps.length > 0) {
          setInstalled(true);
          try { localStorage.setItem('adi-app-installata', '1'); } catch { /* ignore */ }
        }
      })
      .catch(() => { /* controllo non disponibile: resta il banner */ })
      .finally(() => { if (!cancelled) setCheckingInstalled(false); });
    return () => { cancelled = true; };
  }, [android]);

  const visible = (android || ios) && !standalone && !installed && !dismissed && !checkingInstalled;
  useEffect(() => {
    document.body.classList.toggle('install-banner-open', visible);
    return () => document.body.classList.remove('install-banner-open');
  }, [visible]);
  if (!visible) return null;

  const dismiss = () => {
    try {
      localStorage.setItem('adi-installa-banner-rimanda', String(Date.now() + 7 * 24 * 3600 * 1000));
    } catch { /* ignore */ }
    setDismissed(true);
  };
  const install = async () => {
    if (ios || !promptReady) { setShowHelp((v) => !v); return; }
    setBusy(true);
    try {
      const outcome = await promptInstall();
      if (outcome === 'accepted') setInstalled(true);
      else setShowHelp(true);
    } catch {
      setShowHelp(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="install-banner" aria-label="Installa l’app">
      <button type="button" className="install-banner-close" aria-label="Chiudi" onClick={dismiss}>
        <X size={18} aria-hidden />
      </button>
      <div className="install-banner-main">
        <img className="install-banner-logo" src="/logo.jpg" alt="" aria-hidden draggable={false} />
        <div className="install-banner-text">
          <strong>Installa l’app</strong>
          <span>ADI Massafra sulla schermata Home</span>
        </div>
        <button type="button" className="install-banner-btn" disabled={busy}
          aria-expanded={showHelp} onClick={() => void install()}>
          {busy ? 'Attendi…' : 'Installa'}
        </button>
      </div>
      {showHelp && (
        <p className="install-banner-help">
          {ios
            ? 'In Safari tocca Condividi, poi «Aggiungi a schermata Home» e infine «Aggiungi». Se non vedi Condividi, apri prima questo link in Safari.'
            : 'Tocca il menu ⋮ del browser, poi «Installa app» oppure «Aggiungi a schermata Home». Se sei dentro WhatsApp, apri prima il link in Chrome.'}
        </p>
      )}
    </section>
  );
}

// Banner notifiche: all'apertura/installazione chiede di attivarle.
// Il permesso del browser parte solo al tocco sul pulsante (regola dei browser).
function NotifyBanner() {
  const [state, setState] = useState<PushState | 'loading'>('loading');
  const [dismissed, setDismissed] = useState(() => {
    const until = Number(localStorage.getItem('adi-notifiche-rimanda') || 0);
    return Date.now() < until;
  });
  const [msg, setMsg] = useState('');
  useEffect(() => { void currentPushState().then(setState); }, []);
  if (state === 'loading' || state === 'subscribed') return null;
  if (dismissed && state !== 'denied') return null;
  const iosNeedsInstall = isIOS() && !isStandalone();
  const activate = async () => {
    setMsg('');
    try {
      const next = await enableNotifications();
      setState(next);
      if (next === 'subscribed') setMsg('Notifiche attive: riceverai un suono quando ci sarà una novità.');
      else if (next === 'denied') setMsg('Notifiche bloccate: sbloccale dalle impostazioni del browser per questo sito.');
    } catch {
      setMsg('Attivazione non riuscita: riprova tra poco.');
    }
  };
  const later = () => {
    localStorage.setItem('adi-notifiche-rimanda', String(Date.now() + 7 * 24 * 3600 * 1000));
    setDismissed(true);
  };
  return (
    <section className="notify-banner" aria-label="Notifiche">
      <p className="notify-title">🔔 Attiva le notifiche</p>
      <p className="notify-text">
        {iosNeedsInstall
          ? 'Per ricevere le notifiche con suono: tocca Condividi, poi «Aggiungi a schermata Home», apri l’app installata e attiva le notifiche.'
          : state === 'denied'
            ? 'Le notifiche sono bloccate per questo sito: sbloccale dalle impostazioni del browser, poi riapri l’app.'
            : 'Ricevi un suono sul telefono quando c’è una novità: programma, comunicazione, diretta e altro.'}
      </p>
      {msg && <p className="notify-text">{msg}</p>}
      <div className="notify-actions">
        {!iosNeedsInstall && state !== 'denied' && pushSupported() && (
          <button className="notify-btn" onClick={() => void activate()}>Attiva notifiche</button>
        )}
        <button className="notify-later" onClick={later}>Più tardi</button>
      </div>
    </section>
  );
}

function Home({ counts, onGo, adminUnlocked, onAdminAccess, todayProgrammes, onOpenToday }: {
  counts: Record<string, number>; onGo: (v: View) => void;
  adminUnlocked: boolean; onAdminAccess: () => void;
  todayProgrammes: Programme[]; onOpenToday: (p: Programme) => void;
}) {
  const { verse, date } = verseOfDay();
  // Barra «Oggi» (anteprima approvata da Ezio, 2026-12-31): solo se
  // oggi c'è almeno un programma, come pulsante sottile ed elegante a
  // tutta larghezza tra il versetto e la riga Programmi/Comunicazioni,
  // sopra entrambe le colonne del menù. Programmi torna grande come
  // Comunicazioni, stessa altezza. Con più programmi le freccette
  // semplici < > ai lati scorrono in ordine cronologico, a giro; al
  // centro si apre il programma mostrato. Senza programmi oggi niente
  // barra: la home resta esattamente quella normale.
  const [todayCodice, setTodayCodice] = useState<string | null>(null);
  const todayIndex = Math.max(0, todayProgrammes.findIndex((p) => p.codice === todayCodice));
  const todayProgramme = todayProgrammes[todayIndex] ?? null;
  const stepToday = (delta: number) => {
    if (todayProgrammes.length < 2) return;
    const next = (todayIndex + delta + todayProgrammes.length) % todayProgrammes.length;
    setTodayCodice(todayProgrammes[next].codice);
  };
  const menu = [
    { view: 'comunicazioni' as View, label: 'Comunicazioni', sub: 'Avvisi della chiesa', Icon: Megaphone },
    { view: 'ebook' as View, label: 'Ebook Classe Biblica', sub: "Scegli l'ebook da leggere", Icon: BookOpen },
    { view: 'cantici' as View, label: 'Cantici', sub: 'Testi e accordi', Icon: Music },
    { view: 'dirette' as View, label: 'Dirette', sub: 'Culti in diretta su YouTube', Icon: MonitorPlay },
  ];
  const small = [
    { view: 'contatti' as View, label: 'Contatti', Icon: ContactRound },
    { view: 'social' as View, label: 'Social', Icon: AtSign },
  ];
  return (
    <main className="home">
      <div className="home-head">
        <img className="logo" src="/logo.jpg" alt="Logo Adi Massafra: fiamma dorata sopra la Sacra Bibbia aperta" />
        <h1>ADI Massafra</h1>
        <p className="home-sub">Programmi, comunicazioni, ebook, cantici, dirette, contatti e social della chiesa</p>
      </div>
      <section className="verse" aria-label="Versetto del giorno">
        <img className="verse-bg" src="/bibbia-aperta.jpg" alt="" aria-hidden draggable={false} />
        <div className="verse-veil" aria-hidden />
        <div className="verse-inner">
          <div className="verse-head">
            <span>Versetto del giorno</span><span aria-hidden>·</span>
            <span className="verse-date">{date.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
          </div>
          <p className="verse-text">«{verse.testo}»</p>
          <p className="verse-ref"><strong>{verse.riferimento}</strong> · Riveduta 2020 (R2)</p>
        </div>
      </section>
      <NotifyBanner />
      <nav className="menu" aria-label="Sezioni dell'app">
        {todayProgramme && (
          <div className={`today-card${todayProgramme.straordinario ? ' straordinario' : ''}`}>
            {todayProgrammes.length > 1 && (
              <button type="button" className="today-arrow" aria-label="Programma precedente"
                onClick={() => stepToday(-1)}><ChevronLeft size={24} aria-hidden /></button>
            )}
            <button type="button" className="today-centre"
              aria-label={`Oggi, ${todayProgramme.ora}: ${todayProgramme.attivita}`}
              onClick={() => onOpenToday(todayProgramme)}>
              <span className="today-line">
                <span className="today-when">OGGI</span>
                {todayProgramme.ora && (
                  <>
                    <span className="today-sep" aria-hidden="true">·</span>
                    <span className="today-time">{todayProgramme.ora}</span>
                    <span className="today-sep" aria-hidden="true">—</span>
                  </>
                )}
                {todayProgramme.icone.length > 0 && (
                  <span className="today-icon" aria-hidden="true">{iconEmoji(todayProgramme.icone[0])}</span>
                )}
                <span className="today-activity">{todayProgramme.attivita}</span>
              </span>
              {todayProgrammes.length > 1 && (
                <span className="today-dots" aria-hidden="true">
                  {todayProgrammes.map((p, i) => (
                    <span key={p.codice} className={`today-dot${i === todayIndex ? ' active' : ''}`} />
                  ))}
                  <span className="today-count">{todayIndex + 1} di {todayProgrammes.length}</span>
                </span>
              )}
            </button>
            {todayProgrammes.length > 1 && (
              <button type="button" className="today-arrow" aria-label="Programma successivo"
                onClick={() => stepToday(1)}><ChevronRight size={24} aria-hidden /></button>
            )}
          </div>
        )}
        <button className="menu-btn" onClick={() => onGo('programmi')}>
          <Badge n={counts.programmi} />
          <span className="menu-icon"><CalendarDays aria-hidden /></span>
          <span className="menu-label">Programmi</span>
          <span className="menu-sub">Appuntamenti e culti</span>
        </button>
        {menu.map(({ view, label, sub, Icon }) => (
          <button key={view} className={`menu-btn${view === 'dirette' ? ' wide' : ''}`} onClick={() => onGo(view)}>
            <Badge n={counts[view]} />
            <span className="menu-icon"><Icon aria-hidden /></span>
            <span className="menu-label">{label}</span>
            <span className="menu-sub">{sub}</span>
          </button>
        ))}
        {small.map(({ view, label, Icon }) => (
          <button key={view} className="menu-btn small" onClick={() => onGo(view)}>
            <Badge n={counts[view]} />
            <span className="menu-icon small"><Icon aria-hidden /></span>
            <span className="menu-label small">{label}</span>
          </button>
        ))}
      </nav>
      <button className="link-btn accesso" onClick={onAdminAccess}>{adminUnlocked ? 'Impostazioni' : 'Accesso responsabili'}</button>
      <a className="footer" href="https://www.google.com/maps/search/?api=1&query=Via+Brindisi+7+74016+Massafra+TA" target="_blank" rel="noreferrer" aria-label="Apri in Google Maps: Via Brindisi 7, 74016 Massafra (TA)">
        <span className="footer-top">
          <img src="/adi-tutto-evangelo.png" alt="ADI — Tutto l'Evangelo" />
          <span>Chiesa Cristiana Evangelica<br /><strong>ASSEMBLEE DI DIO IN ITALIA</strong></span>
        </span>
        <span className="footer-addr"><MapPin size={15} aria-hidden /><span>Massafra (TA) 74016<br />Via Brindisi n°7</span></span>
      </a>
    </main>
  );
}

type AdminProps = { isAdmin: boolean; onSaved: () => void };
function EditorView({ sectionId, initial, onDone, onCancel }: {
  sectionId: string; initial: Record<string, unknown>; onDone: () => void; onCancel: () => void;
}) {
  return <main className="section"><ContentEditor sectionId={sectionId} initial={initial} onDone={onDone} onCancel={onCancel} /></main>;
}

function Programmi({ items, isNew, mark, today, onHeader, onHeaderBadge, isAdmin, onSaved }: { onHeader:(f:(()=>void)|null)=>void;
  onHeaderBadge:(b:{ n: number; onClick: () => void } | null)=>void;
  items: Programme[]; isNew: (c: string, a: string) => boolean;
  mark: (c: string, a: string) => void; today: string;
} & AdminProps) {
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [month, setMonth] = useState(() => currentParams().get('mese') || today.slice(0, 7));
  const [mode, setMode] = useState<'settimana' | 'mese'>(() => currentParams().get('mese') ? 'mese' : 'settimana');
  const [detailCodice, setDetailCodice] = useState<string | null>(() => currentParams().get('dettaglio'));
  const [elencoCodice, setElencoCodice] = useState<string | null>(() => currentParams().get('elenco'));
  const detail = items.find((p) => p.codice === detailCodice) ?? null;
  const elenco = items.find((p) => p.codice === elencoCodice) ?? null;
  const setDetail = (p: Programme | null) => { setDetailCodice(p?.codice ?? null); updateNav({ dettaglio: p?.codice ?? null }); };
  const setElenco = (p: Programme | null) => { setElencoCodice(p?.codice ?? null); updateNav({ elenco: p?.codice ?? null }); };
  const [highlight, setHighlight] = useState('');
  const [selectedDate, setSelectedDateState] = useState<string | null>(() => currentParams().get('giorno'));
  const setSelectedDate = (d: string | null) => { setSelectedDateState(d); updateNav({ giorno: d }); };
  const [registered, setRegistered] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('adi-iscrizioni') || '[]'); } catch { return []; }
  });
  const unread = items.filter((p) => isNew(p.codice, p.aggiornato));
  useEffect(()=>{ onHeader(editing ? () => setEditing(null) : elenco ? () => setElenco(null) : detail ? () => setDetail(null) : null); },[editing,elenco,detail,onHeader]);

  const weekEnd = useMemo(() => {
    const d = new Date(`${today}T12:00:00`);
    const dow = d.getDay();
    d.setDate(d.getDate() + ((7 - dow) % 7) + (dow === 6 || dow === 0 ? 7 : 0));
    return d.toISOString().slice(0, 10);
  }, [today]);

  const inRange = mode === 'settimana'
    ? items.filter((p) => p.data >= today && p.data <= weekEnd)
    : items.filter((p) => p.data.startsWith(month) && p.data >= today);
  // Programmi straordinari sempre in vista (decisione Ezio 2026-12-29):
  // nelle viste settimana/mese si uniscono tutti gli straordinari da
  // oggi (Europe/Rome) in poi, anche fuori dal periodo mostrato, senza
  // duplicati (dedupe per codice). Quelli passati non compaiono: spariscono
  // come gli altri dopo le 23:59 del loro giorno. Se l'utente ha toccato
  // un giorno specifico del calendario, resta solo quel giorno.
  const straordinariFuoriPeriodo = selectedDate ? [] : items.filter(
    (p) => p.straordinario && p.data >= today && !inRange.some((q) => q.codice === p.codice),
  );
  const list = selectedDate
    ? items.filter((p) => p.data === selectedDate)
    : [...inRange, ...straordinariFuoriPeriodo];
  // Straordinari sempre in alto nell'elenco (decisione Ezio 2026-12-29),
  // anche nel mese corrente / periodo già mostrato: prima loro in ordine
  // cronologico, poi gli altri programmi in ordine cronologico, senza
  // duplicati. Toccando un giorno specifico restano solo i programmi di
  // quel giorno, in ordine cronologico (straordinari inclusi nella loro
  // posizione per orario), così il tocco ripetuto sul giorno li evidenzia
  // uno dopo l'altro dall'alto in basso.
  const byDateTime = (a: Programme, b: Programme) =>
    `${a.data}T${a.ora}`.localeCompare(`${b.data}T${b.ora}`);
  const sortedList = [...list].sort(byDateTime);
  const pinned = selectedDate ? [] : sortedList.filter((p) => p.straordinario);
  const rest = selectedDate ? sortedList : sortedList.filter((p) => !p.straordinario);
  const groupByDate = (arr: Programme[]) => {
    const map = new Map<string, Programme[]>();
    for (const p of arr) {
      const g = map.get(p.data) ?? []; g.push(p); map.set(p.data, g);
    }
    return map;
  };
  const groupedEntries = [
    ...[...groupByDate(pinned).entries()].map(([date, dayItems]) => ({ key: `pinned-${date}`, date, dayItems })),
    ...[...groupByDate(rest).entries()].map(([date, dayItems]) => ({ key: `rest-${date}`, date, dayItems })),
  ];
  const sunday = (() => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() + ((7 - d.getDay()) % 7)); return d.toISOString().slice(0, 10); })();
  const monthEnd = (() => { const [yy, mm] = month.split('-').map(Number); return `${month}-${String(new Date(yy, mm, 0).getDate()).padStart(2, '0')}`; })();
  const capMonth = (() => { const t = new Date(`${month}-01T12:00:00`).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' }); return t.charAt(0).toUpperCase() + t.slice(1); })();

  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7;
  const moveMonth = (delta: number) => {
    const d = new Date(y, m - 1 + delta, 1);
    const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    setMonth(next); updateNav({ mese: next });
    setSelectedDate(null);
  };
  const openProgramme = (p: Programme) => { mark(p.codice, p.aggiornato); setDetail(p); };
  // Tocco su un giorno del calendario: seleziona il giorno, mostra sotto
  // i suoi programmi in ordine cronologico ed evidenzia (contorno rosso)
  // il primo. Toccando di nuovo lo stesso giorno si passa al secondo,
  // poi al terzo e così via, ripartendo dal primo dopo l'ultimo;
  // toccando un altro giorno si riparte dal suo primo programma. Solo
  // il programma evidenziato perde il badge Novità, come toccando la
  // sua scheda; la scheda evidenziata viene portata in vista se serve.
  const tapDay = (data: string, dayItems: Programme[]) => {
    const ordered = [...dayItems].sort(byDateTime);
    if (!ordered.length) return;
    const current = selectedDate === data
      ? ordered.findIndex((p) => p.codice === highlight)
      : -1;
    const target = ordered[(current + 1) % ordered.length];
    setSelectedDate(data);
    setHighlight(target.codice);
    mark(target.codice, target.aggiornato);
    setTimeout(() => document.getElementById(`prog-${target.codice}`)
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 80);
  };
  const jumpUnread = () => {
    const p = unread[0];
    if (!p) return;
    setMonth(p.data.slice(0, 7)); updateNav({ mese: p.data.slice(0, 7) }); setMode('mese'); setSelectedDate(null); setHighlight(p.codice);
    mark(p.codice, p.aggiornato);
    setTimeout(() => document.getElementById(`prog-${p.codice}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 80);
  };

  // Badge in alto a destra nella barra Menù (non più sopra il calendario):
  // visibile solo nell'elenco, toccandolo salta alla prima novità.
  useEffect(() => {
    onHeaderBadge(!editing && !detail && !elenco && unread.length > 0
      ? { n: unread.length, onClick: jumpUnread } : null);
    return () => onHeaderBadge(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unread.length, editing, detail, elenco, onHeaderBadge]);

  if (editing) return <EditorView sectionId="programmi" initial={editing}
    onDone={() => { setEditing(null); setDetail(null); onSaved(); }} onCancel={() => setEditing(null)} />;
  if (elenco && isAdmin) {
    return (
      <main className="section">
        <ElencoIscritti codice={elenco.codice} titolo={elenco.attivita} data={elenco.data} ora={elenco.ora} />
      </main>
    );
  }
  if (detail) {
    return (
      <main className="section">
        <article className={`card detail ${detail.straordinario ? 'pinned' : ''}`}>
          {detail.straordinario && <PinnedIcon />}
          <h2>{detail.attivita}</h2>
          <p className="when">🕐 {detail.ora} · {fmtDate(detail.data)}</p>
          {detail.icone.length > 0 && (
            <p className="icon-names">{detail.icone.map((k) => `${iconEmoji(k)} ${iconName(k)}`).join('  ')}</p>
          )}
          {detail.luogo && (
            <p><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(detail.luogo)}`} target="_blank" rel="noreferrer">📍 {detail.luogo}</a></p>
          )}
          {detail.nota && <p className="note">{detail.nota}</p>}
          {isAdmin && <AdminActions sectionId="programmi" item={detail as unknown as Record<string, unknown>}
            onEdit={() => setEditing({ ...detail })} onSaved={() => { setDetail(null); onSaved(); }} />}
          {detail.iscrizione && isAdmin && (
            <button className="partecipa elenco-btn" onClick={() => setElenco(detail)}>Elenco iscritti</button>
          )}
          {detail.iscrizione && !isAdmin && (
            <Partecipa programme={detail} done={registered.includes(detail.codice)}
              onDone={() => {
                const next = [...registered, detail.codice];
                setRegistered(next); localStorage.setItem('adi-iscrizioni', JSON.stringify(next));
              }} />
          )}
        </article>
      </main>
    );
  }

  return (
    <main className="section">
      <div className="calendar">
        <div className="cal-head">
          <button onClick={() => moveMonth(-1)} aria-label="Mese precedente">‹</button>
          <strong>{first.toLocaleDateString('it-IT', { month: 'long', year: 'numeric' })}</strong>
          <button onClick={() => moveMonth(1)} aria-label="Mese successivo">›</button>
        </div>
        <div className="cal-grid cal-dow">{['LUN', 'MAR', 'MER', 'GIO', 'VEN', 'SAB', 'DOM'].map((d) => <span key={d}>{d}</span>)}</div>
        <div className="cal-grid">
          {Array.from({ length: lead }).map((_, i) => <span key={`x${i}`} />)}
          {Array.from({ length: daysInMonth }).map((_, i) => {
            const data = `${month}-${String(i + 1).padStart(2, '0')}`;
            const dayItems = items.filter((p) => p.data === data);
            const hasUnread = dayItems.some((p) => isNew(p.codice, p.aggiornato));
            const straordinario = dayItems.some((p) => p.straordinario);
            // Prime due icone del programma (o dei programmi) del giorno
            const dayIcons = [...new Set(dayItems.flatMap((p) => p.icone))].slice(0, 2);
            return (
              <button key={data} disabled={!dayItems.length}
                aria-label={dayItems.length
                  ? `${cap(fmtDate(data))}: ${dayItems.length} ${dayItems.length === 1 ? 'programma' : 'programmi'}`
                  : cap(fmtDate(data))}
                className={`cal-day ${data === today ? 'today' : ''} ${straordinario ? 'straordinario' : ''} ${selectedDate === data ? 'selected' : ''} ${dayItems.length >= 2 ? 'has-count' : ''}`}
                onClick={() => tapDay(data, dayItems)}>
                <span>{i + 1}</span>
                {dayItems.length > 0 && <small className="cal-icons">{dayIcons.length ? dayIcons.map(iconEmoji).join('') : '•'}</small>}
                {/* Numerino rosso in alto a destra solo con 2+ programmi
                    quel giorno (fissi mer/ven/dom inclusi, sono in items);
                    con 0 o 1 il calendario resta pulito. */}
                {dayItems.length >= 2 && <span className="cal-count" aria-hidden="true">{dayItems.length}</span>}
                {hasUnread && <i className="red-dot" />}
              </button>
            );
          })}
        </div>
      </div>
      {isAdmin && <button className="primary add-btn" onClick={() => setEditing({ data: today, ora: '18:30' })}>+ Aggiungi programma</button>}
      <div className="list-head">
        <h2>Programmi in arrivo</h2>
        <button className="toggle" aria-pressed={mode === 'mese'} onClick={() => { setSelectedDate(null); updateNav({ mese: mode === 'settimana' ? month : null }); setMode(mode === 'settimana' ? 'mese' : 'settimana'); }}>
          {mode === 'settimana' ? 'Mostra mese' : 'Mostra settimana'}
        </button>
      </div>
      <p className="list-range">{selectedDate
        ? `Giorno selezionato nel calendario: ${cap(fmtDate(selectedDate))}`
        : mode === 'mese'
        ? (month === today.slice(0, 7) ? `Mese corrente, da oggi al ${fmtDateShort(monthEnd)}` : `${capMonth}: tutti i programmi del mese selezionato`)
        : `${weekEnd > sunday ? 'Settimana corrente e prossima' : 'Settimana corrente'}, fino a ${cap(fmtDate(weekEnd))}`}{straordinariFuoriPeriodo.length > 0 ? ' · più i programmi straordinari, sempre in vista' : ''}</p>
      <div className="prog-groups" id="programme-list">
        {groupedEntries.map(({ key, date: dateKey, dayItems }) => (
        <section key={key} className="prog-group" aria-label={fmtDate(dateKey)}>
          <h3 className="prog-date">{dateKey === today ? 'Oggi · ' : ''}{cap(fmtDate(dateKey))}</h3>
          <div className="cards">
        {dayItems.map((p) => (
          <article key={p.codice} id={`prog-${p.codice}`}
            className={`card ${p.straordinario ? 'pinned' : ''} ${highlight === p.codice ? 'highlight' : ''}`}
            onClick={() => openProgramme(p)}>
            {p.straordinario && <PinnedIcon />}
            <div className="card-row">
              <span className="when">🕐 {p.ora}</span>
              <strong>{p.attivita}</strong>
              <span className="icons">{p.icone.map(iconEmoji).join(' ')}</span>
              {p.nota && <span>📝</span>}
              {isNew(p.codice, p.aggiornato) && <Pill />}
              {p.iscrizione && (isAdmin
                ? <button className="partecipa" onClick={(e) => { e.stopPropagation(); mark(p.codice, p.aggiornato); setElenco(p); }}>Elenco iscritti</button>
                : registered.includes(p.codice)
                ? <span className="registered-wrap"><span className="registered">Iscrizione registrata</span><small className="registered-note">Per modifiche chiedere ai responsabili</small></span>
                : <button className="partecipa" onClick={(e) => { e.stopPropagation(); openProgramme(p); }}>Partecipa</button>)}
            </div>
            {p.luogo && <div><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.luogo)}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>📍 {p.luogo}</a></div>}
            {isAdmin && <AdminActions sectionId="programmi" item={p as unknown as Record<string, unknown>}
              onEdit={() => setEditing({ ...p })} onSaved={onSaved} />}
          </article>
        ))}
          </div>
        </section>
        ))}
        {list.length === 0 && <p className="empty">Nessun programma in questo periodo.</p>}
      </div>
    </main>
  );
}

function Partecipa({ programme, done, onDone }: { programme: Programme; done: boolean; onDone: () => void }) {
  const [nome, setNome] = useState('');
  const [cognome, setCognome] = useState('');
  const [partecipanti, setPartecipanti] = useState('1');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  if (done) return (
    <div className="registered-wrap">
      <p className="registered big">Iscrizione registrata</p>
      <small className="registered-note">Per modifiche chiedere ai responsabili</small>
    </div>
  );
  const submit = async () => {
    if (!nome.trim()) { setMsg('Inserisci il nome.'); return; }
    if (!cognome.trim()) { setMsg('Inserisci il cognome.'); return; }
    setBusy(true); setMsg('');
    try {
      await registerParticipation({
        programma_codice: programme.codice, programma_titolo: programme.attivita,
        programma_data: programme.data, nome: nome.trim(), cognome: cognome.trim(),
        partecipanti: Math.min(50, Math.max(1, Number(partecipanti) || 1)),
      });
      onDone();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Iscrizione non riuscita, riprova.');
    } finally { setBusy(false); }
  };
  return (
    <div className="form">
      <label>Nome<input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Es. Mario" autoComplete="given-name" required /></label>
      <label>Cognome<input value={cognome} onChange={(e) => setCognome(e.target.value)} placeholder="Es. Rossi" autoComplete="family-name" required /></label>
      <div className="people-field"><span>Numero partecipanti</span>
        <div className="people-selector">
          <button type="button" aria-label="Una persona in meno"
            onClick={() => setPartecipanti((c) => String(Math.max(1, (Number(c) || 1) - 1)))}><Minus size={20} aria-hidden /></button>
          <input aria-label="Numero partecipanti" value={partecipanti} inputMode="numeric"
            onChange={(e) => setPartecipanti(e.target.value)} />
          <button type="button" aria-label="Una persona in più"
            onClick={() => setPartecipanti((c) => String(Math.min(50, (Number(c) || 0) + 1)))}><Plus size={20} aria-hidden /></button>
        </div>
      </div>
      {msg && <p className="error">{msg}</p>}
      <button className="primary" disabled={busy} onClick={() => void submit()}>
        {busy ? 'Registro…' : 'Conferma partecipazione'}
      </button>
    </div>
  );
}

function Comunicazioni({ items, isNew, mark, showDate, onHeader, isAdmin, onSaved }: { onHeader:(f:(()=>void)|null)=>void;
  items: Notice[]; isNew: (c: string, a: string) => boolean;
  mark: (c: string, a: string) => void; showDate: boolean;
} & AdminProps) {
  const [detailCodice, setDetailCodice] = useState<string | null>(() => currentParams().get('dettaglio'));
  const detail = items.find((n) => n.codice === detailCodice) ?? null;
  const setDetail = (n: Notice | null) => { setDetailCodice(n?.codice ?? null); updateNav({ dettaglio: n?.codice ?? null }); };
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  useEffect(()=>{ onHeader(editing ? () => setEditing(null) : detail ? () => setDetail(null) : null); },[editing,detail,onHeader]);
  if (editing) return <EditorView sectionId="comunicazioni" initial={editing}
    onDone={() => { setEditing(null); setDetail(null); onSaved(); }} onCancel={() => setEditing(null)} />;
  if (detail) {
    return (
      <main className="section">
        <article className="detail-plain">
          {detail.importante && <PinnedIcon />}
          {showDate && detail.data && <small>{fmtDate(detail.data)}</small>}
          <h2>{detail.titolo}</h2>
          <p className="note">{detail.testo}</p>
          {isAdmin && <AdminActions sectionId="comunicazioni" item={detail as unknown as Record<string, unknown>}
            onEdit={() => setEditing({ ...detail })} onSaved={() => { setDetail(null); onSaved(); }} />}
        </article>
      </main>
    );
  }
  return (
    <main className="section">
      {isAdmin && <button className="primary add-btn" onClick={() => setEditing({ data: todayRome() })}>+ Aggiungi comunicazione</button>}
      <div className="cards">
        {items.map((n) => (
          <article key={n.codice} className={`card ${n.importante ? 'pinned' : ''}`}
            onClick={() => { mark(n.codice, n.aggiornato); setDetail(n); }}>
            {n.importante && <PinnedIcon />}
            {showDate && n.data && <small>{fmtDate(n.data)}</small>}
            <div className="card-row"><strong>{n.titolo}</strong>{isNew(n.codice, n.aggiornato) && <Pill />}</div>
            {isAdmin && <AdminActions sectionId="comunicazioni" item={n as unknown as Record<string, unknown>}
              onEdit={() => setEditing({ ...n })} onSaved={onSaved} />}
          </article>
        ))}
        {items.length === 0 && <p className="empty">Nessuna comunicazione.</p>}
      </div>
    </main>
  );
}

function Ebooks({ items, isNew, mark, onHeader, isAdmin, onSaved }: { onHeader:(f:(()=>void)|null)=>void;
  items: Ebook[]; isNew: (c: string, a: string) => boolean; mark: (c: string, a: string) => void;
} & AdminProps) {
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [openCodice, setOpenCodice] = useState<string | null>(() => currentParams().get('dettaglio'));
  const open = items.find((e) => e.codice === openCodice) ?? null;
  const setOpen = (e: Ebook | null) => { setOpenCodice(e?.codice ?? null); updateNav({ dettaglio: e?.codice ?? null, pagina: null }); };
  const [page, setPageState] = useState(() => Math.max(1, Number(currentParams().get('pagina')) || 1));
  const setPage = (n: number) => { setPageState(n); updateNav({ pagina: n > 1 ? String(n) : null }); };
  const [zoom, setZoom] = useState(1);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const [fallbackFull, setFallbackFull] = useState(false);
  useEffect(()=>{ onHeader(editing ? () => setEditing(null) : open ? () => setOpen(null) : null); },[editing,open,onHeader]);
  useEffect(() => {
    if (!fallbackFull) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [fallbackFull]);
  const isFull = fallbackFull;
  // Tutto schermo interno all'app (overlay a pagina intera): niente
  // requestFullscreen nativo, così il browser non mostra l'avviso
  // "per uscire dalla modalità a schermo intero…".
  const toggleFull = () => setFallbackFull((v) => !v);
  if (editing) return <EditorView sectionId="ebook" initial={editing} onDone={() => { setEditing(null); setOpen(null); onSaved(); }} onCancel={() => setEditing(null)} />;
  if (open) {
    // Pagine caricate da PDF («Anteprima» nel foglio) se ci sono;
    // per Etica Biblica senza pagine salvate, le 30 incluse nell'app.
    // Senza pagine, resta il Link Canva in sola visualizzazione.
    const pagine = ebookPages(open);
    const totalPages = pagine.length;
    const current = Math.min(Math.max(1, page), Math.max(1, totalPages));
    return (
      <main className={`section ebook-reader${isFull ? ' is-fullscreen is-fallback' : ''}`}>
        <h2>{open.titolo}</h2>
        {pagine.length ? (
          <>
            <div className="ebook-page ebook-swipe"
              onPointerDown={(ev) => { if (zoom <= 1) swipeStart.current = { x: ev.clientX, y: ev.clientY }; }}
              onPointerUp={(ev) => {
                const start = swipeStart.current; swipeStart.current = null;
                if (!start || zoom > 1) return;
                const dx = ev.clientX - start.x; const dy = ev.clientY - start.y;
                if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
                if (dx < 0 && current < totalPages) setPage(current + 1);
                if (dx > 0 && current > 1) setPage(current - 1);
              }}
              onPointerCancel={() => { swipeStart.current = null; }}>
              <img draggable={false} src={pagine[current - 1]}
                alt={`Pagina ${current}`} loading="eager" decoding="async"
                style={isFull
                  ? (zoom > 1 ? { width: `${zoom * 100}%`, maxWidth: 'none', maxHeight: 'none' } : undefined)
                  : { width: `${zoom * 100}%` }} />
              {/* Solo la pagina successiva viene precaricata (lazy):
                  le altre si scaricano quando si arriva lì. */}
              {current < totalPages && (
                <img className="ebook-next-preload" src={pagine[current]} alt=""
                  aria-hidden="true" loading="lazy" decoding="async" />
              )}
            </div>
            <div className="ebook-controls">
              <button disabled={current <= 1} onClick={() => setPage(current - 1)}>‹ Indietro</button>
              <span>Pagina {current} di {totalPages}</span>
              <button disabled={current >= totalPages} onClick={() => setPage(current + 1)}>Avanti ›</button>
              <button onClick={() => setZoom(Math.max(1, zoom - 0.5))}>−</button>
              <button onClick={() => setZoom(Math.min(3, zoom + 0.5))}>+</button>
              <button onClick={toggleFull}>{isFull ? 'Esci da tutto schermo' : 'Tutto schermo'}</button>
            </div>
          </>
        ) : open.link ? (
          <>
            <div className="ebook-page">
              <iframe className="canva" title={open.titolo}
                src={`${open.link}${open.link.includes('?') ? '&' : '?'}embed`} allowFullScreen />
            </div>
            <div className="ebook-controls">
              <button onClick={toggleFull}>{isFull ? 'Esci da tutto schermo' : 'Tutto schermo'}</button>
              {/* Se Canva blocca l'incorporamento, resta l'apertura
                  diretta in sola visualizzazione in una nuova scheda. */}
              <a href={open.link} target="_blank" rel="noreferrer">Apri su Canva</a>
            </div>
          </>
        ) : (
          <p className="empty">Nessuna pagina caricata per questo ebook.</p>
        )}
      </main>
    );
  }
  return (
    <main className="section">
      {isAdmin && <button className="primary add-btn" onClick={() => setEditing({})}>+ Aggiungi ebook</button>}
      <div className="cards">
        {items.map((e) => (
          <article key={e.codice} className="card ebook-card"
            onClick={() => { mark(e.codice, e.aggiornato); setPage(1); setZoom(1); setOpen(e); }}>
            {ebookPreview(e) && <img src={ebookPreview(e)} alt="" loading="lazy" />}
            <div className="card-row"><strong>{e.titolo}</strong>{isNew(e.codice, e.aggiornato) && <Pill />}</div>
            {isAdmin && (
              <div className="contact-actions admin-actions" onClick={(ev) => ev.stopPropagation()}>
                <button onClick={() => setEditing({ ...e })}>Modifica</button>
                <button onClick={async () => { await saveOverride('ebook', e.codice, { titolo: e.titolo, link: e.link, pagine: e.pagine }); onSaved(); }}>Segnala aggiornamento</button>
                <button onClick={async () => { if (confirm('Eliminare questa voce da questa app?')) { await saveOverride('ebook', e.codice, {}, true); onSaved(); } }}>Elimina</button>
              </div>
            )}
          </article>
        ))}
        {items.length === 0 && <p className="empty">Nessun ebook.</p>}
      </div>
    </main>
  );
}

const NOTES = ['Do', 'Do#', 'Re', 'Re#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const FLAT: Record<string, string> = { 'Reb': 'Do#', 'Mib': 'Re#', 'Solb': 'Fa#', 'Lab': 'Sol#', 'Sib': 'La#' };
function transposeChord(chord: string, semis: number): string {
  if (!semis) return chord;
  return chord.split('/').map((part) => {
    const m = part.match(/^(Do|Re|Mi|Fa|Sol|La|Si)(#|b)?(.*)$/);
    if (!m) return part;
    let root = m[1] + (m[2] ?? '');
    root = FLAT[root] ?? root;
    const idx = NOTES.indexOf(root);
    if (idx < 0) return part;
    return NOTES[(((idx + semis) % 12) + 12) % 12] + m[3];
  }).join('/');
}
function ChordLine({ line, semis }: { line: string; semis: number }) {
  const parts = line.split(/(\[[^\]]+\])/g);
  let chord = '';
  const out: { chord: string; text: string }[] = [];
  for (const part of parts) {
    if (part.startsWith('[')) chord = transposeChord(part.slice(1, -1), semis);
    else { out.push({ chord, text: part }); chord = ''; }
  }
  if (chord) out.push({ chord, text: ' ' });
  return (
    <div className="chord-line">
      {out.map((s, i) => (
        <span key={i} className="chord-seg"><b>{s.chord || ' '}</b><span>{s.text || ' '}</span></span>
      ))}
    </div>
  );
}

// Only the SHA-256 hash of the Musicisti password is stored, never the password itself.
const MUSICISTI_PASSWORD_HASH = '80c449a38c222d3f9303bfb98f77782ed07b471dad368a9bd6fcbca3719761ef';
// Unlock is remembered on this device after the password is entered once.
function musicistiRemembered(): boolean {
  try { return localStorage.getItem('adi-musicisti-sbloccato') === '1'; } catch { return false; }
}
// Prova firmata dal server per «Salva tonalità per tutti»: si ottiene
// scrivendo la password musicisti (allo sblocco o, sui dispositivi
// già sbloccati prima di questa funzione, al primo salvataggio) e
// resta su questo dispositivo. La password non viene mai conservata.
function musicistiProofStored(): string {
  try { return localStorage.getItem('adi-musicisti-prova') || ''; } catch { return ''; }
}
function storeMusicistiProof(proof?: string | null) {
  if (!proof) return;
  try { localStorage.setItem('adi-musicisti-prova', proof); } catch { /* storage unavailable */ }
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function MusicistiGate({ onUnlock }: { onUnlock: (password: string) => void }) {
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!password) { setMsg('Inserisci la password.'); return; }
    setBusy(true); setMsg('');
    try {
      if ((await sha256Hex(password)) === MUSICISTI_PASSWORD_HASH) {
        try { localStorage.setItem('adi-musicisti-sbloccato', '1'); } catch { /* storage unavailable */ }
        onUnlock(password);
      } else {
        setMsg('Password errata. Riprova.');
      }
    } catch {
      setMsg('Verifica non riuscita su questo dispositivo. Riprova.');
    } finally { setBusy(false); }
  };
  return (
    <div className="musicisti-gate">
      <p className="musicisti-gate-title">🔒 Sezione riservata ai musicisti</p>
      <p>Inserisci la password per vedere gli accordi e usare la trasposizione.
        Questo dispositivo la ricorderà.</p>
      <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label>Password
          <input type="password" autoComplete="current-password" value={password}
            onChange={(e) => setPassword(e.target.value)} />
        </label>
        {msg && <p className="error" role="alert">{msg}</p>}
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Verifica…' : 'Sblocca'}
        </button>
      </form>
    </div>
  );
}

function Cantici({ items, isNew, mark, isAdmin, isOwner, ownerUnlocked, onRequestUnlock, onSaved, onHeader }: { onHeader:(f:(()=>void)|null)=>void;
  items: Hymn[]; isNew: (c: string, a: string) => boolean;
  mark: (c: string, a: string) => void; isAdmin: boolean; onSaved: () => void;
  // «Salva tonalità per tutti»: proprietario e musicisti che hanno
  // sbloccato la sezione con la password. Per il proprietario il
  // pulsante si vede anche a modalità responsabile bloccata (a ogni
  // apertura lo è): toccandolo parte lo sblocco e poi il salvataggio.
  // I lettori senza password musicisti non lo vedono.
  isOwner: boolean; ownerUnlocked: boolean;
  onRequestUnlock: (after: () => void) => void;
}) {
  const [folder, setFolderState] = useState<string | null>(() => currentParams().get('cartella'));
  const setFolder = (f: string | null) => { setFolderState(f); updateNav({ cartella: f }); };
  const [query, setQuery] = useState('');
  const [openCodice, setOpenCodice] = useState<string | null>(() => currentParams().get('dettaglio'));
  const open = items.find((h) => h.codice === openCodice) ?? null;
  const setOpen = (h: Hymn | null) => {
    setOpenCodice(h?.codice ?? null);
    updateNav({ dettaglio: h?.codice ?? null, cartella: h ? (h.cartella || 'Inni di Lode') : folder, modo: null });
    if (h) setFolderState(h.cartella || 'Inni di Lode');
  };
  const [mode, setModeState] = useState<'testo' | 'musicisti'>(() => currentParams().get('modo') === 'musicisti' ? 'musicisti' : 'testo');
  const setMode = (m: 'testo' | 'musicisti') => { setModeState(m); updateNav({ modo: m === 'musicisti' ? 'musicisti' : null }); };
  const [semis, setSemis] = useState(0);
  const [keySaving, setKeySaving] = useState(false);
  const [keyMsg, setKeyMsg] = useState('');
  const [keyError, setKeyError] = useState('');
  // Dispositivo già sbloccato prima della prova firmata: al primo
  // salvataggio il server la chiede e compare la password da
  // riscrivere una sola volta, poi resta la prova sul dispositivo.
  const [keyPasswordNeeded, setKeyPasswordNeeded] = useState(false);
  const [keyPassword, setKeyPassword] = useState('');
  // Tonalità appena salvata: il −/+ locale si azzera solo quando i
  // contenuti ricaricati mostrano già il nuovo valore, così la
  // pagina non torna indietro alla vecchia tonalità nel frattempo.
  const savedKeyRef = useRef<{ codice: string; trasposizione: number } | null>(null);
  useEffect(() => {
    const saved = savedKeyRef.current;
    if (!saved) return;
    const hymn = items.find((h) => h.codice === saved.codice);
    if (hymn && hymn.trasposizione === saved.trasposizione) {
      savedKeyRef.current = null;
      setSemis(0);
    }
  }, [items]);
  const changeSemis = (n: number) => { savedKeyRef.current = null; setSemis(n); setKeyMsg(''); setKeyError(''); };
  const [musicistiUnlocked, setMusicistiUnlocked] = useState(musicistiRemembered);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const canSeeMusicisti = isAdmin || musicistiUnlocked;
  useEffect(()=>{ onHeader(editing ? () => setEditing(null) : open ? () => setOpen(null) : (folder||query) ? () => { setFolder(null); setQuery(''); } : null); },[editing,open,folder,query,onHeader]);
  const folders = useMemo(() => [...new Set(items.map((h) => h.cartella || 'Inni di Lode'))], [items]);
  const searching = query.trim().length > 0;
  const realItems = items.filter((h) => h.numero > 0 && h.titolo);
  const list = realItems.filter((h) => searching
    ? `${h.numero} ${h.titolo}`.toLowerCase().includes(query.toLowerCase())
    : h.cartella === folder);

  if (editing) return <EditorView sectionId="cantici" initial={editing}
    onDone={() => { setEditing(null); setOpen(null); onSaved(); }} onCancel={() => setEditing(null)} />;
  if (open) {
    const key = open.tonalita ? transposeChord(open.tonalita, open.trasposizione + semis) : '';
    const saveKey = () => {
      const codice = open.codice;
      const trasposizione = open.trasposizione + semis;
      const doSave = async (musicistiPassword?: string) => {
        setKeySaving(true); setKeyMsg(''); setKeyError('');
        try {
          const proof = musicistiProofStored();
          const out = await saveTrasposizione(codice, trasposizione,
            musicistiPassword ? { musicistiPassword }
              : proof ? { musicistiProof: proof } : {});
          storeMusicistiProof(out.musicistiProof);
          setKeyPasswordNeeded(false); setKeyPassword('');
          savedKeyRef.current = { codice, trasposizione };
          setKeyMsg('Tonalità salvata'); onSaved();
        } catch (e) {
          const code = (e as { code?: string })?.code;
          if (code === 'musicisti-proof' || code === 'musicisti-password') {
            setKeyPasswordNeeded(true);
          }
          setKeyError(e instanceof Error ? e.message : 'Salvataggio non riuscito: riprova.');
        } finally { setKeySaving(false); }
      };
      if (isOwner && !ownerUnlocked) {
        // Proprietario bloccato (come a ogni apertura): prima lo
        // sblocco con impronta/PIN/password, poi salva da solo.
        // Annullando lo sblocco la tonalità scelta resta.
        onRequestUnlock(() => { void doSave(); });
      } else if (keyPasswordNeeded) {
        void doSave(keyPassword);
      } else {
        void doSave();
      }
    };
    return (
      <main className="section">
        <h2>{open.numero}. {open.titolo}</h2>
        {isAdmin && <AdminActions sectionId="cantici" item={open as unknown as Record<string, unknown>}
          onEdit={() => setEditing({ ...open })} onSaved={() => { setOpen(null); onSaved(); }} />}
        <div className="switch">
          <button className={mode === 'testo' ? 'active' : ''} onClick={() => setMode('testo')}>Testo</button>
          <button className={mode === 'musicisti' ? 'active' : ''} onClick={() => setMode('musicisti')}>Musicisti</button>
        </div>
        {mode === 'testo' ? (
          <pre className="hymn-text">{open.testo}</pre>
        ) : !canSeeMusicisti ? (
          <MusicistiGate onUnlock={(password) => {
            setMusicistiUnlocked(true);
            void requestMusicistiProof(password).then(storeMusicistiProof);
          }} />
        ) : open.accordi ? (
          <>
            {key && <p className="key">Tonalità: <strong>{key}</strong></p>}
            <div className="transpose">
              <button onClick={() => changeSemis(semis - 1)}>−</button>
              <button onClick={() => changeSemis(semis + 1)}>+</button>
            </div>
            {(isOwner || musicistiUnlocked) && (
              <button className="primary add-btn save-key-btn" disabled={semis === 0 || keySaving} onClick={saveKey}>
                {keySaving ? 'Salvataggio…' : 'Salva tonalità per tutti'}
              </button>
            )}
            {(isOwner || musicistiUnlocked) && keyPasswordNeeded && (
              <form className="form" onSubmit={(e) => { e.preventDefault(); saveKey(); }}>
                <label>Password musicisti
                  <input type="password" autoComplete="current-password" value={keyPassword}
                    onChange={(e) => setKeyPassword(e.target.value)} />
                </label>
              </form>
            )}
            {keyMsg && <p className="success" role="status">{keyMsg}</p>}
            {keyError && <p className="error" role="alert">{keyError}</p>}
            {semis !== 0 && <button className="link-btn" onClick={() => changeSemis(0)}>Torna alla tonalità originale</button>}
            <div className="chords">
              {open.accordi.split('\n').map((line, i) => <ChordLine key={i} line={line} semis={open.trasposizione + semis} />)}
            </div>
          </>
        ) : (
          <>
            <p className="empty">Accordi non ancora inseriti.</p>
            {isAdmin && <button className="primary add-btn" onClick={() => setEditing({ ...open })}>Inserisci accordi</button>}
          </>
        )}
      </main>
    );
  }

  if (!folder && !searching) {
    return (
      <main className="section">
          <input className="search" placeholder="Cerca numero o titolo…" value={query} onChange={(e) => setQuery(e.target.value)} />
        {isAdmin && <button className="primary add-btn" onClick={async () => {
          const nome = prompt('Nome della nuova cartella'); if (!nome?.trim()) return;
          await saveOverride('cantici', `cartella-${Date.now().toString(36)}`, { numero: 0, titolo: '', cartella: nome.trim(), testo: '' });
          onSaved();
        }}>+ Aggiungi cartella</button>}
        <div className="cards">
          {folders.map((f) => {
            const inFolder = realItems.filter((h) => h.cartella === f);
            const n = inFolder.filter((h) => isNew(h.codice, h.aggiornato)).length;
            return (
              <article key={f} className="card" onClick={() => setFolder(f)}>
                <div className="card-row"><strong>📁 {f}</strong><span>{inFolder.length} cantici</span><Badge n={n} /></div>
                {isAdmin && inFolder.length === 0 && (
                  <div className="contact-actions admin-actions" onClick={(e) => e.stopPropagation()}>
                    <button onClick={async () => {
                      const ph = items.find((h) => h.cartella === f && h.numero === 0);
                      if (ph && confirm('Eliminare questa cartella vuota?')) { await saveOverride('cantici', ph.codice, {}, true); onSaved(); }
                    }}>Elimina cartella</button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </main>
    );
  }
  return (
    <main className="section">
      <input className="search" placeholder="Cerca numero o titolo…" value={query} onChange={(e) => setQuery(e.target.value)} />
      {isAdmin && folder && <button className="primary add-btn" onClick={() => setEditing({ cartella: folder })}>+ Aggiungi cantico</button>}
      <div className="cards">
        {list.map((h) => (
          <article key={h.codice} className="card" onClick={() => { mark(h.codice, h.aggiornato); setMode('testo'); changeSemis(0); setOpen(h); }}>
            <div className="card-row">
              <strong>{h.numero}. {h.titolo}</strong>
              {canSeeMusicisti && h.tonalita && <span className="key-chip">{transposeChord(h.tonalita, h.trasposizione)}</span>}
              {isNew(h.codice, h.aggiornato) && <Pill />}
            </div>
            {isAdmin && <AdminActions sectionId="cantici" item={h as unknown as Record<string, unknown>}
              onEdit={() => setEditing({ ...h })} onSaved={onSaved} />}
          </article>
        ))}
        {list.length === 0 && <p className="empty">Nessun cantico trovato.</p>}
      </div>
    </main>
  );
}

const youtubeId = (link: string) => (link || '').match(/(?:v=|youtu\.be\/|live\/|shorts\/|embed\/)([\w-]{6,})/)?.[1] ?? '';

/** Apre il video nell'app YouTube del telefono (serve per i link
 *  privati: nel browser YouTube non riconosce l'account, nell'app sì
 *  se è collegato l'account autorizzato). Android: intent verso
 *  com.google.android.youtube con fallback web automatico se l'app
 *  manca. iOS: schema vnd.youtube con fallback web se resta visibile.
 *  Desktop: nuova scheda web. */
function openInYouTubeApp(link: string) {
  const id = youtubeId(link);
  const web = id ? `https://www.youtube.com/watch?v=${id}` : link;
  if (!web) return;
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua) && id) {
    window.location.href = `intent://www.youtube.com/watch?v=${id}#Intent;package=com.google.android.youtube;scheme=https;S.browser_fallback_url=${encodeURIComponent(web)};end`;
    return;
  }
  if (/iPhone|iPad|iPod/i.test(ua) && id) {
    const started = Date.now();
    window.location.href = `vnd.youtube://watch?v=${id}`;
    window.setTimeout(() => {
      if (document.visibilityState === 'visible' && Date.now() - started < 2500) {
        window.location.href = web;
      }
    }, 1200);
    return;
  }
  window.open(web, '_blank', 'noopener,noreferrer');
}

/** Prepara la copertina scelta dalla galleria: se non è enorme resta
 *  l'originale (qualità intatta); le foto molto grandi vengono
 *  ridotte a 1920px con qualità alta, così si caricano in fretta e
 *  si vedono bene su ogni dispositivo. */
async function prepareCover(file: File): Promise<{ blob: Blob; ext: string }> {
  const nameExt = (file.name.split('.').pop() || '').toLowerCase();
  if (!file.type.startsWith('image/') && !['heic', 'heif'].includes(nameExt)) {
    throw new Error('Scegli un’immagine dalla galleria.');
  }
  if (file.size > 25 * 1024 * 1024) throw new Error('Immagine troppo grande: scegliene una più leggera.');
  const extOf = (type: string) => type === 'image/png' ? 'png'
    : type === 'image/webp' ? 'webp' : type === 'image/gif' ? 'gif'
    : type === 'image/avif' ? 'avif' : 'jpg';
  try {
    const bmp = await createImageBitmap(file);
    const maxSide = Math.max(bmp.width, bmp.height);
    if (maxSide <= 1920 && file.size <= 4 * 1024 * 1024) {
      bmp.close();
      return { blob: file, ext: extOf(file.type) };
    }
    const scale = Math.min(1, 1920 / maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) throw new Error('canvas');
    return { blob, ext: 'jpg' };
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Scegli')) throw e;
    // Formato che il browser non sa leggere (es. HEIC su alcuni
    // telefoni): carica l'originale se non è troppo pesante.
    if (file.size <= 6 * 1024 * 1024 && ['heic', 'heif'].includes(nameExt)) {
      return { blob: file, ext: nameExt };
    }
    if (file.size <= 6 * 1024 * 1024 && file.type.startsWith('image/')) {
      return { blob: file, ext: extOf(file.type) };
    }
    throw new Error('Immagine non leggibile: provane un’altra dalla galleria.');
  }
}

function Dirette({ items, isNew, mark, onHeader, isAdmin, onSaved }: { onHeader:(f:(()=>void)|null)=>void;
  items: Diretta[]; isNew: (c: string, a: string) => boolean; mark: (c: string, a: string) => void;
} & AdminProps) {
  const [openCodice, setOpenCodice] = useState<string | null>(() => currentParams().get('dettaglio'));
  const open = items.find((d) => d.codice === openCodice) ?? null;
  const setOpen = (d: Diretta | null) => { setOpenCodice(d?.codice ?? null); updateNav({ dettaglio: d?.codice ?? null }); };
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  // Tutti gli hook prima di qualsiasi return condizionale: con useState dopo
  // il return dell'editor, Aggiungi/Modifica facevano crashare React
  // ("Rendered fewer hooks than expected") e i pulsanti Dirette non andavano.
  const [banner, setBanner] = useState('');
  const [coverBusy, setCoverBusy] = useState(false);
  const coverInput = useRef<HTMLInputElement>(null);
  useEffect(()=>{ onHeader(editing ? () => setEditing(null) : open ? () => setOpen(null) : null); },[editing,open,onHeader]);
  if (editing) return <EditorView sectionId="dirette" initial={editing}
    onDone={() => { setEditing(null); setOpen(null); onSaved(); }} onCancel={() => setEditing(null)} />;
  const manualCover = items.find((d) => d.codice === 'copertina-dirette')?.copertina
    || items.find((d) => d.copertina)?.copertina || '';
  // Copertina automatica SOLO dalla "Predica della Parola di Dio"
  // (pubblica): mai dal "Culto integrale per iscritti", che è privato
  // e la sua miniatura non sarebbe visibile. Se il link Predica manca
  // o cambia, la copertina segue da sola; senza link Predica resta la
  // copertina manuale inserita dalla galleria.
  const pubblici = items.filter((d) => d.codice !== 'copertina-dirette' && d.pubblico && youtubeId(d.link));
  const predica = pubblici.find((d) => d.codice === 'predica'
    || d.etichetta.trim().toLowerCase().startsWith('predica della parola')) || pubblici[0];
  const predicaId = predica ? youtubeId(predica.link) : '';
  const cover = predicaId
    ? `https://i.ytimg.com/vi/${predicaId}/maxresdefault.jpg`
    : manualCover;
  const entries = items.filter((d) => d.codice !== 'copertina-dirette');
  const share = async (d: Diretta) => {
    try {
      if (navigator.share) { await navigator.share({ title: d.etichetta, url: d.link }); return; }
      throw new Error('no share');
    } catch {
      try {
        await navigator.clipboard.writeText(d.link);
        setBanner('Link copiato: incollalo dove vuoi inviarlo, per esempio su WhatsApp.');
        setTimeout(() => setBanner(''), 3000);
      } catch { /* clipboard unavailable */ }
    }
  };
  const shareBtn = (d: Diretta) => d.condivisione && d.link ? (
    <button type="button" className="share-btn" aria-label="Condividi la diretta"
      onClick={(e) => { e.stopPropagation(); void share(d); }}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" />
        <path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" />
      </svg>
    </button>
  ) : null;

  if (open) {
    const id = youtubeId(open.link);
    return (
      <main className="section">
        <div className="diretta-head">
          <span className="diretta-icon" aria-hidden="true"><MonitorPlay /></span>
          <h2>{open.etichetta}</h2>
        </div>
        {id
          ? <iframe className="youtube" title={open.etichetta} allowFullScreen
              src={`https://www.youtube-nocookie.com/embed/${id}?rel=0`}
              allow="accelerometer; autoplay; encrypted-media; picture-in-picture" />
          : <p className="empty">Link non ancora inserito.</p>}
        {open.link && <button type="button" className="primary youtube-app-btn"
          onClick={() => openInYouTubeApp(open.link)}>Apri nell’app YouTube</button>}
        <div className="diretta-foot"><span>Tocca per guardare</span>{shareBtn(open)}</div>
        {isAdmin && <AdminActions sectionId="dirette" item={open as unknown as Record<string, unknown>}
          onEdit={() => setEditing({ ...open })} onSaved={() => { setOpen(null); onSaved(); }} />}
        {banner && <div className="banner">{banner}</div>}
      </main>
    );
  }
  return (
    <main className="section">
      <p className="dirette-intro">Le dirette dei culti su YouTube: tocca una voce per guardarla qui nell'app.</p>
      {cover && <img key={predicaId || 'manuale'} className="dirette-cover" src={cover} alt=""
        onLoad={(e) => {
          // YouTube senza maxres restituisce un segnaposto 120x90:
          // in quel caso passa alla miniatura hq, sempre presente.
          const img = e.currentTarget;
          if (predicaId && img.naturalWidth <= 120 && !img.src.includes('hqdefault')) {
            img.src = `https://i.ytimg.com/vi/${predicaId}/hqdefault.jpg`;
          }
        }}
        onError={(e) => {
          const img = e.currentTarget;
          if (predicaId && !img.src.includes('hqdefault')) {
            img.src = `https://i.ytimg.com/vi/${predicaId}/hqdefault.jpg`;
          } else if (predicaId && manualCover && img.src !== manualCover) {
            img.src = manualCover;
          } else {
            img.style.display = 'none';
          }
        }} />}
      {isAdmin && <div className="dirette-admin-actions">
      <button type="button" className="primary dirette-action-btn" onClick={() => setEditing({})}>+ Aggiungi diretta</button>
      {!predicaId && <button type="button" className="primary dirette-action-btn" disabled={coverBusy}
        onClick={() => coverInput.current?.click()}>
        {coverBusy ? 'Caricamento…' : 'Modifica copertina'}
      </button>}
      <input ref={coverInput} type="file" accept="image/*" hidden aria-label="Scegli la copertina dalla galleria"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setCoverBusy(true);
          setBanner('Caricamento copertina…');
          try {
            const { blob, ext } = await prepareCover(file);
            const url = await uploadDiretteCover(blob, ext);
            // Solo il campo copertina: etichetta e resto della riga
            // nel foglio restano com'erano (merge lato Apps Script).
            await saveOverride('dirette', 'copertina-dirette', { copertina: url });
            onSaved();
            setBanner('Copertina aggiornata.');
          } catch (err) {
            setBanner(err instanceof Error && err.message
              ? err.message : 'Copertina non salvata: riprova tra poco.');
          } finally {
            setCoverBusy(false);
            setTimeout(() => setBanner(''), 3000);
          }
        }} />
      </div>}
      <div className="cards dirette-cards">
        {entries.map((d) => (
          <article key={d.codice} className="card diretta-card" onClick={() => { mark(d.codice, d.aggiornato); setOpen(d); }}>
            <span className="diretta-icon" aria-hidden="true"><MonitorPlay /></span>
            <div className="diretta-body">
              <div className="card-row"><strong className="diretta-title">{d.etichetta}</strong>{d.link && isNew(d.codice, d.aggiornato) && <Pill />}</div>
              <div className="diretta-foot"><span>{d.link ? 'Tocca per guardare' : 'Link non ancora inserito'}</span>{shareBtn(d)}</div>
              {isAdmin && <AdminActions sectionId="dirette" item={d as unknown as Record<string, unknown>}
                onEdit={() => setEditing({ ...d })} onSaved={onSaved} />}
            </div>
          </article>
        ))}
      </div>
      {banner && <div className="banner">{banner}</div>}
    </main>
  );
}

function Contatti({ items, isNew, mark, onHeader, isAdmin, onSaved }: { onHeader:(f:(()=>void)|null)=>void;
  items: Contact[]; isNew: (c: string, a: string) => boolean; mark: (c: string, a: string) => void;
} & AdminProps) {
  const [openCodice, setOpenCodice] = useState<string | null>(() => currentParams().get('dettaglio'));
  const open = items.find((c) => c.codice === openCodice) ?? null;
  const setOpen = (c: Contact | null) => { setOpenCodice(c?.codice ?? null); updateNav({ dettaglio: c?.codice ?? null }); };
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  useEffect(()=>{ onHeader(editing ? () => setEditing(null) : open ? () => setOpen(null) : null); },[editing,open,onHeader]);
  if (editing) return <EditorView sectionId="contatti" initial={editing}
    onDone={() => { setEditing(null); setOpen(null); onSaved(); }} onCancel={() => setEditing(null)} />;
  if (open) {
    const rows: [string, string][] = [
      ['Telefono', open.telefono], ['Cellulare', open.cellulare],
      ['Email', open.email], ['Indirizzo', open.indirizzo], ['Sito web', open.sito], ['Note', open.note],
    ];
    return (
      <main className="section">
        <article className="card detail">
          <div className="contact-head">
            <span className="contact-icon" aria-hidden="true"><BookUser size={26} /></span>
            <h2>{open.nome} {open.cognome}</h2>
          </div>
          {rows.filter(([, v]) => v).map(([k, v]) => <p key={k}><strong>{k}:</strong> {v}</p>)}
          {open.canaleWhatsapp && (
            <p><strong>Canale WhatsApp:</strong>{' '}
              <a href={open.canaleWhatsapp} target="_blank" rel="noreferrer">Apri il canale</a></p>
          )}
          <div className="contact-actions">
            {open.cellulare && <a className="action-btn" href={`tel:${open.cellulare.replace(/\s/g, '')}`}>📞 Chiama</a>}
            {open.cellulare && (
              <a className="action-btn whatsapp" target="_blank" rel="noreferrer"
                href={`https://wa.me/${open.cellulare.replace(/[^\d]/g, '').replace(/^0/, '39')}`}>💬 WhatsApp</a>
            )}
            {open.email && <a className="action-btn" href={`mailto:${open.email}`}>✉️ Scrivi email</a>}
          </div>
          {isAdmin && <AdminActions sectionId="contatti" item={open as unknown as Record<string, unknown>}
            onEdit={() => setEditing({ ...open })} onSaved={() => { setOpen(null); onSaved(); }} />}
        </article>
      </main>
    );
  }
  return (
    <main className="section">
      {isAdmin && <button className="primary add-btn" onClick={() => setEditing({})}>+ Aggiungi contatto</button>}
      <div className="cards">
        {items.map((c, index) => (
          <article key={c.codice} className="card contact-card" onClick={() => { mark(c.codice, c.aggiornato); setOpen(c); }}>
            <div className="contact-head">
              <span className="contact-icon" aria-hidden="true"><BookUser size={26} /></span>
              <div className="contact-body">
                <strong>{c.nome} {c.cognome}</strong>
                {c.ruolo && <span className="contact-role"><Briefcase size={17} /> {c.ruolo}</span>}
              </div>
              <ChevronRight className="contact-chevron" size={24} aria-hidden="true" />
            </div>
            {isAdmin && <AdminActions sectionId="contatti" item={c as unknown as Record<string, unknown>}
              onEdit={() => setEditing({ ...c })} onSaved={onSaved}
              onMoveUp={() => void spostaVoce('contatti', items as unknown as Record<string, unknown>[], index, -1, onSaved)}
              onMoveDown={() => void spostaVoce('contatti', items as unknown as Record<string, unknown>[], index, 1, onSaved)}
              moveUpDisabled={index === 0} moveDownDisabled={index === items.length - 1} />}
          </article>
        ))}
        {items.length === 0 && <p className="empty">Nessun contatto.</p>}
      </div>
    </main>
  );
}

const SOCIAL_ICONS: Record<string, { path: string; hex: string }> = {
  facebook: siFacebook, instagram: siInstagram, youtube: siYoutube, whatsapp: siWhatsapp,
  telegram: siTelegram, tiktok: siTiktok, x: siX, threads: siThreads,
  messenger: siMessenger, spotify: siSpotify,
};

function SocialSection({ items, immagine, immagineAgg, isNew, mark, isAdmin, onSaved }: {
  items: Social[]; immagine: string; immagineAgg: string;
  isNew: (c: string, a: string) => boolean; mark: (c: string, a: string) => void;
} & AdminProps) {
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  if (editing) return <EditorView sectionId="social" initial={editing}
    onDone={() => { setEditing(null); onSaved(); }} onCancel={() => setEditing(null)} />;
  const download = async () => {
    try {
      const res = await fetch(immagine);
      const blob = await res.blob();
      const ext = blob.type.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
      const file = new File([blob], `adi-massafra.${ext}`, { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      window.open(immagine, '_blank');
      setMsg('L’immagine si è aperta in una nuova scheda: tieni premuto su di essa e tocca “Scarica immagine”.');
    }
  };
  return (
    <main className="section">
      {isAdmin && <button className="primary add-btn" onClick={() => setEditing({})}>+ Aggiungi social</button>}
      <div className="cards">
        {items.map((s, index) => {
          const icon = SOCIAL_ICONS[s.tipo] || SOCIAL_ICONS[s.nome.toLowerCase()];
          return (
            <div key={s.codice} className="card social-card-wrap">
            <a className="social-card" href={s.link || '#'} target="_blank" rel="noreferrer"
              onClick={() => mark(s.codice, s.aggiornato)}>
              {icon && (
                <svg viewBox="0 0 24 24" width="28" height="28" fill={`#${icon.hex}`} aria-hidden>
                  <path d={icon.path} />
                </svg>
              )}
              <strong>{s.nome}</strong>
              {s.dettaglio && <span>{s.dettaglio}</span>}
              {isNew(s.codice, s.aggiornato) && <Pill />}
            </a>
            {isAdmin && <AdminActions sectionId="social" item={s as unknown as Record<string, unknown>}
              onEdit={() => setEditing({ ...s })} onSaved={onSaved}
              onMoveUp={() => void spostaVoce('social', items as unknown as Record<string, unknown>[], index, -1, onSaved)}
              onMoveDown={() => void spostaVoce('social', items as unknown as Record<string, unknown>[], index, 1, onSaved)}
              moveUpDisabled={index === 0} moveDownDisabled={index === items.length - 1} />}
            </div>
          );
        })}
        {items.length === 0 && <p className="empty">Nessun social.</p>}
      </div>
      {immagine && (
        <div className="social-image">
          <img src={immagine} alt="Immagine da scaricare"
            onClick={() => mark('immagine-social', immagineAgg)} />
          <button className="download-btn" aria-label="Scarica immagine"
            onClick={() => { mark('immagine-social', immagineAgg); void download(); }}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 3v12m0 0 4-4m-4 4-4-4M4 21h16" />
            </svg>
          </button>
          {isNew('immagine-social', immagineAgg) && <Pill />}
        </div>
      )}
      {isAdmin && (
        <div className="form">
          <label>Immagine Social da scaricare (massimo 6 MB, qualità originale)
            <input type="file" accept="image/*" onChange={async (e) => {
              const file = e.target.files?.[0]; if (!file || !supabase) return;
              if (file.size > 6 * 1024 * 1024) { setMsg('Immagine troppo grande: massimo 6 MB.'); return; }
              const path = `immagine-${Date.now()}-${file.name}`;
              const { error } = await supabase.storage.from('social').upload(path, file);
              if (error) { setMsg('Caricamento non riuscito.'); return; }
              const { data } = supabase.storage.from('social').getPublicUrl(path);
              await saveOverride('immagine-social', 'immagine-social', { url: data.publicUrl });
              onSaved();
            }} /></label>
          {immagine && <button onClick={async () => { await saveOverride('immagine-social', 'immagine-social', {}, true); onSaved(); }}>Rimuovi immagine</button>}
        </div>
      )}
      {msg && <div className="banner">{msg}</div>}
    </main>
  );
}
