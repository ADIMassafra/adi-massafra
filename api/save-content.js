import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";
import { sheetsConfigured, sheetsWrite } from "./_sheets.js";

// Salvataggio contenuti dal server.
// Se Google Fogli è collegato (webhook Apps Script), la modifica va
// direttamente nel foglio condiviso con l'app Muse: tutt'una.
// Altrimenti (o se Fogli non risponde) resta l'override su Supabase,
// così niente si perde; "Sincronizza ora" lo sposta poi nel foglio.
export async function clearOverride(sb, sezione, codice) {
  try {
    const { data: state } = await sb.from("push_state").select("seen").eq("id", 2).maybeSingle();
    const overrides = Array.isArray(state?.seen?.overrides) ? state.seen.overrides : [];
    const next = overrides.filter((o) => !(o.sezione === sezione && o.codice === codice));
    if (next.length !== overrides.length) {
      await sb.from("push_state").upsert(
        { id: 2, seen: { overrides: next }, aggiornato_il: new Date().toISOString() },
        { onConflict: "id" },
      );
    }
  } catch { /* best effort */ }
  try {
    await sb.from("contenuti_extra").delete().eq("sezione", sezione).eq("codice", codice);
  } catch { /* grant mancanti: l'override in push_state è quello attivo */ }
}

export async function storeOverride(sb, row) {
  const { error } = await sb.from("contenuti_extra").upsert(row, { onConflict: "sezione,codice" });
  if (!error) return;
  const { data: state, error: readErr } = await sb
    .from("push_state").select("seen").eq("id", 2).maybeSingle();
  if (readErr) throw readErr;
  const overrides = Array.isArray(state?.seen?.overrides) ? state.seen.overrides : [];
  const next = overrides.filter((o) => !(o.sezione === row.sezione && o.codice === row.codice));
  next.push(row);
  const { error: writeErr } = await sb.from("push_state").upsert(
    { id: 2, seen: { overrides: next }, aggiornato_il: new Date().toISOString() },
    { onConflict: "id" },
  );
  if (writeErr) throw writeErr;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });
  const { sezione, codice, dati, eliminato } = req.body || {};
  if (!sezione || !codice) return res.status(400).json({ ok: false, error: "dati mancanti" });
  const row = {
    sezione, codice, dati: dati || {}, eliminato: Boolean(eliminato),
    aggiornato_il: new Date().toISOString(),
  };
  const sb = adminClient();
  // L'immagine Social resta su Supabase Storage (formato a parti del
  // foglio non toccato): tutto il resto va nel foglio condiviso.
  if (sezione !== "immagine-social" && sheetsConfigured()) {
    const sheet = await sheetsWrite({
      action: "content", sezione, codice, dati: row.dati,
      eliminato: row.eliminato, aggiornato: row.aggiornato_il,
    });
    if (sheet.ok) {
      await clearOverride(sb, sezione, codice);
      return res.status(200).json({ ok: true, sheet: true });
    }
    await storeOverride(sb, row);
    return res.status(200).json({ ok: true, sheet: false, warning: sheet.error });
  }
  await storeOverride(sb, row);
  return res.status(200).json({ ok: true, sheet: false });
}
