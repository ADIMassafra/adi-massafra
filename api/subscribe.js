import { adminClient, registerPushSubscription, syncAuthorizedCollaborators, unregisterPushEndpoint } from "./_push.js";
import { sheetsProbe } from "./_sheets.js";
import { checkReaderAccess, deviceHash, requireUser } from "./_reader.js";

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
    const { action, subscription, userAgent, deviceId, endpoint, emails } = req.body || {};

    // Uscita, account non autorizzato o dispositivo sbagliato:
    // cancella l'iscrizione di questo telefono. L'endpoint push è
    // noto solo a quel browser, quindi può rimuovere solo se stesso.
    // Il permesso del browser resta: se poi entra un account
    // autorizzato, l'app ricollega lo stesso dispositivo.
    if (action === "unregister") {
      const target = endpoint || subscription?.endpoint;
      if (!target) return res.status(400).json({ error: "Iscrizione non valida" });
      const result = await unregisterPushEndpoint(target);
      return res.status(200).json({ ok: true, ...result });
    }

    // Solo il proprietario sincronizza l'elenco collaboratori usato
    // per decidere a chi inviare le notifiche. La sincronizzazione
    // cancella subito le iscrizioni dei collaboratori revocati.
    if (action === "sync-collaborators") {
      const auth = await requireUser(req);
      if (auth.error) return res.status(auth.status).json({ error: "Accesso non autorizzato" });
      if (!auth.isOwner) return res.status(403).json({ error: "Solo il proprietario può sincronizzare i collaboratori." });
      if (!Array.isArray(emails)) return res.status(400).json({ error: "Elenco collaboratori non valido" });
      const result = await syncAuthorizedCollaborators(emails);
      return res.status(200).json({ ok: true, removedUnauthorized: result.removedUnauthorized });
    }

    const access = await checkReaderAccess(req, deviceId);
    if (access.error) {
      // Se questo telefono era iscritto prima (magari con un altro
      // account), la sua iscrizione viene cancellata subito.
      if (subscription?.endpoint) await unregisterPushEndpoint(subscription.endpoint).catch(() => {});
      return res.status(access.status).json({ error: "Accesso non autorizzato" });
    }
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return res.status(400).json({ error: "Iscrizione non valida" });
    }
    const sb = adminClient();
    // Collega l'iscrizione a email, ruolo e dispositivo verificati:
    // senza questo collegamento l'invio la considera non autorizzata
    // e la cancella. Due tentativi coprono l'incrocio con la pulizia
    // automatica che gira ogni 10 secondi.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { error } = await sb.from("push_subscriptions").upsert(
        { endpoint: subscription.endpoint, keys: subscription.keys, user_agent: String(userAgent || "").slice(0, 300), aggiornato_il: new Date().toISOString() },
        { onConflict: "endpoint" },
      );
      if (error) throw error;
      await registerPushSubscription({
        endpoint: subscription.endpoint,
        email: access.email,
        role: access.role,
        deviceHash: deviceHash(access.email, deviceId),
      });
      const { data: saved, error: readError } = await sb
        .from("push_subscriptions").select("id").eq("endpoint", subscription.endpoint).maybeSingle();
      if (readError) throw readError;
      if (saved) break;
      if (attempt === 1) throw new Error("Iscrizione notifiche non salvata: riprova.");
    }
    return res.status(200).json({ ok: true, role: access.role });
  } catch (e) {
    return res.status(500).json({ error: JSON.stringify(e), code: e.code || null, details: e.details || null, hint: e.hint || null });
  }
}
