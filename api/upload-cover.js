import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";

// Copertina Dirette scelta dalla galleria del dispositivo.
// Il server (solo collaboratori) crea un indirizzo firmato per
// caricare l'immagine nel bucket pubblico "social" di Supabase:
// così il caricamento non dipende dai permessi di scrittura del
// browser. L'indirizzo pubblico risultante viene poi salvato con
// save-content nella riga copertina-dirette del foglio Google
// condiviso, e i lettori (esterna e Muse) vedono la nuova copertina.
const EXT_OK = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "avif"]);

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });
  const ext = String(req.body?.ext || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!EXT_OK.has(ext)) {
    return res.status(400).json({ ok: false, error: "Formato immagine non riconosciuto." });
  }
  try {
    const sb = adminClient();
    const path = `copertina-dirette/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    const { data, error } = await sb.storage.from("social").createSignedUploadUrl(path);
    if (error || !data?.token) throw error || new Error("firma mancante");
    const { data: pub } = sb.storage.from("social").getPublicUrl(path);
    return res.status(200).json({
      ok: true, path, token: data.token, publicUrl: pub.publicUrl,
    });
  } catch {
    return res.status(500).json({ ok: false, error: "Caricamento non riuscito: riprova tra poco." });
  }
}
