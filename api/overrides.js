import { adminClient } from "./_push.js";

// Override salvati dal server quando contenuti_extra non è scrivibile
// (grant mancanti): stanno in push_state id=2. Lettura pubblica, come
// contenuti_extra.
export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).json({ ok: false, error: "method" });
  try {
    const sb = adminClient();
    const { data, error } = await sb.from("push_state").select("seen").eq("id", 2).maybeSingle();
    if (error) return res.status(500).json({ ok: false, error: error.message });
    const overrides = Array.isArray(data?.seen?.overrides) ? data.seen.overrides : [];
    return res.status(200).json({ ok: true, overrides });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
