import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";
import { sheetsConfigured, sheetsWrite } from "./_sheets.js";
import { clearOverride } from "./save-content.js";
import { listCancellations } from "./_registrations.js";
import { sheetPersistedPagine } from "./_ebook.js";
import { isDefaultProgrammeDeletion } from "./_programme.js";

// Sposta nel foglio Google tutte le modifiche rimaste su Supabase
// (override), poi le toglie da Supabase: da lì in poi è tutt'una.
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });
  if (!auth.isOwner) return res.status(403).json({ ok: false, error: "Solo Ezio può usare Google Fogli." });
  if (!sheetsConfigured()) {
    return res.status(200).json({
      ok: false, configured: false,
      error: "Google Fogli non è ancora collegato: mancano le due variabili su Vercel.",
    });
  }
  const sb = adminClient();
  const byKey = new Map();
  const add = (rows) => {
    for (const r of rows || []) {
      const k = `${r.sezione}|${r.codice}`;
      const prev = byKey.get(k);
      if (!prev || String(r.aggiornato_il) >= String(prev.aggiornato_il)) byKey.set(k, r);
    }
  };
  try {
    const { data } = await sb.from("contenuti_extra").select("*");
    add(data);
  } catch { /* grant mancanti */ }
  const { data: state } = await sb.from("push_state").select("seen").eq("id", 2).maybeSingle();
  add(Array.isArray(state?.seen?.overrides) ? state.seen.overrides : []);

  let synced = 0;
  const errors = [];
  for (const o of byKey.values()) {
    if (o.sezione === "immagine-social") continue;
    // Lapide di un'occorrenza predefinita eliminata: deve restare su
    // Supabase, nel foglio non c'è niente da spostare e toglierla
    // farebbe ricomparire quella data.
    if (isDefaultProgrammeDeletion(o)) continue;
    const sheet = await sheetsWrite({
      action: "content", sezione: o.sezione, codice: o.codice,
      dati: o.dati || {}, eliminato: Boolean(o.eliminato), aggiornato: o.aggiornato_il,
    });
    // Ebook: se lo script Apps Script è ancora quello vecchio, le
    // pagine non finiscono in «Anteprima»: l'override resta su
    // Supabase (non si perde niente) e si segnala cosa fare.
    const pagineNonScritte = sheet.ok && o.sezione === "ebook"
      && o.dati && Object.prototype.hasOwnProperty.call(o.dati, "pagine")
      && !sheetPersistedPagine(sheet);
    const pubblicoNonScritto = sheet.ok && o.sezione === "dirette"
      && o.dati && Object.prototype.hasOwnProperty.call(o.dati, "pubblico")
      && !(Array.isArray(sheet.campiScritti) && sheet.campiScritti.includes("pubblico"));
    if (pubblicoNonScritto) {
      errors.push("dirette: spunta Link pubblico non ancora nel foglio Google: aggiorna il codice in Apps Script (Codice.gs) e fai una nuova distribuzione, poi sincronizza di nuovo");
    } else if (pagineNonScritte) {
      errors.push("ebook: pagine non ancora nel foglio Google: aggiorna il codice in Apps Script (Codice.gs) e fai una nuova distribuzione, poi sincronizza di nuovo");
    } else if (sheet.ok) { synced++; await clearOverride(sb, o.sezione, o.codice); }
    else errors.push(`${o.sezione}: ${sheet.error}`);
  }
  // Archivio iscrizioni: ricostruisce le schede per programma dalle
  // iscrizioni già nel foglio e riscrive i motivi di annullamento.
  const backfill = await sheetsWrite({ action: "archive-backfill" });
  if (!backfill.ok) {
    errors.push(backfill.error === "azione sconosciuta"
      ? "archivio: aggiorna il codice in Apps Script (Codice.gs versione 2) e fai una nuova distribuzione"
      : `archivio: ${backfill.error}`);
  } else {
    for (const c of await listCancellations()) {
      const r = await sheetsWrite({ action: "programme-cancel", ...c });
      if (!r.ok) errors.push(`archivio: ${r.error}`);
    }
  }
  const first = errors[0] || "";
  const friendly = first.includes("non autorizzato")
    ? "Sincronizzazione non riuscita: il segreto su Vercel è diverso da quello in Apps Script. Ricopialo uguale in tutti e due."
    : first ? `Sincronizzazione non riuscita: ${first}` : undefined;
  return res.status(200).json({ ok: errors.length === 0, configured: true, synced, errors, error: friendly });
}
