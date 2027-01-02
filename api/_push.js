import * as webpush from "web-push";
import { createClient } from "@supabase/supabase-js";
import { createHash } from "crypto";

export const OWNER_EMAIL = "ezio91282@gmail.com";
// Registro privato delle iscrizioni push autorizzate. Sta in
// push_state id=7: gli altri id sono già usati da novità, override,
// iscrizioni, annullamenti, lucchetto e lettori autorizzati (id=6).
const PUSH_REGISTRY_ID = 7;
const READERS_STATE_ID = 6;

const cleanEmail = (value) => String(value || "").trim().toLowerCase();
export const pushEndpointKey = (endpoint) =>
  createHash("sha256").update(String(endpoint || "")).digest("hex");

export function adminClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY mancanti in Vercel");
  // Le nuove chiavi sb_secret_ vanno solo nell'header apikey:
  // come Bearer vengono rifiutate (errore vuoto) da PostgREST.
  const fetchSenzaBearer = (input, init = {}) => {
    const headers = new Headers(init.headers || {});
    if (key.startsWith("sb_")) headers.delete("Authorization");
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
  return createClient(url, key, { auth: { persistSession: false }, global: { fetch: fetchSenzaBearer } });
}

export function configureWebPush() {
  const pub = process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new Error("VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY mancanti in Vercel");
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:ezio91282@gmail.com", pub, priv);
  return webpush;
}

function emptyRegistry() {
  return { subscriptions: {}, collaborators: [] };
}

async function readPushRegistry(sb) {
  const { data, error } = await sb
    .from("push_state")
    .select("seen,aggiornato_il")
    .eq("id", PUSH_REGISTRY_ID)
    .maybeSingle();
  if (error) throw error;
  const seen = data?.seen && typeof data.seen === "object" ? data.seen : {};
  return {
    registry: {
      subscriptions:
        seen.subscriptions && typeof seen.subscriptions === "object" ? seen.subscriptions : {},
      collaborators: Array.isArray(seen.collaborators)
        ? [...new Set(seen.collaborators.map(cleanEmail).filter(Boolean))]
        : [],
    },
    seen,
    updatedAt: data?.aggiornato_il || null,
    exists: Boolean(data),
  };
}

// Aggiornamento con controllo di versione, come per i lettori: due
// dispositivi che si iscrivono insieme non si sovrascrivono.
async function updatePushRegistry(mutator) {
  const sb = adminClient();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const state = await readPushRegistry(sb);
    const registry = structuredClone(state.registry);
    const result = mutator(registry);
    if (result?.skipWrite) return result.value;
    const now = new Date(Date.now() + attempt + 1).toISOString();
    if (!state.exists) {
      const { error } = await sb.from("push_state").insert({
        id: PUSH_REGISTRY_ID,
        seen: { ...state.seen, ...registry },
        aggiornato_il: now,
      });
      if (!error) return result?.value;
      if (error.code !== "23505") throw error;
      continue;
    }
    const { data, error } = await sb
      .from("push_state")
      .update({ seen: { ...state.seen, ...registry }, aggiornato_il: now })
      .eq("id", PUSH_REGISTRY_ID)
      .eq("aggiornato_il", state.updatedAt)
      .select("id");
    if (error) throw error;
    if (data?.length) return result?.value;
  }
  throw new Error("Registro notifiche non aggiornato: riprova tra poco.");
}

export async function registerPushSubscription({ endpoint, email, role, deviceHash }) {
  const clean = cleanEmail(email);
  const key = pushEndpointKey(endpoint);
  await updatePushRegistry((registry) => {
    registry.subscriptions[key] = {
      email: clean,
      role,
      deviceHash: deviceHash || null,
      updatedAt: new Date().toISOString(),
    };
    // L'iscrizione avviene solo dopo la verifica server del ruolo:
    // per un collaboratore questo aggiorna anche l'elenco usato
    // all'invio. La revoca fatta dall'app del proprietario lo
    // risincronizza subito e cancella le sue iscrizioni.
    if ((role === "collaborator" || role === "pastor") && !registry.collaborators.includes(clean)) {
      registry.collaborators.push(clean);
    }
    return { value: true };
  });
}

export async function unregisterPushEndpoint(endpoint) {
  if (!endpoint) return { removed: 0 };
  const sb = adminClient();
  const { data, error } = await sb
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .select("id");
  if (error) throw error;
  const key = pushEndpointKey(endpoint);
  await updatePushRegistry((registry) => {
    if (!registry.subscriptions[key]) return { skipWrite: true, value: true };
    delete registry.subscriptions[key];
    return { value: true };
  });
  return { removed: data?.length || 0 };
}

