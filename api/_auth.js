import { adminClient } from "./_push.js";

const OWNER = "ezio91282@gmail.com";
const URL_SB = "https://ommmagmgxamnaitfvttl.supabase.co";

// Verifica sessione + ruolo da responsabile: Ezio (owner), Pastore
// o collaboratore. Il ruolo Pastore/Collaboratore assegnato dalla
// scheda membro sta sul server in Supabase (push_state id=6, campo
// "roles"); i collaboratori storici stanno in admin_users e
// valgono finché non vengono rimossi o retrocessi dalla scheda
// (campo "revokedAdmins"). Pastore e collaboratori hanno gli
// stessi permessi sui contenuti; i menù solo-Ezio restano chiusi
// dai controlli isOwner nelle singole API.
export async function requireAdmin(req) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return { error: "non collegato", status: 401 };
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const userRes = await fetch(`${URL_SB}/auth/v1/user`, {
    headers: { apikey: anon || key, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return { error: "sessione scaduta: accedi di nuovo", status: 401 };
  const user = await userRes.json();
  const email = String(user.email || "").toLowerCase();
  if (email === OWNER) return { email, token, isOwner: true, role: "owner" };
  let roles = {};
  let revokedAdmins = [];
  try {
    const sb = adminClient();
    const { data } = await sb.from("push_state").select("seen").eq("id", 6).maybeSingle();
    roles = data?.seen?.roles && typeof data.seen.roles === "object" ? data.seen.roles : {};
    revokedAdmins = Array.isArray(data?.seen?.revokedAdmins)
      ? data.seen.revokedAdmins.map((value) => String(value || "").trim().toLowerCase()) : [];
  } catch { /* resta il controllo storico su admin_users */ }
  if (roles[email] === "pastor" || roles[email] === "collaborator") {
    return { email, token, isOwner: false, role: roles[email] };
  }
  if (revokedAdmins.includes(email)) return { error: "email non autorizzata", status: 403 };
  let isAdmin = false;
  if (anon) {
    const r = await fetch(
      `${URL_SB}/rest/v1/admin_users?select=email&email=ilike.${encodeURIComponent(email)}`,
      { headers: { apikey: anon, Authorization: `Bearer ${token}` } },
    );
    if (r.ok) {
      const rows = await r.json().catch(() => []);
      isAdmin = Array.isArray(rows) && rows.length > 0;
    }
  }
  if (!isAdmin) return { error: "email non autorizzata", status: 403 };
  return { email, token, isOwner: false, role: "collaborator" };
}
