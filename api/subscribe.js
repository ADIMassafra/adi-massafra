import { adminClient } from "./_push.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Metodo non consentito" });
  try {
    const { subscription, userAgent } = req.body || {};
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return res.status(400).json({ error: "Iscrizione non valida" });
    }
    const sb = adminClient();
    const { error } = await sb.from("push_subscriptions").upsert(
      { endpoint: subscription.endpoint, keys: subscription.keys, user_agent: String(userAgent || "").slice(0, 300), aggiornato_il: new Date().toISOString() },
      { onConflict: "endpoint" },
    );
    if (error) throw error;
    return res.status(200).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