// Dispositivi noti dalle iscrizioni push: servono a mostrare subito
// anche i dispositivi collegati prima del registro dispositivi.
// Restituisce solo email, impronta dispositivo e nome dal browser:
// mai endpoint o chiavi push.
export async function listPushDevices() {
  const sb = adminClient();
  const [{ data: subs, error }, { registry }] = await Promise.all([
    sb.from("push_subscriptions").select("endpoint,user_agent"),
    readPushRegistry(sb),
  ]);
  if (error) throw error;
  const byEndpoint = new Map((subs || []).map((sub) => [pushEndpointKey(sub.endpoint), sub]));
  const out = [];
  for (const [key, entry] of Object.entries(registry.subscriptions)) {
    const sub = byEndpoint.get(key);
    if (!sub || !entry?.email || !entry?.deviceHash) continue;
    out.push({ email: cleanEmail(entry.email), deviceHash: entry.deviceHash,
      userAgent: String(sub.user_agent || "") });
  }
  return out;
}

// Rimozione push di un solo dispositivo (non di tutta la persona).
export async function removePushForDevice(rawEmail, deviceHash) {
  const email = cleanEmail(rawEmail);
  if (!email || email === OWNER_EMAIL || !deviceHash) return { removed: 0 };
  const sb = adminClient();
  const { registry } = await readPushRegistry(sb);
  const keys = Object.entries(registry.subscriptions)
    .filter(([, entry]) => cleanEmail(entry?.email) === email && entry?.deviceHash === deviceHash)
    .map(([key]) => key);
  if (!keys.length) return { removed: 0 };
  const { data: subs, error } = await sb.from("push_subscriptions").select("id,endpoint");
  if (error) throw error;
  const ids = (subs || []).filter((sub) => keys.includes(pushEndpointKey(sub.endpoint))).map((sub) => sub.id);
  if (ids.length) {
    const { error: deleteError } = await sb.from("push_subscriptions").delete().in("id", ids);
    if (deleteError) throw deleteError;
  }
  await updatePushRegistry((next) => {
    let changed = false;
    for (const key of keys) if (next.subscriptions[key]) { delete next.subscriptions[key]; changed = true; }
    return changed ? { value: true } : { skipWrite: true, value: true };
  });
  return { removed: ids.length };
}

export async function removePushForEmail(rawEmail) {
  const email = cleanEmail(rawEmail);
  if (!email || email === OWNER_EMAIL) return { removed: 0 };
  const sb = adminClient();
  const { registry } = await readPushRegistry(sb);
  const keys = Object.entries(registry.subscriptions)
    .filter(([, entry]) => cleanEmail(entry?.email) === email)
    .map(([key]) => key);
  if (!keys.length && !registry.collaborators.includes(email)) return { removed: 0 };
  const { data: subs, error } = await sb.from("push_subscriptions").select("id,endpoint");
  if (error) throw error;
  const ids = (subs || [])
    .filter((sub) => keys.includes(pushEndpointKey(sub.endpoint)))
    .map((sub) => sub.id);
  if (ids.length) {
    const { error: deleteError } = await sb.from("push_subscriptions").delete().in("id", ids);
    if (deleteError) throw deleteError;
  }
  await updatePushRegistry((next) => {
    let changed = false;
    for (const [key, entry] of Object.entries(next.subscriptions)) {
      if (cleanEmail(entry?.email) === email) {
        delete next.subscriptions[key];
        changed = true;
      }
    }
    // Chi è stato rimosso o retrocesso a membro esce anche
    // dall'elenco collaboratori usato all'invio: niente più push
    // da collaboratore/pastore, subito.
    if (next.collaborators.includes(email)) {
      next.collaborators = next.collaborators.filter((value) => value !== email);
      changed = true;
    }
    return changed ? { value: true } : { skipWrite: true, value: true };
  });
  return { removed: ids.length };
}

// Reset una tantum dispositivi (2027-01-01): cancella ogni
// iscrizione push tranne quelle identificate come Ezio (owner).
// Iscrizioni senza proprietario verificato non sono dispositivi di
// Ezio autorizzati e vengono tolte come nella pulizia abituale.
// Ruoli/elenco collaboratori restano: chi è ancora autorizzato si
// ricollega riaprendo l'app.
export async function resetAllPushExceptOwner() {
  const sb = adminClient();
  const [{ data: subs, error }, { registry }] = await Promise.all([
    sb.from("push_subscriptions").select("id,endpoint"),
    readPushRegistry(sb),
  ]);
  if (error) throw error;
  const keepKeys = new Set();
  const removeIds = [];
  for (const sub of subs || []) {
    const key = pushEndpointKey(sub.endpoint);
    const entry = registry.subscriptions[key];
    if (entry?.role === "owner" && cleanEmail(entry?.email) === OWNER_EMAIL) keepKeys.add(key);
    else removeIds.push(sub.id);
  }
  if (removeIds.length) {
    const { error: deleteError } = await sb.from("push_subscriptions").delete().in("id", removeIds);
    if (deleteError) throw deleteError;
  }
  await updatePushRegistry((next) => {
    let changed = false;
    for (const [key, entry] of Object.entries(next.subscriptions)) {
      if (!(entry?.role === "owner" && cleanEmail(entry?.email) === OWNER_EMAIL)) {
        delete next.subscriptions[key];
        changed = true;
      }
    }
    return changed ? { value: true } : { skipWrite: true, value: true };
  });
  return { removed: removeIds.length, keptOwner: keepKeys.size };
}

