import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";
import { sheetsConfigured, sheetsWrite } from "./_sheets.js";
import { clearOverride } from "./save-content.js";

// Sposta nel foglio Google tutte le modifiche rimaste su Supabase
// (override), poi le toglie da Supabase: da lì in poi è tutt'una.
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });
  if (!sheetsConfigured()) {
    return res.status(200).json({
      ok: false, configured: false,
      error: "Google Fogli non è ancora collegato: mancano le due variabili su Vercel.",
    });
  }
  const sb = adminClient();
  const byKey = new Map();
  const add = (rows) => {
    for (const r of rows || []) {
      const k = `${r.sezione}|${r.codice}`;
      const prev = byKey.get(k);
      if (!prev || String(r.aggiornato_il) >= String(prev.aggiornato_il)) byKey.set(k, r);
    }
  };
  try {
    const { data } = await sb.from("contenuti_extra").select("*");
    add(data);
  } catch { /* grant mancanti */ }
  const { data: state } = await sb.from("push_state").select("seen").eq("id", 2).maybeSingle();
  add(Array.isArray(state?.seen?.overrides) ? state.seen.overrides : []);

  let synced = 0;
  const errors = [];
  for (const o of byKey.values()) {
    if (o.sezione === "immagine-social") continue;
    const sheet = await sheetsWrite({
      action: "content", sezione: o.sezione, codice: o.codice,
      dati: o.dati || {}, eliminato: Boolean(o.eliminato), aggiornato: o.aggiornato_il,
    });
    if (sheet.ok) { synced++; await clearOverride(sb, o.sezione, o.codice); }
    else errors.push(`${o.sezione}: ${sheet.error}`);
  }
  const first = errors[0] || "";
  const friendly = first.includes("non autorizzato")
    ? "Sincronizzazione non riuscita: il segreto su Vercel è diverso da quello in Apps Script. Ricopialo uguale in tutti e due."
    : first ? `Sincronizzazione non riuscita: ${first}` : undefined;
  return res.status(200).json({ ok: errors.length === 0, configured: true, synced, errors, error: friendly });
}
