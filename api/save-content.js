import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";
import { sheetsConfigured, sheetsWrite } from "./_sheets.js";
import { recordCancellation } from "./_registrations.js";
import { notifySaved } from "./_check.js";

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
  let { sezione, codice, dati, eliminato, cancellazione } = req.body || {};
  // Riordino Contatti/Social con le freccette, come nell'app Muse:
  // le due voci si scambiano i dati nel foglio condiviso, ma ogni
  // riga conserva il suo "Aggiornato il": nessun badge Novità e
  // nessuna notifica per il solo cambio di posizione.
  if (req.body?.action === "reorder") {
    const campi = {
      contatti: ["nome", "cognome", "ruolo", "telefono", "cellulare", "email", "indirizzo", "sito", "canaleWhatsapp", "note"],
      social: ["nome", "dettaglio", "link", "tipo"],
    }[sezione];
    const { a, b } = req.body;
    if (!campi || !a?.codice || !b?.codice) {
      return res.status(400).json({ ok: false, error: "dati mancanti" });
    }
    const pick = (d) => Object.fromEntries(campi.map((k) => [k, d?.[k] ?? ""]));
    const rows = [
      { sezione, codice: String(a.codice), dati: pick(b.dati), eliminato: false, aggiornato_il: String(a.aggiornato || "") },
      { sezione, codice: String(b.codice), dati: pick(a.dati), eliminato: false, aggiornato_il: String(b.aggiornato || "") },
    ];
    const sb2 = adminClient();
    if (sheetsConfigured()) {
      const results = [];
      for (const r of rows) {
        results.push(await sheetsWrite({
          action: "content", sezione, codice: r.codice, dati: r.dati,
          eliminato: false, aggiornato: r.aggiornato_il,
        }));
      }
      if (results.every((r) => r.ok)) {
        for (const r of rows) await clearOverride(sb2, sezione, r.codice);
        return res.status(200).json({ ok: true, sheet: true });
      }
    }
    for (const r of rows) await storeOverride(sb2, r);
    return res.status(200).json({ ok: true, sheet: false });
  }
  if (!sezione || !codice) return res.status(400).json({ ok: false, error: "dati mancanti" });
  // Tonalità cantici: la salva per tutti solo il proprietario.
  // I musicisti trasposero in modo temporaneo con −/+ e i
  // collaboratori non devono cambiarla: un salvataggio di sola
  // trasposizione da collaboratore viene rifiutato; se un
  // collaboratore modifica un cantico (accordi, testo…) il campo
  // trasposizione viene tolto dai dati, così la tonalità salvata
  // dal proprietario resta intatta e il resto si salva come prima.
  if (sezione === "cantici" && dati && typeof dati === "object"
      && Object.prototype.hasOwnProperty.call(dati, "trasposizione")) {
    if (!auth.isOwner) {
      if (Object.keys(dati).length === 1) {
        return res.status(403).json({ ok: false, error: "Solo il proprietario può salvare la tonalità per tutti." });
      }
      dati = { ...dati };
      delete dati.trasposizione;
    } else if (!Number.isInteger(dati.trasposizione)) {
      return res.status(400).json({ ok: false, error: "Tonalità non valida." });
    }
  }
  const row = {
    sezione, codice, dati: dati || {}, eliminato: Boolean(eliminato),
    aggiornato_il: new Date().toISOString(),
  };
  const sb = adminClient();
  // Programma con iscrizione cancellato: motivo nell'archivio
  // (Supabase + scheda archivio nel foglio iscrizioni), nomi e
  // numeri restano, come nell'app Muse.
  let archiveWarning;
  if (sezione === "programmi" && eliminato && cancellazione?.motivo) {
    const c = {
      programma_codice: String(codice),
      programma_titolo: String(cancellazione.programma_titolo || ""),
      programma_data: String(cancellazione.programma_data || ""),
      motivo: String(cancellazione.motivo).trim(),
    };
    try { await recordCancellation(c); } catch { /* resta il foglio */ }
    if (sheetsConfigured()) {
      const arch = await sheetsWrite({ action: "programme-cancel", ...c });
      if (!arch.ok) archiveWarning = arch.error;
    }
  }
  // L'immagine Social resta su Supabase Storage (formato a parti del
  // foglio non toccato): tutto il resto va nel foglio condiviso.
  if (sezione !== "immagine-social" && sheetsConfigured()) {
    const sheet = await sheetsWrite({
      action: "content", sezione, codice, dati: row.dati,
      eliminato: row.eliminato, aggiornato: row.aggiornato_il,
    });
    if (sheet.ok) {
      await clearOverride(sb, sezione, codice);
      const push = await notifySaved(row).catch(() => null);
      return res.status(200).json({ ok: true, sheet: true, archiveWarning, push });
    }
    await storeOverride(sb, row);
    const push = await notifySaved(row).catch(() => null);
    return res.status(200).json({ ok: true, sheet: false, warning: sheet.error, archiveWarning, push });
  }
  await storeOverride(sb, row);
  const push = await notifySaved(row).catch(() => null);
  return res.status(200).json({ ok: true, sheet: false, archiveWarning, push });
}
