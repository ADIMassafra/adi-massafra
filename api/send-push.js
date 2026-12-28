import { authorized, sendToAll } from "./_push.js";

// Invio manuale/di prova: POST con Authorization: Bearer CRON_SECRET
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Metodo non consentito" });
  if (!authorized(req)) return res.status(401).json({ error: "Non autorizzato" });
  try {
    const { title, body, url, tag } = req.body || {};
    const result = await sendToAll({
      title: title || "ADI Massafra",
      body: body || "C'è una novità nell'app ADI Massafra.",
      url: url || "/", tag: tag || "adi-massafra-manuale",
    });
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
