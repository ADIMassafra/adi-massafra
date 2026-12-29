import { createHash } from "crypto";
import { adminClient } from "./_push.js";

export const OWNER_EMAIL = "ezio91282@gmail.com";
const URL_SB = "https://ommmagmgxamnaitfvttl.supabase.co";
// id=6: gli altri id di push_state sono già usati (1 novità push,
// 2 override contenuti, 3 iscrizioni di riserva, 4 annullamenti,
// 5 lucchetto controllo). Condividere un id farebbe cancellare
// i lettori dalle iscrizioni e viceversa.
const STATE_ID = 6;

const cleanEmail = (value) => String(value || "").trim().toLowerCase();
export const validEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail(value));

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
  return { email, token, isOwner: email === OWNER_EMAIL };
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
  return { readers, seen: data?.seen || {}, updatedAt: data?.aggiornato_il || null, exists: Boolean(data) };
}

// Aggiornamento con controllo di versione: due operazioni quasi
// contemporanee non si sovrascrivono; chi perde rilegge e riprova.
async function updateReaders(mutator) {
  const sb = adminClient();
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const state = await readState(sb);
    const readers = structuredClone(state.readers);
    const result = mutator(readers);
    if (result?.skipWrite) return result.value;
    const now = new Date(Date.now() + attempt + 1).toISOString();
    if (!state.exists) {
      const { error } = await sb.from("push_state").insert({ id: STATE_ID, seen: { ...state.seen, readers }, aggiornato_il: now });
      if (!error) return result?.value;
      if (error.code !== "23505") throw error;
      continue;
    }
    const { data, error } = await sb.from("push_state")
      .update({ seen: { ...state.seen, readers }, aggiornato_il: now })
      .eq("id", STATE_ID).eq("aggiornato_il", state.updatedAt).select("id");
    if (error) throw error;
    if (data?.length) return result?.value;
  }
  throw new Error("Operazione non riuscita: riprova tra poco.");
}

export async function checkReaderAccess(req, deviceId, claimDevice = false) {
  const auth = await requireUser(req);
  if (auth.error) return auth;
  const device = String(deviceId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(device)) {
    return { error: "dispositivo non riconosciuto", status: 400, code: "device" };
  }
  if (await isCollaborator(auth.email, auth.token)) {
    return { ...auth, role: auth.isOwner ? "owner" : "collaborator" };
  }
  const hash = deviceHash(auth.email, device);
  const outcome = await updateReaders((readers) => {
    const record = readers[auth.email];
    if (!record) return { skipWrite: true, value: { ok: false, code: "unauthorized" } };
    if (record.deviceHash && record.deviceHash !== hash) {
      return { skipWrite: true, value: { ok: false, code: "device" } };
    }
    if (!record.deviceHash && !claimDevice) {
      // Controllo periodico dopo un reset: il vecchio dispositivo
      // aperto non deve ricollegarsi da solo.
      return { skipWrite: true, value: { ok: false, code: "device" } };
    }
    const claimed = !record.deviceHash;
    const last = Date.parse(record.lastAccessAt || "");
    if (!claimed && Number.isFinite(last) && Date.now() - last < 24 * 60 * 60 * 1000) {
      return { skipWrite: true, value: { ok: true, claimed: false } };
    }
    record.deviceHash = hash;
    record.lastAccessAt = new Date().toISOString();
    readers[auth.email] = record;
    return { value: { ok: true, claimed } };
  });
  if (!outcome.ok) {
    return {
      error: outcome.code === "device"
        ? "account già collegato a un altro dispositivo"
        : "email non autorizzata",
      status: 403,
      code: outcome.code,
      email: auth.email,
    };
  }
  return { ...auth, role: "reader", claimed: outcome.claimed };
}

export async function listReaders() {
  const sb = adminClient();
  const { readers } = await readState(sb);
  return Object.entries(readers)
    .map(([email, record]) => ({
      email,
      deviceRegistered: Boolean(record?.deviceHash),
      authorizedAt: record?.authorizedAt || null,
      lastAccessAt: record?.lastAccessAt || null,
    }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

export async function addReader(rawEmail, token) {
  const email = cleanEmail(rawEmail);
  if (!validEmail(email)) return { error: "Scrivi un’email valida.", status: 400 };
  if (await isCollaborator(email, token)) {
    return { error: "Questa email è già proprietario o collaboratore: entra già nell’app.", status: 409 };
  }
  return updateReaders((readers) => {
    if (readers[email]) return { skipWrite: true, value: { error: "Questa email è già autorizzata come lettore.", status: 409 } };
    readers[email] = { deviceHash: null, authorizedAt: new Date().toISOString(), lastAccessAt: null };
    return { value: { ok: true, email } };
  });
}

export async function resetReaderDevice(rawEmail) {
  const email = cleanEmail(rawEmail);
  return updateReaders((readers) => {
    if (!readers[email]) return { skipWrite: true, value: { error: "Lettore non trovato.", status: 404 } };
    readers[email].deviceHash = null;
    return { value: { ok: true, email } };
  });
}

export async function removeReader(rawEmail) {
  const email = cleanEmail(rawEmail);
  return updateReaders((readers) => {
    if (!readers[email]) return { skipWrite: true, value: { error: "Lettore non trovato.", status: 404 } };
    delete readers[email];
    return { value: { ok: true, email } };
  });
}
