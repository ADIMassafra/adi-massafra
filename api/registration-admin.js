import { requireAdmin } from "./_auth.js";
import { sheetsWrite } from "./_sheets.js";

// Gestione iscritti da collaboratore: − / + / Cancella aggiornano
// Supabase e, se collegato, anche il foglio privato delle iscrizioni.
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });
  const { action, id, partecipanti, programma_titolo, programma_data, nome, cognome } = req.body || {};
  if (!id || !["update", "delete"].includes(action)) {
    return res.status(400).json({ ok: false, error: "dati mancanti" });
  }
  const url = "https://ommmagmgxamnaitfvttl.supabase.co";
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  const headers = {
    apikey: anon, Authorization: `Bearer ${auth.token}`,
    "Content-Type": "application/json", Prefer: "return=minimal",
  };
  const r = action === "delete"
    ? await fetch(`${url}/rest/v1/iscrizioni?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers })
    : await fetch(`${url}/rest/v1/iscrizioni?id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH", headers,
        body: JSON.stringify({ partecipanti: Math.max(1, Number(partecipanti) || 1) }),
      });
  if (!r.ok) return res.status(500).json({ ok: false, error: "Operazione non riuscita: riprova." });
  const sheet = await sheetsWrite({
    action: action === "delete" ? "registration-delete" : "registration-update",
    id, partecipanti: Math.max(1, Number(partecipanti) || 1),
    programma_titolo: String(programma_titolo || ""), programma_data: String(programma_data || ""),
    nome: String(nome || ""), cognome: String(cognome || ""),
  });
  return res.status(200).json({ ok: true, sheet: sheet.ok });
}
