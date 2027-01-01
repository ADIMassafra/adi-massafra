import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";
import { safeEbookSegment, validateUploadCount } from "./_ebook.js";

// Pagine ebook da PDF: il browser trasforma ogni pagina in immagine
// JPEG ottimizzata e la carica su Supabase Storage (bucket pubblico
// "social", lo stesso di copertina Dirette e immagine Social).
// Qui il server, solo per i responsabili (Ezio/Pastore/collaboratori,
// requireAdmin), crea gli indirizzi firmati di caricamento, uno per
// pagina: chi legge non può chiedere indirizzi né caricare niente.
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });
  const check = validateUploadCount(req.body?.count);
  if (check.error) return res.status(400).json({ ok: false, error: check.error });
  try {
    const sb = adminClient();
    const cartella = `ebook/${safeEbookSegment(req.body?.codice)}/`
      + `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const uploads = [];
    for (let i = 0; i < check.count; i++) {
      const path = `${cartella}/pagina-${String(i + 1).padStart(3, "0")}.jpg`;
      const { data, error } = await sb.storage.from("social").createSignedUploadUrl(path);
      if (error || !data?.token) throw error || new Error("firma mancante");
      const { data: pub } = sb.storage.from("social").getPublicUrl(path);
      uploads.push({ path, token: data.token, publicUrl: pub.publicUrl });
    }
    return res.status(200).json({ ok: true, uploads });
  } catch {
    return res.status(500).json({
      ok: false,
      error: "Caricamento delle pagine non riuscito: riprova tra poco.",
    });
  }
}
