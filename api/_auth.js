const OWNER = "ezio91282@gmail.com";
const URL_SB = "https://ommmagmgxamnaitfvttl.supabase.co";

// Verifica sessione + email autorizzata (proprietario o collaboratore).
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
  let isAdmin = email === OWNER;
  if (!isAdmin && anon) {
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
  return { email, token, isOwner: email === OWNER };
}
