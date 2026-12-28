import { adminClient } from "./_push.js";

// Salvataggio contenuti dal server (chiave service_role): evita che
// grant/RLS mancanti su contenuti_extra blocchino l'inserimento.
// Solo admin autorizzati (admin_users) possono salvare.
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ ok: false, error: "non collegato" });
  const url = process.env.SUPABASE_URL || "https://ommmagmgxamnaitfvttl.supabase.co";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return res.status(500).json({ ok: false, error: "server non configurato" });
  const userRes = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: key, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return res.status(401).json({ ok: false, error: "sessione scaduta: accedi di nuovo" });
  const user = await userRes.json();
  const email = String(user.email || "").toLowerCase();
  const sb = adminClient();
  const { data: admin, error: adminErr } = await sb.from("admin_users").select("email").ilike("email", email).maybeSingle();
  if (adminErr) return res.status(500).json({ ok: false, error: adminErr.message });
  if (!admin) return res.status(403).json({ ok: false, error: "email non autorizzata" });
  const { sezione, codice, dati, eliminato } = req.body || {};
  if (!sezione || !codice) return res.status(400).json({ ok: false, error: "dati mancanti" });
  const { error } = await sb.from("contenuti_extra").upsert(
    { sezione, codice, dati: dati || {}, eliminato: Boolean(eliminato), aggiornato_il: new Date().toISOString() },
    { onConflict: "sezione,codice" },
  );
  if (error) return res.status(500).json({ ok: false, error: error.message });
  return res.status(200).json({ ok: true });
}
