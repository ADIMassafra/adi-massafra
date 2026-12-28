import * as webpush from "web-push";
import { createClient } from "@supabase/supabase-js";

export function adminClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY mancanti in Vercel");
  return createClient(url, key, { auth: { persistSession: false } });
}
export function configureWebPush() {
  const pub = process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) throw new Error("VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY mancanti in Vercel");
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:ezio91282@gmail.com", pub, priv);
  return webpush;
}
export async function sendToAll(payload) {
  const sb = adminClient();
  const wp = configureWebPush();
  const { data: subs, error } = await sb.from("push_subscriptions").select("id,endpoint,keys");
  if (error) throw error;
  let sent = 0, removed = 0;
  for (const s of subs || []) {
    try {
      await wp.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { TTL: 86400, urgency: "high" });
      sent++;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) {
        await sb.from("push_subscriptions").delete().eq("id", s.id); removed++;
      }
    }
  }
  return { sent, removed, total: (subs || []).length };
}
export function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = req.headers.authorization || "";
  return auth === `Bearer ${secret}` || req.headers["x-cron-secret"] === secret;
}
