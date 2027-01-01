import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";
import { safeEbookSegment, validateUploadCount } from "./_ebook.js";

// Caricamenti immagini dei responsabili (Ezio/Pastore/collaboratori,
// requireAdmin): il server crea indirizzi firmati per il bucket
// pubblico "social" di Supabase, così il caricamento non dipende dai
// permessi di scrittura del browser. Una sola funzione Vercel per
// due usi (piano Hobby: massimo 12 funzioni):
// - copertina Dirette scelta dalla galleria (uso storico, senza
//   action): l'indirizzo pubblico viene salvato con save-content
//   nella riga copertina-dirette del foglio Google condiviso;
// - pagine ebook da PDF (action "ebook-pages", count pagine): un
//   indirizzo firmato per pagina, gli indirizzi pubblici finiscono
//   nella colonna «Anteprima» del foglio Ebook.
const EXT_OK = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "heif", "avif"]);

async function signedUpload(sb, path) {
  const { data, error } = await sb.storage.from("social").createSignedUploadUrl(path);
  if (error || !data?.token) throw error || new Error("firma mancante");
  const { data: pub } = sb.storage.from("social").getPublicUrl(path);
  return { path, token: data.token, publicUrl: pub.publicUrl };
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });

  if (req.body?.action === "ebook-pages") {
    const check = validateUploadCount(req.body?.count);
    if (check.error) return res.status(400).json({ ok: false, error: check.error });
    try {
      const sb = adminClient();
      const cartella = `ebook/${safeEbookSegment(req.body?.codice)}/`
        + `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const uploads = [];
      for (let i = 0; i < check.count; i++) {
        uploads.push(await signedUpload(
          sb, `${cartella}/pagina-${String(i + 1).padStart(3, "0")}.jpg`));
      }
      return res.status(200).json({ ok: true, uploads });
    } catch {
      return res.status(500).json({
        ok: false,
        error: "Caricamento delle pagine non riuscito: riprova tra poco.",
      });
    }
  }

  const ext = String(req.body?.ext || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!EXT_OK.has(ext)) {
    return res.status(400).json({ ok: false, error: "Formato immagine non riconosciuto." });
  }
  try {
    const sb = adminClient();
    const path = `copertina-dirette/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
    const upload = await signedUpload(sb, path);
    return res.status(200).json({ ok: true, ...upload });
  } catch {
    return res.status(500).json({ ok: false, error: "Caricamento non riuscito: riprova tra poco." });
  }
}
