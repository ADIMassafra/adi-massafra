import { adminClient } from "./_push.js";
import { requireAdmin } from "./_auth.js";
import { checkReaderAccess } from "./_reader.js";
import {
  isTranspositionOnly, issueMusicistiProof, musicistiSaveDecision,
  verifyMusicistiPassword,
} from "./_musicisti.js";
import { sheetsConfigured, sheetsWrite } from "./_sheets.js";
import { recordCancellation } from "./_registrations.js";
import { notifySaved } from "./_check.js";
import { normalizeEbookDati, sheetPersistedPagine } from "./_ebook.js";
import { isDefaultProgrammeDeletion } from "./_programme.js";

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
  // Tonalità cantici («Salva tonalità per tutti»): proprietario
  // sempre; musicisti (lettori autorizzati o collaboratori che hanno
  // sbloccato la sezione Musicisti con la password) con la prova
  // firmata dal server, vedi _musicisti.js. Da qui passa solo la
  // trasposizione: gli altri campi del cantico restano intatti
  // (merge nel foglio) e nessun badge Novità/notifica parte per il
  // solo cambio di tonalità (nel foglio «Aggiornato il» non cambia;
  // i Cantici non generano push). Al salvataggio la prova viene
  // rinnovata e restituita al dispositivo.
  if (req.body?.action === "musicisti-proof" || isTranspositionOnly(req.body)) {
    let auth = await checkReaderAccess(req, req.body?.deviceId);
    if (auth.error && !req.body?.deviceId) {
      // Vecchia versione dell'app del proprietario, senza deviceId.
      const admin = await requireAdmin(req);
      if (!admin.error && admin.isOwner) auth = { ...admin, role: "owner" };
    }
    if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error, code: auth.code });
    if (req.body?.action === "musicisti-proof") {
      if (!verifyMusicistiPassword(req.body?.musicistiPassword)) {
        return res.status(403).json({ ok: false, error: "Password musicisti errata. Riprova.", code: "musicisti-password" });
      }
      return res.status(200).json({ ok: true, musicistiProof: issueMusicistiProof(auth.email) });
    }
    const decision = musicistiSaveDecision(auth, req.body);
    if (!decision.allowed) {
      return res.status(decision.status).json({ ok: false, error: decision.error, code: decision.code });
    }
    const row = {
      sezione: "cantici", codice: req.body.codice,
      dati: { trasposizione: req.body.dati.trasposizione }, eliminato: false,
      aggiornato_il: new Date().toISOString(),
    };
    const sb = adminClient();
    const musicistiProof = issueMusicistiProof(auth.email);
    if (sheetsConfigured()) {
      // Senza «aggiornato»: la riga nel foglio cambia solo nella
      // trasposizione, nessun badge Novità per gli altri.
      const sheet = await sheetsWrite({
        action: "content", sezione: row.sezione, codice: row.codice,
        dati: row.dati, eliminato: false,
      });
      if (sheet.ok) {
        await clearOverride(sb, row.sezione, row.codice);
        return res.status(200).json({ ok: true, sheet: true, musicistiProof });
      }
      await storeOverride(sb, row);
      return res.status(200).json({ ok: true, sheet: false, warning: sheet.error, musicistiProof });
    }
    await storeOverride(sb, row);
    return res.status(200).json({ ok: true, sheet: false, musicistiProof });
  }
  const auth = await requireAdmin(req);
  if (auth.error) return res.status(auth.status).json({ ok: false, error: auth.error });
  let { sezione, codice, dati, eliminato, cancellazione } = req.body || {};
  // Menù Impostazioni del solo proprietario: l'Immagine Social la
  // cambia solo Ezio, anche chiamando l'API fuori dall'interfaccia.
  // I contenuti delle sezioni restano modificabili dai collaboratori
  // dall'interno di ogni sezione, come prima.
  if (sezione === "immagine-social" && !auth.isOwner) {
    return res.status(403).json({ ok: false, error: "Solo Ezio può cambiare l’Immagine Social." });
  }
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
  // Tonalità cantici: il salvataggio di sola trasposizione è
  // gestito sopra (proprietario o musicisti con prova). Qui, se un
  // collaboratore modifica un cantico (accordi, testo…) il campo
  // trasposizione viene tolto dai dati, così la tonalità salvata
  // per tutti resta intatta e il resto si salva come prima.
  if (sezione === "cantici" && dati && typeof dati === "object"
      && Object.prototype.hasOwnProperty.call(dati, "trasposizione")) {
    if (!auth.isOwner) {
      if (Object.keys(dati).length === 1) {
        return res.status(403).json({ ok: false, error: "Solo Ezio può salvare la tonalità per tutti." });
      }
      dati = { ...dati };
      delete dati.trasposizione;
    } else if (!Number.isInteger(dati.trasposizione)) {
      return res.status(400).json({ ok: false, error: "Tonalità non valida." });
    }
  }
  // Ebook PDF: le pagine (array di indirizzi) diventano la stringa
  // JSON da scrivere nella colonna «Anteprima» del foglio. Solo
  // responsabili arrivano qui (requireAdmin sopra).
  let ebookPagine = null;
  if (sezione === "ebook" && !eliminato && dati && typeof dati === "object"
      && Object.prototype.hasOwnProperty.call(dati, "pagine")) {
    const normalized = normalizeEbookDati(dati);
    if (normalized.error) return res.status(400).json({ ok: false, error: normalized.error });
    dati = normalized.dati;
    ebookPagine = normalized.pagine;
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
      // Script Apps Script vecchio: scrive titolo/link ma ignora
      // «pagine» in silenzio. Se non conferma di averle scritte in
      // «Anteprima», le pagine restano nell'override Supabase così
      // l'app esterna le mostra subito; dopo la ridistribuzione
      // dello script, «Sincronizza ora» le sposta nel foglio.
      const pubblicoNonScritto = sezione === "dirette" && dati
        && Object.prototype.hasOwnProperty.call(dati, "pubblico")
        && !(Array.isArray(sheet.campiScritti) && sheet.campiScritti.includes("pubblico"));
      if (pubblicoNonScritto) {
        // Apps Script non ancora aggiornato: la spunta «Link
        // pubblico» resta nell'override Supabase e l'app la usa
        // subito; «Sincronizza ora» la sposterà nel foglio dopo
        // l'aggiornamento dello script. Nessun passo per Ezio ora.
        await storeOverride(sb, { ...row, dati: { pubblico: row.dati.pubblico } });
        const push = await notifySaved(row).catch(() => null);
        return res.status(200).json({ ok: true, sheet: true, pubblicoOverride: true, archiveWarning, push });
      }
      if (ebookPagine !== null && !sheetPersistedPagine(sheet)) {
        // Nell'override solo le pagine: titolo e Link Canva stanno
        // già nel foglio e restano quelli buoni per tutte le app.
        await storeOverride(sb, { ...row, dati: { pagine: row.dati.pagine } });
        const push = await notifySaved(row).catch(() => null);
        return res.status(200).json({
          ok: true, sheet: true, pagineOverride: true, archiveWarning, push,
          warning: "Pagine salvate nell'app: per vederle anche nell'app Muse aggiorna il codice in Apps Script e fai una nuova distribuzione.",
        });
      }
      if (isDefaultProgrammeDeletion(row)) {
        // Occorrenza predefinita eliminata: la riga del foglio è
        // stata tolta, ma resta la lapide su Supabase, altrimenti il
        // predefinito di quella data ricompare al ricaricamento.
        // Solo quella data sparisce; le occorrenze future restano.
        // Nessuna notifica/badge per l'eliminazione (notifySaved
        // salta gli eliminati).
        await storeOverride(sb, row);
      } else {
        await clearOverride(sb, sezione, codice);
      }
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
