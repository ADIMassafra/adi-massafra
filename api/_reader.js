import { createHash, createHmac } from "crypto";
import { adminClient, listPushDevices, removePushForDevice, removePushForEmail, resetAllPushExceptOwner, sendToOwnerAndCollaborators, setPushRoleForEmail } from "./_push.js";

export const OWNER_EMAIL = "ezio91282@gmail.com";
const URL_SB = "https://ommmagmgxamnaitfvttl.supabase.co";
// id=6: gli altri id di push_state sono già usati (1 novità push,
// 2 override contenuti, 3 iscrizioni di riserva, 4 annullamenti,
// 5 lucchetto controllo). Condividere un id farebbe cancellare
// i lettori dalle iscrizioni e viceversa.
const STATE_ID = 6;
export const DEVICE_RESET_VERSION = "2027-01-01-2128";

const cleanEmail = (value) => String(value || "").trim().toLowerCase();
export const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail(value));

// ---------------------------------------------------------------------
// Gerarchia approvata (2026-12-31), solo app esterna:
//   Ezio Pignatelli (owner) > Pastore > Collaboratori > Membri.
// Il ruolo Pastore/Collaboratore assegnato dalla scheda membro sta
// sul server in Supabase, nello stato lettori (push_state id=6,
// campo "roles"), così sopravvive a riaperture e aggiornamenti
// dell'app senza SQL da eseguire a mano. I collaboratori storici
// stanno anche in admin_users (e nel registro push): valgono finché
// non vengono rimossi o retrocessi dalla scheda, momento in cui
// l'email finisce in "revokedAdmins" e la vecchia riga admin_users
// non la fa più rientrare come collaboratore.
// ---------------------------------------------------------------------
export const OWNER_NAME = { nome: "Ezio", cognome: "Pignatelli" };
export const memberRank = (role) =>
  role === "owner" ? 4 : role === "pastor" ? 3 : role === "collaborator" ? 2 : role === "reader" ? 1 : 0;

// Ruolo da responsabile effettivo (owner/pastor/collaborator) o null
// se la persona è un semplice membro o non è autorizzata.
export function effectiveAdminRole(email, { roles = {}, revokedAdmins = [], legacyCollaborators = [] } = {}) {
  const clean = cleanEmail(email);
  if (!clean) return null;
  if (clean === OWNER_EMAIL) return "owner";
  if (roles[clean] === "pastor" || roles[clean] === "collaborator") return roles[clean];
  if ((revokedAdmins || []).map(cleanEmail).includes(clean)) return null;
  if ((legacyCollaborators || []).map(cleanEmail).includes(clean)) return "collaborator";
  return null;
}

// Chi può assegnare/togliere un ruolo dalla scheda membro.
// - Pastore: solo Ezio, mai su se stesso.
// - Collaboratore: Ezio e il Pastore. A un Pastore non si toglie il
//   Collaboratore (lo è in automatico): prima si toglie il Pastore,
//   e resta Collaboratore.
// - I collaboratori non vedono né possono usare pulsanti di ruolo.
export function canSetRole(actorRole, targetRole, role, enabled) {
  if (!targetRole || targetRole === "owner") return false;
  if (role === "pastor") return actorRole === "owner";
  if (role === "collaborator") {
    if (actorRole !== "owner" && actorRole !== "pastor") return false;
    if (!enabled && targetRole === "pastor") return false;
    return true;
  }
  return false;
}

// Rimozione completa (Rimuovi): solo chi sta sopra nella gerarchia.
// Ezio rimuove tutti; il Pastore collaboratori e membri (non Ezio,
// non un altro Pastore); i collaboratori solo i membri. Ezio non si
// rimuove mai, e nessuno rimuove se stesso.
export function canRemoveMember(actorRole, targetRole) {
  if (!targetRole || targetRole === "owner") return false;
  return memberRank(actorRole) > memberRank(targetRole) && memberRank(actorRole) >= 2;
}

// Reset dispositivo: solo membri semplici (un solo dispositivo),
// gestiti da Ezio, Pastore o collaboratori. Pastore e
// collaboratori entrano da più dispositivi e non si resettano;
// Ezio non si resetta mai.
export function canResetDevice(actorRole, targetRole) {
  return targetRole === "reader" && memberRank(actorRole) >= 2;
}

