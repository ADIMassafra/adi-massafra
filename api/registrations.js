import { requireAdmin } from "./_auth.js";
import { listRegistrations, listCancellations } from "./_registrations.js";
export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ ok:false, error:"method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok:false, error:auth.error });
  try { return res.status(200).json({ ok:true, iscrizioni: await listRegistrations(), cancellazioni: await listCancellations() }); }
  catch { return res.status(500).json({ ok:false, error:"Elenco iscritti non caricato: riprova." }); }
}
