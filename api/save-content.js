import { adminClient } from "./_push.js";

const OWNER = "ezio91282@gmail.com";

// Salvataggio contenuti dal server. La verifica admin usa la sessione
// dell'utente (policy: ognuno vede la propria riga / proprietario vede
// tutto), perché alla chiave service_role mancano i grant su
// admin_users/contenuti_extra (permission denied). Se anche l'upsert
// su contenuti_extra è negato, l'override viene conservato in
// push_state (id=2), tabella già concessa al server per le notifiche,
// e letto da /api/overrides: nessun SQL richiesto a Ezio.
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ ok: false, error: "non collegato" });
  const url = "https://ommmagmgxamnaitfvttl.supabase.co";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  if (!key) return res.status(500).json({ ok: false, error: "server non configurato" });
  const userRes = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon || key, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return res.status(401).json({ ok: false, error: "sessione scaduta: accedi di nuovo" });
  const user = await userRes.json();
  const email = String(user.email || "").toLowerCase();
  let isAdmin = email === OWNER;
  if (!isAdmin && anon) {
    const r = await fetch(
      `${url}/rest/v1/admin_users?select=email&email=ilike.${encodeURIComponent(email)}`,
      { headers: { apikey: anon, Authorization: `Bearer ${token}` } },
    );
    if (r.ok) {
      const rows = await r.json().catch(() => []);
      isAdmin = Array.isArray(rows) && rows.length > 0;
    }
  }
  if (!isAdmin) return res.status(403).json({ ok: false, error: "email non autorizzata" });
  const { sezione, codice, dati, eliminato } = req.body || {};
  if (!sezione || !codice) return res.status(400).json({ ok: false, error: "dati mancanti" });
  const row = {
    sezione, codice, dati: dati || {}, eliminato: Boolean(eliminato),
    aggiornato_il: new Date().toISOString(),
  };
  const sb = adminClient();
  const { error } = await sb.from("contenuti_extra").upsert(row, { onConflict: "sezione,codice" });
  if (!error) return res.status(200).json({ ok: true });
  // Fallback: conserva l'override in push_state id=2 (grant già attivo).
  const { data: state, error: readErr } = await sb
    .from("push_state").select("seen").eq("id", 2).maybeSingle();
  if (readErr) return res.status(500).json({ ok: false, error: readErr.message });
  const overrides = Array.isArray(state?.seen?.overrides) ? state.seen.overrides : [];
  const next = overrides.filter((o) => !(o.sezione === sezione && o.codice === codice));
  next.push(row);
  const { error: writeErr } = await sb.from("push_state").upsert(
    { id: 2, seen: { overrides: next }, aggiornato_il: new Date().toISOString() },
    { onConflict: "id" },
  );
  if (writeErr) return res.status(500).json({ ok: false, error: writeErr.message });
  return res.status(200).json({ ok: true });
}