// Rimozione di un singolo dispositivo collegato: stessa gerarchia
// della rimozione persona. Ezio vede i suoi dispositivi ma nessuno
// (nemmeno lui dalla scheda) li rimuove; il Pastore rimuove i
// dispositivi di collaboratori e membri, i collaboratori solo
// quelli dei membri.
export function canRemoveDevice(actorRole, targetRole) {
  if (!targetRole || targetRole === "owner") return false;
  return memberRank(actorRole) > memberRank(targetRole) && memberRank(actorRole) >= 2;
}

// Nome leggibile del dispositivo dal browser, senza ultimo accesso:
// es. "Telefono Android (SM-S918B)", "iPhone", "Tablet iPad",
// "Computer Windows". Il modello Android a volte è generico (K):
// in quel caso resta solo il tipo.
export function deviceLabelFromUserAgent(userAgent) {
  const ua = String(userAgent || "");
  if (/iPad/i.test(ua)) return { label: "Tablet iPad", kind: "tablet" };
  if (/iPhone/i.test(ua)) return { label: "iPhone", kind: "phone" };
  if (/Android/i.test(ua)) {
    const tablet = /Tablet/i.test(ua) || !/Mobile/i.test(ua);
    const model = (ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/i)?.[1] || "").trim();
    const useful = model && !/^(K|wv|Mobile)$/i.test(model) ? ` (${model.slice(0, 40)})` : "";
    return tablet
      ? { label: `Tablet Android${useful}`, kind: "tablet" }
      : { label: `Telefono Android${useful}`, kind: "phone" };
  }
  if (/CrOS/i.test(ua)) return { label: "Computer Chromebook", kind: "computer" };
  if (/Windows/i.test(ua)) return { label: "Computer Windows", kind: "computer" };
  if (/Macintosh|Mac OS/i.test(ua)) return { label: "Computer Mac", kind: "computer" };
  if (/Linux/i.test(ua)) return { label: "Computer Linux", kind: "computer" };
  return { label: "Dispositivo collegato", kind: "phone" };
}
export const cleanDeviceLabel = (value) => {
  const label = String(value || "").replace(/\s+/g, " ").trim().slice(0, 80);
  return label || null;
};
const cleanDeviceKind = (value, label) =>
  ["phone", "tablet", "computer"].includes(value) ? value
    : /tablet|iPad/i.test(label || "") ? "tablet"
    : /computer/i.test(label || "") ? "computer" : "phone";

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

// Collaboratori storici: admin_users (con la sessione di chi chiama:
// Ezio vede tutto l'elenco, un collaboratore solo la propria riga,
// un membro niente) più l'elenco sincronizzato nel registro push
// (id=7). La chiave server non può leggere admin_users in questo
// progetto, per questo si interroga con la sessione dell'utente.
async function legacyCollaboratorEmails(token) {
  const emails = new Set();
  const sb = adminClient();
  const { data: pushState } = await sb.from("push_state").select("seen").eq("id", 7).maybeSingle();
  const synced = Array.isArray(pushState?.seen?.collaborators) ? pushState.seen.collaborators : [];
  for (const value of synced) { const e = cleanEmail(value); if (e) emails.add(e); }
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (token && anon) {
    try {
      const r = await fetch(`${URL_SB}/rest/v1/admin_users?select=email`, {
        headers: { apikey: anon, Authorization: `Bearer ${token}` },
      });
      if (r.ok) {
        const rows = await r.json().catch(() => []);
        for (const row of Array.isArray(rows) ? rows : []) {
          const e = cleanEmail(row?.email);
          if (e) emails.add(e);
        }
      }
    } catch { /* resta l'elenco sincronizzato nel registro push */ }
  }
  return [...emails];
}

// Ruolo effettivo di chi chiama (owner/pastor/collaborator/reader),
// deciso dal server: è questo che autorizza le azioni, non i
// pulsanti mostrati nell'interfaccia.
export async function actorRole(auth) {
  if (!auth?.email) return null;
  if (auth.isOwner || auth.email === OWNER_EMAIL) return "owner";
  const sb = adminClient();
  const [{ roles, revokedAdmins }, legacy] = await Promise.all([
    readState(sb),
    legacyCollaboratorEmails(auth.token),
  ]);
  return effectiveAdminRole(auth.email, { roles, revokedAdmins, legacyCollaborators: legacy }) || "reader";
}

export async function isCollaborator(email, token) {
  const clean = cleanEmail(email);
  if (clean === OWNER_EMAIL) return true;
  const sb = adminClient();
  const [{ roles, revokedAdmins }, legacy] = await Promise.all([
    readState(sb),
    legacyCollaboratorEmails(token),
  ]);
  return Boolean(effectiveAdminRole(clean, { roles, revokedAdmins, legacyCollaborators: legacy }));
}