export function isAuthorizedPushEntry(entry, readers, collaborators, blockedDevices = {}) {
  if (!entry || typeof entry !== "object") return false;
  const email = cleanEmail(entry.email);
  if (!email) return false;
  if (entry.deviceHash && Array.isArray(blockedDevices?.[email])
    && blockedDevices[email].includes(entry.deviceHash)) return false;
  if (entry.role === "owner") return email === OWNER_EMAIL;
  if (entry.role === "collaborator" || entry.role === "pastor") {
    return (collaborators || []).map(cleanEmail).includes(email);
  }
  if (entry.role === "reader") {
    const record = readers?.[email];
    return Boolean(record?.deviceHash && entry.deviceHash && record.deviceHash === entry.deviceHash);
  }
  return false;
}

async function readReaders(sb) {
  const { data, error } = await sb
    .from("push_state")
    .select("seen")
    .eq("id", READERS_STATE_ID)
    .maybeSingle();
  if (error) throw error;
  return data?.seen?.readers && typeof data.seen.readers === "object" ? data.seen.readers : {};
}

// Ruoli gerarchia (Pastore/Collaboratore) e revoche, salvati dal
// server nello stesso stato lettori (push_state id=6, Supabase):
// servono qui per non inviare push a chi è stato rimosso o
// retrocesso, anche se il registro push fosse rimasto indietro.
async function readRoleState(sb) {
  const { data, error } = await sb
    .from("push_state")
    .select("seen")
    .eq("id", READERS_STATE_ID)
    .maybeSingle();
  if (error) throw error;
  const roles = data?.seen?.roles && typeof data.seen.roles === "object" ? data.seen.roles : {};
  const revokedAdmins = Array.isArray(data?.seen?.revokedAdmins)
    ? data.seen.revokedAdmins.map(cleanEmail).filter(Boolean) : [];
  const blockedDevices = data?.seen?.blockedDevices && typeof data.seen.blockedDevices === "object"
    ? data.seen.blockedDevices : {};
  return { roles, revokedAdmins, blockedDevices };
}

// Cancella davvero dal database ogni iscrizione che non risulta
// collegata a un lettore/collaboratore attualmente autorizzato.
// Comprende le vecchie iscrizioni create prima dell'accesso lettori:
// non avendo email/dispositivo verificati non possono ricevere
// nulla; chi è autorizzato si ricollega riaprendo l'app.
export async function cleanupUnauthorizedPush() {
  const sb = adminClient();
  const [{ data: subs, error }, { registry }, readers, roleState] = await Promise.all([
    sb.from("push_subscriptions").select("id,endpoint,keys"),
    readPushRegistry(sb),
    readReaders(sb),
    readRoleState(sb).catch(() => ({ roles: {}, revokedAdmins: [], blockedDevices: {} })),
  ]);
  // Collaboratori effettivi: elenco sincronizzato + ruoli salvati
  // dal server, meno chi è stato rimosso/retrocesso.
  const effectiveCollaborators = [...new Set([
    ...registry.collaborators,
    ...Object.keys(roleState.roles).map(cleanEmail),
  ])].filter((email) => email && email !== OWNER_EMAIL
    && (roleState.roles[email] || !roleState.revokedAdmins.includes(email)));
  if (error) throw error;

  const authorized = [];
  const unauthorizedIds = [];
  const unauthorizedKeys = new Set();
  const liveKeys = new Set();

  for (const sub of subs || []) {
    const key = pushEndpointKey(sub.endpoint);
    liveKeys.add(key);
    const entry = registry.subscriptions[key];
    if (isAuthorizedPushEntry(entry, readers, effectiveCollaborators, roleState.blockedDevices)
      && !(entry?.role !== "reader" && roleState.revokedAdmins.includes(cleanEmail(entry?.email))
        && !roleState.roles[cleanEmail(entry?.email)])) {
      authorized.push({ ...sub, entry });
    } else {
      unauthorizedIds.push(sub.id);
      unauthorizedKeys.add(key);
    }
  }

  // Voci di registro senza più un'iscrizione nel database.
  for (const key of Object.keys(registry.subscriptions)) {
    if (!liveKeys.has(key)) unauthorizedKeys.add(key);
  }

  if (unauthorizedIds.length) {
    const { error: deleteError } = await sb
      .from("push_subscriptions")
      .delete()
      .in("id", unauthorizedIds);
    if (deleteError) throw deleteError;
  }
  if (unauthorizedKeys.size) {
    await updatePushRegistry((next) => {
      let changed = false;
      for (const key of unauthorizedKeys) {
        if (next.subscriptions[key]) {
          delete next.subscriptions[key];
          changed = true;
        }
      }
      return changed ? { value: true } : { skipWrite: true, value: true };
    });
  }

  return {
    authorized,
    total: (subs || []).length,
    removedUnauthorized: unauthorizedIds.length,
  };
}

