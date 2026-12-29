import { adminClient } from "./_push.js";
import { sheetsProbe } from "./_sheets.js";
import { checkReaderAccess } from "./_reader.js";

export default async function handler(req, res) {
  if (req.method === "GET") {
    const config = {
      supabaseUrl: Boolean(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL),
      serviceRoleKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      vapidPublicKey: Boolean(process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY),
      vapidPrivateKey: Boolean(process.env.VAPID_PRIVATE_KEY),
      cronSecret: Boolean(process.env.CRON_SECRET),
      sheetsWebhookUrl: Boolean(process.env.GOOGLE_SHEETS_WEBHOOK_URL),
      sheetsWebhookSecret: Boolean(process.env.GOOGLE_SHEETS_WEBHOOK_SECRET || process.env.GOOGLE_SHEETS_WEBHOOK_SERET),
      serviceKeyType: (process.env.SUPABASE_SERVICE_ROLE_KEY || "").startsWith("sb_secret_") ? "secret" : (process.env.SUPABASE_SERVICE_ROLE_KEY || "").startsWith("sb_publishable_") ? "publishable" : (process.env.SUPABASE_SERVICE_ROLE_KEY || "").startsWith("eyJ") ? "legacy" : "altro",
    };
    try {
      const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      const probe = await fetch(`${url}/rest/v1/push_subscriptions?select=id&limit=1`, { headers: { apikey: key } });
      config.probeStatus = probe.status;
      config.probeBody = (await probe.text()).slice(0, 200);
      const sb = adminClient();
      const { error, count } = await sb.from("push_subscriptions").select("id", { count: "exact", head: true });
      if (error) throw error;
      const { data: state } = await sb.from("push_state").select("seen,aggiornato_il").eq("id", 1).maybeSingle();
      config.sheetsProbe = await sheetsProbe().catch((e) => ({ error: String(e?.message || e) }));
      return res.status(200).json({ ok: true, config, tabella: true, dispositivi: count, ultimoControllo: state?.aggiornato_il || null, vociViste: state?.seen ? Object.keys(state.seen).length : 0 });
    } catch (e) {
      return res.status(500).json({ ok: false, config, tabella: false, error: JSON.stringify(e), code: e.code || null, details: e.details || null, hint: e.hint || null });
    }
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Metodo non consentito" });
  try {
    const { subscription, userAgent, deviceId } = req.body || {};
    const access = await checkReaderAccess(req, deviceId);
    if (access.error) return res.status(access.status).json({ error: "Accesso non autorizzato" });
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
    return res.status(500).json({ error: JSON.stringify(e), code: e.code || null, details: e.details || null, hint: e.hint || null });
  }
}
