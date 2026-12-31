import { createHash, createHmac } from "crypto";
import { adminClient, sendToOwnerAndCollaborators } from "./_push.js";

export const OWNER_EMAIL = "ezio91282@gmail.com";
const URL_SB = "https://ommmagmgxamnaitfvttl.supabase.co";
// id=6: gli altri id di push_state sono già usati (1 novità push,
// 2 override contenuti, 3 iscrizioni di riserva, 4 annullamenti,
// 5 lucchetto controllo). Condividere un id farebbe cancellare
// i lettori dalle iscrizioni e viceversa.
const STATE_ID = 6;

const cleanEmail = (value) => String(value || "").trim().toLowerCase();
export const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail(value));

// Nome e cognome scritti al primo accesso: li vede solo il
// proprietario e collaboratori, negli elenchi Membri/Collaboratori autorizzati.
export const cleanName = (value) => String(value || "").replace(/\s+/g, " ").trim().slice(0, 60);
const validName = (value) => {
  const name = cleanName(value);
  return name.length >= 1 && !/[<>{}]/.test(name);
};
export function profileFromMetadata(user) {
  const meta = user?.user_metadata || {};
  const nome = cleanName(meta.nome || meta.given_name || meta.first_name);
  const cognome = cleanName(meta.cognome || meta.family_name || meta.last_name);
  return validName(nome) && validName(cognome) ? { nome, cognome } : null;
}

export function deviceHash(email, deviceId) {
  const pepper = process.env.SUPABASE_SERVICE_ROLE_KEY || "adi-massafra";
  return createHash("sha256").update(`${email}:${deviceId}:${pepper}`).digest("hex");
}

