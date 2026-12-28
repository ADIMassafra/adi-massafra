import { authorized } from "./_push.js";
import { runCheck } from "./_check.js";

// Controllo novità: ogni 10 secondi da Supabase pg_cron (vedi
// supabase/push.sql), così anche le novità inserite dall'app Muse
// arrivano quasi subito. Dall'app esterna la notifica parte invece
// immediatamente al salvataggio (api/save-content.js).
export default async function handler(req, res) {
  if (!authorized(req)) return res.status(401).json({ error: "Non autorizzato" });
  try {
    return res.status(200).json(await runCheck());
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