export async function syncAuthorizedCollaborators(emails) {
  // L'elenco che arriva dal proprietario è quello di admin_users:
  // va unito ai ruoli assegnati dal server (Pastore e collaboratori
  // assegnati dal Pastore non stanno in admin_users), altrimenti la
  // sincronizzazione li cancellerebbe dalle notifiche. Chi è stato
  // rimosso/retrocesso resta fuori anche se admin_users lo contiene
  // ancora.
  const sb = adminClient();
  const [{ registry }, roleState] = await Promise.all([
    readPushRegistry(sb),
    readRoleState(sb).catch(() => ({ roles: {}, revokedAdmins: [], blockedDevices: {} })),
  ]);
  const collaborators = [...new Set([
    ...(emails || []).map(cleanEmail),
    ...registry.collaborators,
    ...Object.keys(roleState.roles).map(cleanEmail),
  ].filter(Boolean))]
    .filter((email) => email !== OWNER_EMAIL
      && (roleState.roles[email] || !roleState.revokedAdmins.includes(email)));
  await updatePushRegistry((registry) => {
    registry.collaborators = collaborators;
    return { value: true };
  });
  const cleanup = await cleanupUnauthorizedPush();
  return { collaborators, removedUnauthorized: cleanup.removedUnauthorized };
}

async function sendToSubscriptions(payload, subs, total, removedUnauthorized) {
  const wp = configureWebPush();
  const sb = adminClient();
  let sent = 0;
  let removed = removedUnauthorized;
  const errors = [];
  for (const s of subs) {
    try {
      await wp.sendNotification(
        { endpoint: s.endpoint, keys: s.keys },
        JSON.stringify(payload),
        { TTL: 86400, urgency: "high" },
      );
      sent++;
    } catch (e) {
      errors.push(e?.statusCode || String(e?.message || e).slice(0, 120));
      if (e && (e.statusCode === 404 || e.statusCode === 410)) {
        await unregisterPushEndpoint(s.endpoint).catch(async () => {
          await sb.from("push_subscriptions").delete().eq("id", s.id);
        });
        removed++;
      }
    }
  }
  return { sent, removed, removedUnauthorized, total, authorized: subs.length, errors };
}

// Assegnazione ruolo Pastore/Collaboratore: le iscrizioni push già
// esistenti di quella persona passano subito al nuovo ruolo (così
// riceve anche le richieste in attesa senza dover riaprire l'app) e
// l'email entra nell'elenco collaboratori usato all'invio.
export async function setPushRoleForEmail(rawEmail, role) {
  const email = cleanEmail(rawEmail);
  if (!email || email === OWNER_EMAIL) return { updated: 0 };
  let updated = 0;
  await updatePushRegistry((registry) => {
    let changed = false;
    for (const entry of Object.values(registry.subscriptions)) {
      if (cleanEmail(entry?.email) === email && entry.role !== role) {
        entry.role = role;
        changed = true;
        updated += 1;
      }
    }
    if (!registry.collaborators.includes(email)) {
      registry.collaborators.push(email);
      changed = true;
    }
    return changed ? { value: true } : { skipWrite: true, value: true };
  });
  return { updated };
}

export async function sendToAll(payload) {
  const { authorized: subs, total, removedUnauthorized } = await cleanupUnauthorizedPush();
  return sendToSubscriptions(payload, subs, total, removedUnauthorized);
}

// Nuova richiesta membro: parte verso Ezio, Pastore e collaboratori
// attualmente autorizzati (cleanupUnauthorizedPush ha già tolto chi
// è stato revocato), mai a membri/lettori o non autorizzati.
export async function sendToOwnerAndCollaborators(payload) {
  const { authorized, total, removedUnauthorized } = await cleanupUnauthorizedPush();
  const subs = authorized.filter((sub) =>
    (sub.entry?.role === "owner" && cleanEmail(sub.entry?.email) === OWNER_EMAIL) ||
    sub.entry?.role === "collaborator" || sub.entry?.role === "pastor");
  return sendToSubscriptions(payload, subs, total, removedUnauthorized);
}

export function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.authorization || "";
  return auth === `Bearer ${secret}` || req.headers["x-cron-secret"] === secret;
}