export async function requireUser(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: "non collegato", status: 401, code: "login" };
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const userRes = await fetch(`${URL_SB}/auth/v1/user`, {
    headers: { apikey: anon || key, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return { error: "sessione scaduta: accedi di nuovo", status: 401, code: "login" };
  const user = await userRes.json();
  const email = cleanEmail(user.email);
  if (!email) return { error: "sessione non valida", status: 401, code: "login" };
  return { email, token, isOwner: email === OWNER_EMAIL, profile: profileFromMetadata(user) };
}

export async function isCollaborator(email, token) {
  if (email === OWNER_EMAIL) return true;
  // La chiave server (service_role) non ha il permesso di leggere
  // admin_users in questo progetto Supabase: interrogandola da lì
  // l'operazione fallisce con "permission denied" e autorizzare un
  // lettore dava "Accesso non verificato". Come in _auth.js, si
  // interroga con la sessione dell'utente collegato: il
  // proprietario vede tutto l'elenco, un collaboratore vede la
  // propria riga, un lettore non vede niente.
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (token && anon) {
    const r = await fetch(`${URL_SB}/rest/v1/admin_users?select=email`, {
      headers: { apikey: anon, Authorization: `Bearer ${token}` },
    });
    if (r.ok) {
      const rows = await r.json().catch(() => []);
      return Array.isArray(rows) && rows.some((row) => cleanEmail(row.email) === email);
    }
  }
  const sb = adminClient();
  const { data, error } = await sb.from("admin_users").select("email").limit(1000);
  if (error) return false;
  return (data || []).some((row) => cleanEmail(row.email) === email);
}

async function readState(sb) {
  const { data, error } = await sb.from("push_state").select("seen,aggiornato_il").eq("id", STATE_ID).maybeSingle();
  if (error) throw error;
  const readers = data?.seen?.readers && typeof data.seen.readers === "object" ? data.seen.readers : {};
  const profiles = data?.seen?.profiles && typeof data.seen.profiles === "object" ? data.seen.profiles : {};
  const requests = data?.seen?.requests && typeof data.seen.requests === "object" ? data.seen.requests : {};
  const readerWatch = data?.seen?.readerWatch && typeof data.seen.readerWatch === "object" ? data.seen.readerWatch : {};
  return { readers, profiles, requests, readerWatch, seen: data?.seen || {}, updatedAt: data?.aggiornato_il || null, exists: Boolean(data) };
}

// Aggiornamento con controllo di versione: due operazioni quasi
// contemporanee non si sovrascrivono; chi perde rilegge e riprova.
// Nello stesso stato stanno lettori e profili (nome/cognome di
// lettori e collaboratori, visibili solo al proprietario).
async function updateState(mutator) {
  const sb = adminClient();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const state = await readState(sb);
    const readers = structuredClone(state.readers);
    const profiles = structuredClone(state.profiles);
    const requests = structuredClone(state.requests);
    const readerWatch = structuredClone(state.readerWatch || {});
    const result = mutator(readers, profiles, requests, readerWatch);
    if (result?.skipWrite) return result.value;
    const now = new Date(Date.now() + attempt + 1).toISOString();
    if (!state.exists) {
      const { error } = await sb.from("push_state").insert({ id: STATE_ID, seen: { ...state.seen, readers, profiles, requests, readerWatch }, aggiornato_il: now });
      if (!error) return result?.value;
      if (error.code !== "23505") throw error;
      continue;
    }
    const { data, error } = await sb.from("push_state")
      .update({ seen: { ...state.seen, readers, profiles, requests, readerWatch }, aggiornato_il: now })
      .eq("id", STATE_ID).eq("aggiornato_il", state.updatedAt).select("id");
    if (error) throw error;
    if (data?.length) return result?.value;
  }
  throw new Error("Operazione non riuscita: riprova tra poco.");
}
const updateReaders = updateState;

// Salva nome/cognome (dal primo accesso o dal completamento una
// tantum) solo se diversi da quelli già salvati.
function applyProfile(readers, profiles, email, profile) {
  if (!profile) return false;
  const cur = profiles[email];
  let changed = !cur || cur.nome !== profile.nome || cur.cognome !== profile.cognome;
  if (changed) profiles[email] = { nome: profile.nome, cognome: profile.cognome };
  const record = readers[email];
  if (record && (record.nome !== profile.nome || record.cognome !== profile.cognome)) {
    record.nome = profile.nome; record.cognome = profile.cognome;
    readers[email] = record; changed = true;
  }
  return changed;
}
const hasProfile = (readers, profiles, email) => {
  const p = profiles[email] || readers[email];
  return Boolean(validName(p?.nome) && validName(p?.cognome));
};

// Push a proprietario e collaboratori per una nuova richiesta membro.
// Un errore push non deve bloccare accesso o iscrizione.
async function notifyNewRequest(email, nome, cognome) {
  const who = [cleanName(nome), cleanName(cognome)].filter(Boolean).join(" ") || email;
  try {
    await sendToOwnerAndCollaborators({
      title: "Nuova richiesta membro",
      body: `${who} chiede l’accesso all’app. Aprilo in Impostazioni → Membri autorizzati.`,
      url: "/",
      tag: `adi-richiesta-${email}`,
    });
  } catch (e) {
    console.error("push nuova richiesta:", e?.message || e);
  }
}

export async function checkReaderAccess(req, deviceId, claimDevice = false) {
  const auth = await requireUser(req);
  if (auth.error) return auth;
  const device = String(deviceId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(device)) {
    return { error: "dispositivo non riconosciuto", status: 400, code: "device" };
  }
  if (await isCollaborator(auth.email, auth.token)) {
    const role = auth.isOwner ? "owner" : "collaborator";
    const outcome = await updateState((readers, profiles) => {
      const changed = applyProfile(readers, profiles, auth.email, auth.profile);
      const needsProfile = !auth.isOwner && !hasProfile(readers, profiles, auth.email);
      return changed ? { value: { needsProfile } } : { skipWrite: true, value: { needsProfile } };
    });
    if (outcome.needsProfile) {
      return { error: "scrivi nome e cognome", status: 403, code: "profile", email: auth.email, role };
    }
    return { ...auth, role };
  }
  const hash = deviceHash(auth.email, device);
  const outcome = await updateState((readers, profiles, requests, readerWatch) => {
    const record = readers[auth.email];
    if (!record) {
      const req = requests[auth.email];
      if (req?.status === "rejected") return { skipWrite: true, value: { ok: false, code: "rejected" } };
      const changed = applyProfile(readers, profiles, auth.email, auth.profile);
      const needsProfile = !hasProfile(readers, profiles, auth.email);
      if (!req || changed || (needsProfile && !req.needsProfile)) {
        requests[auth.email] = { status: "pending", requestedAt: req?.requestedAt || new Date().toISOString(),
          nome: profiles[auth.email]?.nome || null, cognome: profiles[auth.email]?.cognome || null };
        if (!req) readerWatch.seq = (Number(readerWatch.seq) || 0) + 1;
        return { value: { ok: false, code: needsProfile ? "profile" : "pending",
          newRequest: !req, nome: profiles[auth.email]?.nome, cognome: profiles[auth.email]?.cognome } };
      }
      return { skipWrite: true, value: { ok: false, code: needsProfile ? "profile" : "pending" } };
    }
    if (requests[auth.email]) delete requests[auth.email];
    if (record.deviceHash && record.deviceHash !== hash) {
      return { skipWrite: true, value: { ok: false, code: "device" } };
    }
    if (!record.deviceHash && !claimDevice) {
      // Controllo periodico dopo un reset: il vecchio dispositivo
      // aperto non deve ricollegarsi da solo.
      return { skipWrite: true, value: { ok: false, code: "device" } };
    }
    const claimed = !record.deviceHash;
    const profileChanged = applyProfile(readers, profiles, auth.email, auth.profile);
    const needsProfile = !hasProfile(readers, profiles, auth.email);
    const last = Date.parse(record.lastAccessAt || "");
    if (!claimed && !profileChanged && Number.isFinite(last) && Date.now() - last < 24 * 60 * 60 * 1000) {
      return { skipWrite: true, value: { ok: true, claimed: false, needsProfile } };
    }
    record.deviceHash = hash;
    record.lastAccessAt = new Date().toISOString();
    readers[auth.email] = record;
    return { value: { ok: true, claimed, needsProfile } };
  });
  if (outcome.newRequest) {
    await notifyNewRequest(auth.email, outcome.nome, outcome.cognome);
  }
  if (!outcome.ok) {
    return {
      error: outcome.code === "device"
        ? "account già collegato a un altro dispositivo"
        : outcome.code === "pending"
          ? "richiesta in attesa di autorizzazione"
          : outcome.code === "rejected"
            ? "richiesta non autorizzata"
            : outcome.code === "profile"
              ? "scrivi nome e cognome"
              : "email non autorizzata",
      status: 403,
      code: outcome.code,
      email: auth.email,
    };
  }
  if (outcome.needsProfile) {
    return { error: "scrivi nome e cognome", status: 403, code: "profile", email: auth.email, role: "reader" };
  }
  return { ...auth, role: "reader", claimed: outcome.claimed };
}

// Completamento nome/cognome per chi aveva già l'account prima di
// questa funzione: una sola volta, poi non viene più chiesto.
// Primo accesso lettore senza email di conferma: l'account viene
// creato già confermato dal server (chiave segreta, mai nel browser)
// e la richiesta compare subito al proprietario. Restano protette
// dalla conferma email le email già autorizzate come proprietario,
// collaboratore o lettore manuale: così nessuno può registrare
// l'email di un responsabile e prenderne l'accesso.
async function protectedEmail(email) {
  if (email === OWNER_EMAIL) return true;
  const sb = adminClient();
  const [{ readers }, { data: pushState }] = await Promise.all([
    readState(sb),
    sb.from("push_state").select("seen").eq("id", 7).maybeSingle(),
  ]);
  if (readers[email]) return true;
  const collaborators = Array.isArray(pushState?.seen?.collaborators)
    ? pushState.seen.collaborators : [];
  return collaborators.some((value) => cleanEmail(value) === email);
}

async function passwordState(email, password) {
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (!anon) return "unknown";
  try {
    const r = await fetch(`${URL_SB}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: anon, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (r.ok) return "confirmed";
    const body = await r.json().catch(() => ({}));
    const code = String(body.error_code || body.code || body.error || "");
    const message = String(body.msg || body.message || "");
    if (code.includes("email_not_confirmed") || /email not confirmed/i.test(message)) {
      return "unconfirmed";
    }
    return "invalid";
  } catch {
    return "unknown";
  }
}

async function recordRequest(email, nome, cognome) {
  const isNew = await updateState((readers, profiles, requests, readerWatch) => {
    if (readers[email] || requests[email]?.status === "rejected") {
      return { skipWrite: true, value: false };
    }
    const created = !requests[email];
    profiles[email] = { nome, cognome };
    requests[email] = {
      status: "pending",
      requestedAt: requests[email]?.requestedAt || new Date().toISOString(),
      nome,
      cognome,
    };
    if (created) readerWatch.seq = (Number(readerWatch.seq) || 0) + 1;
    return { value: created };
  });
  if (isNew) await notifyNewRequest(email, nome, cognome);
}

export async function signUpReader(rawNome, rawCognome, rawEmail, rawPassword) {
  const nome = cleanName(rawNome);
  const cognome = cleanName(rawCognome);
  const email = cleanEmail(rawEmail);
  const password = String(rawPassword || "");
  if (!validName(nome)) return { error: "Inserisci il nome.", status: 400 };
  if (!validName(cognome)) return { error: "Inserisci il cognome.", status: 400 };
  if (!validEmail(email)) return { error: "Scrivi un’email valida.", status: 400 };
  if (password.length < 6 || password.length > 72) {
    return { error: "Scegli una password di almeno 6 caratteri.", status: 400 };
  }

  const state = await passwordState(email, password);
  if (state === "confirmed") {
    if (!(await protectedEmail(email))) await recordRequest(email, nome, cognome);
    return { ok: true, email, existing: true };
  }
  if (await protectedEmail(email)) {
    return { ok: true, email, needsConfirmation: true };
  }

  const sb = adminClient();
  if (state === "unconfirmed") {
    // Account creato prima di questa modifica e mai confermato:
    // la password appena scritta è corretta, quindi si conferma
    // dal server senza rimandare l'email.
    let user = null;
    for (let page = 1; page <= 20 && !user; page += 1) {
      const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      user = (data?.users || []).find((value) => cleanEmail(value.email) === email) || null;
      if (!data?.users?.length || data.users.length < 1000) break;
    }
    if (!user) return { error: "Primo accesso non riuscito: riprova tra poco.", status: 500 };
    const { error } = await sb.auth.admin.updateUserById(user.id, {
      email_confirm: true,
      user_metadata: { ...(user.user_metadata || {}), nome, cognome },
    });
    if (error) throw error;
  } else {
    const { error } = await sb.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { nome, cognome },
    });
    if (error) {
      const code = String(error.code || "");
      if (code.includes("email_exists") || code.includes("user_already_exists")
        || /already.*registered|already.*exists/i.test(String(error.message || ""))) {
        return {
          error: "Hai già un account: torna ad Accedi e usa la tua password.",
          status: 409,
          code: "exists",
        };
      }
      throw error;
    }
  }
  await recordRequest(email, nome, cognome);
  return { ok: true, email };
}

export async function saveOwnProfile(req, deviceId, rawNome, rawCognome) {
  const nome = cleanName(rawNome);
  const cognome = cleanName(rawCognome);
  if (!validName(nome)) return { error: "Inserisci il nome.", status: 400 };
  if (!validName(cognome)) return { error: "Inserisci il cognome.", status: 400 };
  const auth = await requireUser(req);
  if (auth.error) return auth;
  const collaborator = await isCollaborator(auth.email, auth.token);
  const device = String(deviceId || "").trim();
  const hash = /^[A-Za-z0-9_-]{16,128}$/.test(device) ? deviceHash(auth.email, device) : null;
  const result = await updateState((readers, profiles, requests, readerWatch) => {
    if (!collaborator) {
      const record = readers[auth.email];
      if (!record) {
        if (requests[auth.email]?.status === "rejected") {
          return { skipWrite: true, value: { error: "Richiesta non autorizzata.", status: 403, code: "rejected", email: auth.email } };
        }
        const newRequest = !requests[auth.email];
        profiles[auth.email] = { nome, cognome };
        requests[auth.email] = { status: "pending", requestedAt: requests[auth.email]?.requestedAt || new Date().toISOString(), nome, cognome };
        if (newRequest) readerWatch.seq = (Number(readerWatch.seq) || 0) + 1;
        return { value: { ok: true, email: auth.email, role: "pending", newRequest } };
      }
      if (!hash || (record.deviceHash && record.deviceHash !== hash)) {
        return { skipWrite: true, value: { error: "account già collegato a un altro dispositivo", status: 403, code: "device", email: auth.email } };
      }
      if (!record.deviceHash) record.deviceHash = hash;
      record.lastAccessAt = new Date().toISOString();
      readers[auth.email] = record;
    }
    applyProfile(readers, profiles, auth.email, { nome, cognome });
    return { value: { ok: true, email: auth.email, role: auth.isOwner ? "owner" : collaborator ? "collaborator" : "reader" } };
  });
  if (result.newRequest) await notifyNewRequest(auth.email, nome, cognome);
  return result;
}

export async function listReaders() {
  const sb = adminClient();
  const { readers, profiles } = await readState(sb);
  return Object.entries(readers)
    .map(([email, record]) => ({
      email,
      nome: cleanName(profiles[email]?.nome || record?.nome) || null,
      cognome: cleanName(profiles[email]?.cognome || record?.cognome) || null,
      deviceRegistered: Boolean(record?.deviceHash),
      authorizedAt: record?.authorizedAt || null,
      lastAccessAt: record?.lastAccessAt || null,
    }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

// Elenco unico "Membri autorizzati" (anteprima approvata da Ezio,
// 2026-12-31): lettori autorizzati + collaboratori + proprietario.
// Nella lista si vedono solo nome e cognome; i collaboratori (e il
// proprietario) hanno lo scudo dorato accanto al nome. Email e
// pulsanti stanno nella scheda del singolo membro.
export function mergeMembers(readers, collaboratorEmails, profiles = {}) {
  const byEmail = new Map();
  for (const reader of readers || []) {
    const email = cleanEmail(reader?.email);
    if (!email) continue;
    byEmail.set(email, {
      email,
      nome: cleanName(profiles[email]?.nome || reader.nome) || null,
      cognome: cleanName(profiles[email]?.cognome || reader.cognome) || null,
      role: "reader",
      deviceRegistered: Boolean(reader.deviceRegistered),
    });
  }
  for (const value of collaboratorEmails || []) {
    const email = cleanEmail(value);
    if (!email) continue;
    const cur = byEmail.get(email);
    byEmail.set(email, {
      email,
      nome: cleanName(profiles[email]?.nome || cur?.nome) || null,
      cognome: cleanName(profiles[email]?.cognome || cur?.cognome) || null,
      // Collaboratori e proprietario entrano da più dispositivi:
      // niente legame a un solo dispositivo, niente reset.
      role: email === OWNER_EMAIL ? "owner" : "collaborator",
      deviceRegistered: false,
    });
  }
  if (!byEmail.has(OWNER_EMAIL)) {
    byEmail.set(OWNER_EMAIL, {
      email: OWNER_EMAIL,
      nome: cleanName(profiles[OWNER_EMAIL]?.nome) || null,
      cognome: cleanName(profiles[OWNER_EMAIL]?.cognome) || null,
      role: "owner",
      deviceRegistered: false,
    });
  }
  const display = (m) => [m.nome, m.cognome].filter(Boolean).join(" ") || m.email;
  return [...byEmail.values()].sort((a, b) => display(a).localeCompare(display(b), "it"));
}

export async function listMembers(auth) {
  const sb = adminClient();
  const [{ readers, profiles }, { data: pushState }] = await Promise.all([
    readState(sb),
    sb.from("push_state").select("seen").eq("id", 7).maybeSingle(),
  ]);
  const readerList = Object.entries(readers).map(([email, record]) => ({
    email,
    nome: cleanName(profiles[email]?.nome || record?.nome) || null,
    cognome: cleanName(profiles[email]?.cognome || record?.cognome) || null,
    deviceRegistered: Boolean(record?.deviceHash),
  }));
  const profileMap = {};
  for (const [email, p] of Object.entries(profiles)) {
    if (validName(p?.nome) && validName(p?.cognome)) {
      profileMap[email] = { nome: cleanName(p.nome), cognome: cleanName(p.cognome) };
    }
  }
  // Elenco collaboratori: con la sessione del proprietario
  // admin_users restituisce tutte le righe (fonte autorevole, un
  // collaboratore revocato sparisce subito); con la sessione di un
  // collaboratore restituisce solo la sua riga, quindi si unisce
  // l'elenco sincronizzato nel registro push (id=7), aggiornato dal
  // proprietario a ogni apertura delle Impostazioni e a ogni revoca.
  let collaboratorEmails = Array.isArray(pushState?.seen?.collaborators)
    ? pushState.seen.collaborators : [];
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (auth?.token && anon) {
    try {
      const r = await fetch(`${URL_SB}/rest/v1/admin_users?select=email`, {
        headers: { apikey: anon, Authorization: `Bearer ${auth.token}` },
      });
      if (r.ok) {
        const rows = await r.json().catch(() => []);
        const fromAdmin = (Array.isArray(rows) ? rows : []).map((row) => row.email).filter(Boolean);
        collaboratorEmails = auth.isOwner ? fromAdmin : [...collaboratorEmails, ...fromAdmin];
      }
    } catch { /* resta l'elenco sincronizzato nel registro push */ }
  }
  return mergeMembers(readerList, [...collaboratorEmails, OWNER_EMAIL], profileMap);
}

// Profili nome/cognome per l'elenco collaboratori del proprietario.
export async function listProfiles() {
  const sb = adminClient();
  const { profiles } = await readState(sb);
  const out = {};
  for (const [email, p] of Object.entries(profiles)) {
    if (validName(p?.nome) && validName(p?.cognome)) {
      out[email] = { nome: cleanName(p.nome), cognome: cleanName(p.cognome) };
    }
  }
  return out;
}

export async function listRequests() {
  const sb = adminClient();
  const { requests, profiles } = await readState(sb);
  return Object.entries(requests).map(([email, q]) => ({
    email, status: q?.status === "rejected" ? "rejected" : "pending",
    nome: cleanName(profiles[email]?.nome || q?.nome) || null,
    cognome: cleanName(profiles[email]?.cognome || q?.cognome) || null,
    requestedAt: q?.requestedAt || null,
  })).sort((a,b)=>String(a.requestedAt||"").localeCompare(String(b.requestedAt||"")));
}
async function sendAccessEmail(email) {
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (!anon) return false;
  try {
    const r = await fetch(`${URL_SB}/auth/v1/otp`, { method:"POST",
      headers:{ apikey: anon, "Content-Type":"application/json" },
      body: JSON.stringify({ email, create_user:false, options:{ email_redirect_to:"https://adi-massafra.vercel.app/" } }) });
    return r.ok;
  } catch { return false; }
}
export async function approveReader(rawEmail, token) {
  const email = cleanEmail(rawEmail);
  if (!validEmail(email)) return { error:"Scrivi un’email valida.", status:400 };
  if (await isCollaborator(email, token)) return { error:"Questa email è già proprietario o collaboratore.", status:409 };
  const result = await updateState((readers, profiles, requests) => {
    const q = requests[email];
    if (!q && !readers[email]) return { skipWrite:true, value:{ error:"Richiesta non trovata.", status:404 } };
    if (q?.nome && q?.cognome) profiles[email] = { nome:q.nome, cognome:q.cognome };
    if (!readers[email]) readers[email] = { deviceHash:null, authorizedAt:new Date().toISOString(), lastAccessAt:null,
      nome:profiles[email]?.nome||null, cognome:profiles[email]?.cognome||null };
    delete requests[email];
    return { value:{ ok:true, email } };
  });
  if (result.error) return result;
  return { ...result, emailSent: await sendAccessEmail(email) };
}
export async function rejectReader(rawEmail) {
  const email = cleanEmail(rawEmail);
  return updateState((readers, profiles, requests) => {
    if (!requests[email]) return { skipWrite:true, value:{ error:"Richiesta non trovata.", status:404 } };
    requests[email] = { ...requests[email], status:"rejected", rejectedAt:new Date().toISOString() };
    return { value:{ ok:true, email } };
  });
}
export async function addReader(rawEmail, token) {
  const email = cleanEmail(rawEmail);
  if (!validEmail(email)) return { error: "Scrivi un’email valida.", status: 400 };
  if (await isCollaborator(email, token)) {
    return { error: "Questa email è già proprietario o collaboratore: entra già nell’app.", status: 409 };
  }
  return updateReaders((readers) => {
    if (readers[email]) return { skipWrite: true, value: { error: "Questa email è già autorizzata come membro.", status: 409 } };
    readers[email] = { deviceHash: null, authorizedAt: new Date().toISOString(), lastAccessAt: null };
    return { value: { ok: true, email } };
  });
}

export async function resetReaderDevice(rawEmail) {
  const email = cleanEmail(rawEmail);
  // Proprietario e collaboratori entrano da più dispositivi: il
  // reset vale solo per i membri lettori (un solo dispositivo).
  if (email === OWNER_EMAIL) return { error: "Il proprietario non si può resettare.", status: 409 };
  return updateReaders((readers) => {
    if (!readers[email]) return { skipWrite: true, value: { error: "Membro non trovato.", status: 404 } };
    readers[email].deviceHash = null;
    return { value: { ok: true, email } };
  });
}

export async function removeReader(rawEmail) {
  const email = cleanEmail(rawEmail);
  if (email === OWNER_EMAIL) return { error: "Il proprietario non si può rimuovere.", status: 409 };
  return updateReaders((readers, profiles, requests) => {
    if (!readers[email]) return { skipWrite: true, value: { error: "Membro non trovato.", status: 404 } };
    delete readers[email];
    delete profiles[email];
    delete requests[email];
    return { value: { ok: true, email } };
  });
}

// Segnale anonimo per Muse: cambia solo a ogni nuova richiesta.
// Non espone nomi, email, numero o orario delle richieste.
export async function readerWatchFingerprint() {
  const sb = adminClient();
  const { readerWatch } = await readState(sb);
  const seq = Number(readerWatch?.seq) || 0;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "adi-massafra";
  return createHmac("sha256", key).update(`adi-reader-watch:${seq}`).digest("hex");
}