async function readState(sb) {
  const { data, error } = await sb.from("push_state").select("seen,aggiornato_il").eq("id", STATE_ID).maybeSingle();
  if (error) throw error;
  const readers = data?.seen?.readers && typeof data.seen.readers === "object" ? data.seen.readers : {};
  const profiles = data?.seen?.profiles && typeof data.seen.profiles === "object" ? data.seen.profiles : {};
  const requests = data?.seen?.requests && typeof data.seen.requests === "object" ? data.seen.requests : {};
  const readerWatch = data?.seen?.readerWatch && typeof data.seen.readerWatch === "object" ? data.seen.readerWatch : {};
  const roles = data?.seen?.roles && typeof data.seen.roles === "object" ? data.seen.roles : {};
  const revokedAdmins = Array.isArray(data?.seen?.revokedAdmins)
    ? data.seen.revokedAdmins.map(cleanEmail).filter(Boolean) : [];
  const devices = data?.seen?.devices && typeof data.seen.devices === "object" ? data.seen.devices : {};
  const blockedDevices = data?.seen?.blockedDevices && typeof data.seen.blockedDevices === "object"
    ? data.seen.blockedDevices : {};
  return { readers, profiles, requests, readerWatch, roles, revokedAdmins, devices, blockedDevices, deviceResetVersion: data?.seen?.deviceResetVersion || null, seen: data?.seen || {}, updatedAt: data?.aggiornato_il || null, exists: Boolean(data) };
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
    const roleState = {
      roles: structuredClone(state.roles || {}),
      revokedAdmins: [...(state.revokedAdmins || [])],
    };
    const meta = { deviceResetVersion: state.deviceResetVersion || null,
      devices: structuredClone(state.devices || {}),
      blockedDevices: structuredClone(state.blockedDevices || {}) };
    const result = mutator(readers, profiles, requests, readerWatch, roleState, meta);
    if (result?.skipWrite) return result.value;
    const now = new Date(Date.now() + attempt + 1).toISOString();
    if (!state.exists) {
      const { error } = await sb.from("push_state").insert({ id: STATE_ID, seen: { ...state.seen, readers, profiles, requests, readerWatch, roles: roleState.roles, revokedAdmins: roleState.revokedAdmins, devices: meta.devices, blockedDevices: meta.blockedDevices, deviceResetVersion: meta.deviceResetVersion }, aggiornato_il: now });
      if (!error) return result?.value;
      if (error.code !== "23505") throw error;
      continue;
    }
    const { data, error } = await sb.from("push_state")
      .update({ seen: { ...state.seen, readers, profiles, requests, readerWatch, roles: roleState.roles, revokedAdmins: roleState.revokedAdmins, devices: meta.devices, blockedDevices: meta.blockedDevices, deviceResetVersion: meta.deviceResetVersion }, aggiornato_il: now })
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

// Registro dispositivi collegati (scheda membro): per ogni email
// impronta -> {label, kind}. Niente ultimo accesso salvato/mostrato.
// Un dispositivo rimosso finisce in blockedDevices: quel browser
// non rientra e non si ricollega da solo; un dispositivo nuovo sì.
function registerDevice(meta, email, hash, info) {
  if (!meta.devices[email] || typeof meta.devices[email] !== "object") meta.devices[email] = {};
  const cur = meta.devices[email][hash];
  const next = { label: info.label, kind: info.kind };
  if (cur?.label === next.label && cur?.kind === next.kind) return false;
  meta.devices[email][hash] = next;
  return true;
}
const isBlockedDevice = (meta, email, hash) =>
  Array.isArray(meta.blockedDevices?.[email]) && meta.blockedDevices[email].includes(hash);
function blockDevice(meta, email, hash) {
  if (!Array.isArray(meta.blockedDevices[email])) meta.blockedDevices[email] = [];
  if (!meta.blockedDevices[email].includes(hash)) meta.blockedDevices[email].push(hash);
  if (meta.devices[email]) delete meta.devices[email][hash];
}
export function publicDevices(devicesForEmail) {
  return Object.entries(devicesForEmail || {})
    .filter(([hash]) => /^[a-f0-9]{64}$/.test(hash))
    .map(([hash, info]) => ({
      id: hash,
      label: cleanDeviceLabel(info?.label) || "Dispositivo collegato",
      kind: cleanDeviceKind(info?.kind, info?.label),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "it"));
}

// Reset una tantum di tutti i dispositivi tranne quelli di Ezio
// (2027-01-01): legami dispositivo dei membri azzerati e push di
// tutti gli altri cancellate. Membri, ruoli e richieste restano;
// al prossimo accesso ogni membro ricollega il suo dispositivo e
// le push si riattivano riaprendo l'app. Ezio non ha legame a un
// solo dispositivo e le sue push owner restano intatte.
export async function resetAllDevicesExceptOwner() {
  const sb = adminClient();
  const state = await readState(sb);
  if (state.deviceResetVersion === DEVICE_RESET_VERSION) {
    return { alreadyDone: true, readerDevicesReset: 0, pushRemoved: 0, pushKeptOwner: 0 };
  }
  const push = await resetAllPushExceptOwner();
  const readerDevicesReset = await updateState((readers, profiles, requests, readerWatch, roleState, meta) => {
    if (meta.deviceResetVersion === DEVICE_RESET_VERSION) return { skipWrite: true, value: 0 };
    let count = 0;
    for (const [email, record] of Object.entries(readers)) {
      if (email === OWNER_EMAIL) continue;
      if (record?.deviceHash) { record.deviceHash = null; readers[email] = record; count += 1; }
    }
    for (const email of Object.keys(meta.devices)) {
      if (email !== OWNER_EMAIL) delete meta.devices[email];
    }
    meta.deviceResetVersion = DEVICE_RESET_VERSION;
    return { value: count };
  });
  return { alreadyDone: false, readerDevicesReset, pushRemoved: push.removed, pushKeptOwner: push.keptOwner };
}

export async function checkReaderAccess(req, deviceId, claimDevice = false, deviceLabel = null) {
  const auth = await requireUser(req);
  if (auth.error) return auth;
  await resetAllDevicesExceptOwner().catch((e) => console.error("reset dispositivi:", e?.message || e));
  const device = String(deviceId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(device)) {
    return { error: "dispositivo non riconosciuto", status: 400, code: "device" };
  }
  const hash = deviceHash(auth.email, device);
  const info = cleanDeviceLabel(deviceLabel)
    ? { label: cleanDeviceLabel(deviceLabel), kind: cleanDeviceKind(null, deviceLabel) }
    : deviceLabelFromUserAgent(req.headers["user-agent"]);
  const adminRole = await actorRole(auth);
  if (adminRole === "owner" || adminRole === "pastor" || adminRole === "collaborator") {
    const role = adminRole;
    const outcome = await updateState((readers, profiles, requests, readerWatch, roleState, meta) => {
      if (role !== "owner" && isBlockedDevice(meta, auth.email, hash)) {
        return { skipWrite: true, value: { blocked: true, needsProfile: false } };
      }
      let changed = applyProfile(readers, profiles, auth.email, auth.profile);
      changed = registerDevice(meta, auth.email, hash, info) || changed;
      const needsProfile = !auth.isOwner && !hasProfile(readers, profiles, auth.email);
      return changed ? { value: { needsProfile } } : { skipWrite: true, value: { needsProfile } };
    });
    if (outcome.blocked) {
      return { error: "questo dispositivo è stato rimosso", status: 403, code: "device", email: auth.email, role };
    }
    if (outcome.needsProfile) {
      return { error: "scrivi nome e cognome", status: 403, code: "profile", email: auth.email, role };
    }
    return { ...auth, role };
  }
  const outcome = await updateState((readers, profiles, requests, readerWatch, roleState, meta) => {
    const record = readers[auth.email];
    if (record && isBlockedDevice(meta, auth.email, hash)) {
      return { skipWrite: true, value: { ok: false, code: "device" } };
    }
    if (!record && roleState.revokedAdmins.includes(auth.email)) {
      // Rimosso dalla scheda membro: niente accesso e nessuna nuova
      // richiesta automatica riaprendo l'app. Rientra solo se Ezio
      // o il Pastore lo riassegnano o lo riautorizzano a mano.
      return { skipWrite: true, value: { ok: false, code: "rejected" } };
    }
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
    const deviceChanged = registerDevice(meta, auth.email, hash, info);
    const needsProfile = !hasProfile(readers, profiles, auth.email);
    const last = Date.parse(record.lastAccessAt || "");
    if (!claimed && !profileChanged && !deviceChanged && Number.isFinite(last) && Date.now() - last < 24 * 60 * 60 * 1000) {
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
  const [{ readers, roles, revokedAdmins }, { data: pushState }] = await Promise.all([
    readState(sb),
    sb.from("push_state").select("seen").eq("id", 7).maybeSingle(),
  ]);
  if (readers[email] || roles[email] || revokedAdmins.includes(email)) return true;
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

export async function saveOwnProfile(req, deviceId, rawNome, rawCognome, deviceLabel = null) {
  const nome = cleanName(rawNome);
  const cognome = cleanName(rawCognome);
  if (!validName(nome)) return { error: "Inserisci il nome.", status: 400 };
  if (!validName(cognome)) return { error: "Inserisci il cognome.", status: 400 };
  const auth = await requireUser(req);
  if (auth.error) return auth;
  const ownRole = await actorRole(auth);
  const collaborator = ownRole === "owner" || ownRole === "pastor" || ownRole === "collaborator";
  const device = String(deviceId || "").trim();
  const hash = /^[A-Za-z0-9_-]{16,128}$/.test(device) ? deviceHash(auth.email, device) : null;
  const info = cleanDeviceLabel(deviceLabel)
    ? { label: cleanDeviceLabel(deviceLabel), kind: cleanDeviceKind(null, deviceLabel) }
    : deviceLabelFromUserAgent(req.headers["user-agent"]);
  const result = await updateState((readers, profiles, requests, readerWatch, roleState, meta) => {
    if (hash && ownRole !== "owner" && isBlockedDevice(meta, auth.email, hash)) {
      return { skipWrite: true, value: { error: "questo dispositivo è stato rimosso", status: 403, code: "device", email: auth.email } };
    }
    if (!collaborator) {
      const record = readers[auth.email];
      if (!record && roleState.revokedAdmins.includes(auth.email)) {
        return { skipWrite: true, value: { error: "Richiesta non autorizzata.", status: 403, code: "rejected", email: auth.email } };
      }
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
      if (hash) registerDevice(meta, auth.email, hash, info);
      record.lastAccessAt = new Date().toISOString();
      readers[auth.email] = record;
    } else if (hash) {
      registerDevice(meta, auth.email, hash, info);
    }
    applyProfile(readers, profiles, auth.email, { nome, cognome });
    return { value: { ok: true, email: auth.email, role: collaborator ? ownRole : "reader" } };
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

// Elenco unico "Membri autorizzati": membri + collaboratori +
// Pastore + Ezio. Nella lista si vedono solo nome e cognome:
// camicia e cravatta oro accanto al Pastore, scudo dorato accanto ai collaboratori,
// nessuna icona per i membri e nessuna etichetta accanto a Ezio
// Pignatelli. Email e pulsanti stanno nella scheda del membro.
export function mergeMembers(readers, collaboratorEmails, profiles = {}, roles = {}, revokedAdmins = [], devicesByEmail = {}) {
  const revoked = new Set((revokedAdmins || []).map(cleanEmail));
  const byEmail = new Map();
  const put = (email, role, deviceRegistered, fallback = {}) => {
    const cur = byEmail.get(email);
    byEmail.set(email, {
      email,
      nome: cleanName(profiles[email]?.nome || cur?.nome || fallback.nome) || null,
      cognome: cleanName(profiles[email]?.cognome || cur?.cognome || fallback.cognome) || null,
      role,
      deviceRegistered,
      devices: publicDevices(devicesByEmail[email]),
    });
  };
  for (const reader of readers || []) {
    const email = cleanEmail(reader?.email);
    if (!email || email === OWNER_EMAIL) continue;
    put(email, "reader", Boolean(reader.deviceRegistered), reader);
  }
  for (const value of collaboratorEmails || []) {
    const email = cleanEmail(value);
    if (!email || email === OWNER_EMAIL) continue;
    // Rimosso o retrocesso dalla scheda: la vecchia riga
    // admin_users/registro push non lo rimette tra i collaboratori.
    // Se è rimasto membro (retrocessione) resta nell'elenco come
    // membro; se è stato rimosso del tutto sparisce.
    if (revoked.has(email) && !roles[email]) continue;
    // Pastore e collaboratori entrano da più dispositivi: niente
    // legame a un solo dispositivo, niente reset.
    put(email, roles[email] === "pastor" ? "pastor" : "collaborator", false);
  }
  for (const [value, role] of Object.entries(roles || {})) {
    const email = cleanEmail(value);
    if (!email || email === OWNER_EMAIL) continue;
    if (role !== "pastor" && role !== "collaborator") continue;
    put(email, role, false);
  }
  // Ezio c'è sempre, con nome e cognome e senza etichetta.
  byEmail.set(OWNER_EMAIL, {
    email: OWNER_EMAIL,
    nome: OWNER_NAME.nome,
    cognome: OWNER_NAME.cognome,
    role: "owner",
    deviceRegistered: false,
    devices: publicDevices(devicesByEmail[OWNER_EMAIL]),
  });
  const display = (m) => [m.nome, m.cognome].filter(Boolean).join(" ") || m.email;
  return [...byEmail.values()].sort((a, b) => display(a).localeCompare(display(b), "it"));
}

export async function listMembers(auth) {
  const sb = adminClient();
  const [{ readers, profiles, roles, revokedAdmins, devices, blockedDevices }, legacy, pushDevices] = await Promise.all([
    readState(sb),
    legacyCollaboratorEmails(auth?.token),
    listPushDevices().catch(() => []),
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
  // Dispositivi: registro dedicato + quelli già noti dalle push
  // (collegati prima di questa funzione) + unico dispositivo del
  // membro. I rimossi/bloccati non ricompaiono. Niente ultimo accesso.
  const devicesByEmail = structuredClone(devices || {});
  const addDevice = (email, hash, info) => {
    if (!email || !/^[a-f0-9]{64}$/.test(hash || "")) return;
    if (Array.isArray(blockedDevices?.[email]) && blockedDevices[email].includes(hash)) return;
    if (!devicesByEmail[email]) devicesByEmail[email] = {};
    if (!devicesByEmail[email][hash]) devicesByEmail[email][hash] = info;
  };
  for (const d of pushDevices) addDevice(d.email, d.deviceHash, deviceLabelFromUserAgent(d.userAgent));
  for (const [email, record] of Object.entries(readers)) {
    if (record?.deviceHash) addDevice(email, record.deviceHash, { label: "Dispositivo collegato", kind: "phone" });
  }
  // Membro semplice: un solo dispositivo, quello collegato.
  for (const [email, record] of Object.entries(readers)) {
    const role = roles[email] || (legacy.includes(email) && !revokedAdmins.includes(email) ? "collaborator" : null);
    if (role !== "pastor" && role !== "collaborator" && email !== OWNER_EMAIL) {
      devicesByEmail[email] = record?.deviceHash && devicesByEmail[email]?.[record.deviceHash]
        ? { [record.deviceHash]: devicesByEmail[email][record.deviceHash] } : {};
    }
  }
  return mergeMembers(readerList, legacy, profileMap, roles, revokedAdmins, devicesByEmail);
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
  if (await isCollaborator(email, token)) return { error:"Questa email è già Pastore o collaboratore.", status:409 };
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
    return { error: "Questa email è già Pastore o collaboratore: entra già nell’app.", status: 409 };
  }
  return updateReaders((readers) => {
    if (readers[email]) return { skipWrite: true, value: { error: "Questa email è già autorizzata come membro.", status: 409 } };
    readers[email] = { deviceHash: null, authorizedAt: new Date().toISOString(), lastAccessAt: null };
    return { value: { ok: true, email } };
  });
}

export async function resetReaderDevice(rawEmail) {
  const email = cleanEmail(rawEmail);
  // Ezio, Pastore e collaboratori entrano da più dispositivi: il
  // reset vale solo per i membri (un solo dispositivo).
  if (email === OWNER_EMAIL) return { error: "Ezio Pignatelli non si può resettare.", status: 409 };
  return updateReaders((readers, profiles, requests, readerWatch, roleState, meta) => {
    if (!readers[email]) return { skipWrite: true, value: { error: "Membro non trovato.", status: 404 } };
    if (readers[email].deviceHash) blockDevice(meta, email, readers[email].deviceHash);
    readers[email].deviceHash = null;
    delete meta.devices[email];
    return { value: { ok: true, email } };
  });
}

// Rimozione di un singolo dispositivo dalla scheda, con gerarchia
// server: quel browser viene bloccato e le sue push cancellate,
// gli altri dispositivi della persona restano collegati.
export async function removeMemberDevice(auth, rawEmail, rawDeviceId) {
  const email = cleanEmail(rawEmail);
  const hash = String(rawDeviceId || "").trim().toLowerCase();
  if (!validEmail(email)) return { error: "Scrivi un’email valida.", status: 400 };
  if (email === OWNER_EMAIL) return { error: "I dispositivi di Ezio Pignatelli non si possono rimuovere.", status: 409 };
  if (!/^[a-f0-9]{64}$/.test(hash)) return { error: "Dispositivo non valido.", status: 400 };
  const actor = await actorRole(auth);
  const members = await listMembers(auth);
  const target = members.find((m) => m.email === email);
  if (!target) return { error: "Membro non trovato.", status: 404 };
  if (!canRemoveDevice(actor, target.role)) {
    return { error: target.role === "pastor"
      ? "I dispositivi del Pastore li può rimuovere solo Ezio."
      : target.role === "collaborator"
        ? "I dispositivi di un collaboratore li possono rimuovere solo Ezio e il Pastore."
        : "Non puoi rimuovere questo dispositivo.", status: 403 };
  }
  if (!target.devices?.some((d) => d.id === hash)) {
    return { error: "Dispositivo non trovato: ricarica l’elenco.", status: 404 };
  }
  const result = await updateState((readers, profiles, requests, readerWatch, roleState, meta) => {
    blockDevice(meta, email, hash);
    if (readers[email]?.deviceHash === hash) readers[email].deviceHash = null;
    return { value: { ok: true, email, deviceId: hash } };
  });
  if (result.error) return result;
  await removePushForDevice(email, hash).catch((e) => console.error("push dispositivo:", e?.message || e));
  return result;
}

export async function removeReader(rawEmail) {
  const email = cleanEmail(rawEmail);
  if (email === OWNER_EMAIL) return { error: "Ezio Pignatelli non si può rimuovere.", status: 409 };
  return updateReaders((readers, profiles, requests, readerWatch, roleState, meta) => {
    delete meta.devices[email];
    delete meta.blockedDevices[email];
    // Anche un collaboratore storico (solo riga admin_users) va
    // rimosso: la revoca salvata qui gli chiude l'accesso.
    delete readers[email];
    delete profiles[email];
    delete requests[email];
    delete roleState.roles[email];
    if (!roleState.revokedAdmins.includes(email)) roleState.revokedAdmins.push(email);
    return { value: { ok: true, email } };
  });
}

// Assegna/toglie Pastore o Collaboratore dalla scheda membro.
// Regole applicate dal server (canSetRole), non solo dai pulsanti:
// - Pastore solo da Ezio; togliendo il Pastore resta Collaboratore.
// - Collaboratore da Ezio o dal Pastore; togliendolo resta Membro
//   (un solo dispositivo, da ricollegare al prossimo accesso).
// - Assegnando un ruolo a un membro, il suo legame a un solo
//   dispositivo non vale più: entra da più dispositivi.
export async function setMemberRole(auth, rawEmail, role, enabled) {
  const email = cleanEmail(rawEmail);
  if (!validEmail(email)) return { error: "Scrivi un’email valida.", status: 400 };
  if (role !== "pastor" && role !== "collaborator") return { error: "Ruolo non valido.", status: 400 };
  if (email === OWNER_EMAIL) return { error: "A Ezio Pignatelli non si cambiano i ruoli.", status: 409 };
  const actor = await actorRole(auth);
  const members = await listMembers(auth);
  const target = members.find((m) => m.email === email);
  // Dalla sezione Collaboratori autorizzati Ezio può autorizzare
  // anche un'email non ancora membro (come prima): vale solo per
  // il ruolo Collaboratore, il Pastore si assegna dalla scheda.
  if (!target && !(role === "collaborator" && enabled)) {
    return { error: "Membro non trovato.", status: 404 };
  }
  const targetRole = target?.role || "reader";
  if (!canSetRole(actor, targetRole, role, enabled)) {
    return {
      error: role === "pastor"
        ? "Il Pastore lo può assegnare o togliere solo Ezio."
        : !enabled && targetRole === "pastor"
          ? "È il Pastore: prima togli il ruolo Pastore, poi resta Collaboratore."
          : "Solo Ezio e il Pastore possono assegnare o togliere il ruolo Collaboratore.",
      status: 403,
    };
  }
  const result = await updateState((readers, profiles, requests, readerWatch, roleState, meta) => {
    if (role === "pastor") {
      roleState.roles[email] = enabled ? "pastor" : "collaborator";
    } else if (enabled) {
      if (roleState.roles[email] !== "pastor") roleState.roles[email] = "collaborator";
    } else {
      delete roleState.roles[email];
      // Retrocesso a membro: resta autorizzato, su un solo
      // dispositivo da ricollegare. La vecchia riga admin_users
      // non deve farlo rientrare come collaboratore.
      if (!readers[email]) {
        readers[email] = { deviceHash: null, authorizedAt: new Date().toISOString(), lastAccessAt: null,
          nome: profiles[email]?.nome || null, cognome: profiles[email]?.cognome || null };
      } else {
        readers[email].deviceHash = null;
      }
      // Da responsabile a membro: i vecchi dispositivi non valgono
      // più come unico dispositivo; il prossimo accesso collega
      // quello usato e gli altri restano fuori.
      delete meta.devices[email];
    }
    if (enabled || role === "pastor") {
      roleState.revokedAdmins = roleState.revokedAdmins.filter((value) => value !== email);
    } else if (!roleState.revokedAdmins.includes(email)) {
      roleState.revokedAdmins.push(email);
    }
    delete requests[email];
    return { value: { ok: true, email, role, enabled: Boolean(enabled) } };
  });
  if (result.error) return result;
  // Notifiche allineate subito: assegnato riceve anche le richieste
  // in attesa; retrocesso a membro perde le push da responsabile
  // (si ricollega come membro riaprendo l'app).
  try {
    if (role === "collaborator" && !enabled) await removePushForEmail(email);
    else await setPushRoleForEmail(email, role === "pastor" && enabled ? "pastor" : "collaborator");
  } catch (e) {
    console.error("push ruolo:", e?.message || e);
  }
  return result;
}

// Rimozione completa dalla scheda (Rimuovi), con gerarchia
// applicata dal server: perde subito accesso e notifiche.
export async function removeMember(auth, rawEmail) {
  const email = cleanEmail(rawEmail);
  if (!validEmail(email)) return { error: "Scrivi un’email valida.", status: 400 };
  if (email === OWNER_EMAIL) return { error: "Ezio Pignatelli non si può rimuovere.", status: 409 };
  const actor = await actorRole(auth);
  const members = await listMembers(auth);
  const target = members.find((m) => m.email === email);
  if (!target) return { error: "Membro non trovato.", status: 404 };
  if (!canRemoveMember(actor, target.role)) {
    return {
      error: target.role === "pastor"
        ? "Il Pastore lo può rimuovere solo Ezio."
        : target.role === "collaborator"
          ? "Un collaboratore lo possono rimuovere solo Ezio e il Pastore."
          : "Non puoi rimuovere questo membro.",
      status: 403,
    };
  }
  const result = await removeReader(email);
  if (result.error) return result;
  await removePushForEmail(email).catch((e) => console.error("push cleanup:", e?.message || e));
  // Cancellazione completa: account Supabase e vecchia riga
  // collaboratore. Solo dopo si toglie la revoca temporanea, così
  // la stessa email può rifare Primo accesso come nuova persona e
  // attendere una nuova autorizzazione, senza rientrare da sola
  // come collaboratore dalla vecchia riga.
  const sb = adminClient();
  let cleanupOk = true;
  try {
    const { error } = await sb.from("admin_users").delete().ilike("email", email);
    if (error) throw error;
  } catch (e) { cleanupOk = false; console.error("rimozione admin_users:", e?.message || e); }
  try {
    let user = null;
    for (let page = 1; page <= 20 && !user; page += 1) {
      const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      user = (data?.users || []).find((value) => cleanEmail(value.email) === email) || null;
      if (!data?.users?.length || data.users.length < 1000) break;
    }
    if (user) {
      const { error } = await sb.auth.admin.deleteUser(user.id);
      if (error) throw error;
    }
  } catch (e) { cleanupOk = false; console.error("rimozione account:", e?.message || e); }
  if (cleanupOk) {
    await updateState((readers, profiles, requests, readerWatch, roleState) => {
      const before = roleState.revokedAdmins.length;
      roleState.revokedAdmins = roleState.revokedAdmins.filter((value) => value !== email);
      return roleState.revokedAdmins.length === before
        ? { skipWrite: true, value: true } : { value: true };
    }).catch((e) => { cleanupOk = false; console.error("rimozione revoca:", e?.message || e); });
  }
  return { ...result, accountDeleted: cleanupOk };
}

// Segnale anonimo per Muse: cambia solo a ogni nuova richiesta.
// Non espone nomi, email, numero o orario delle richieste.
export async function readerWatchFingerprint() {
  await resetAllDevicesExceptOwner().catch((e) => console.error("reset dispositivi:", e?.message || e));
  const sb = adminClient();
  const { readerWatch } = await readState(sb);
  const seq = Number(readerWatch?.seq) || 0;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "adi-massafra";
  return createHmac("sha256", key).update(`adi-reader-watch:${seq}`).digest("hex");
}
