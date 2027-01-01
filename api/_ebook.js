// Ebook PDF: regole condivise lato server.
// Le pagine stanno nella colonna «Anteprima» del foglio Ebook come
// stringa JSON (array di indirizzi immagine), uguale in tutte le app.
// Solo responsabili (Ezio/Pastore/collaboratori, requireAdmin nelle
// API) possono chiedere gli indirizzi firmati di caricamento e
// salvare: qui si validano numero e forma delle pagine.

export const EBOOK_MAX_PDF_PAGES = 200;
export const EBOOK_MAX_TOTAL_PAGES = 250;
// Limite cella Google Fogli: 50.000 caratteri; restiamo sotto.
export const EBOOK_MAX_PAGINE_JSON = 45000;

export function parsePagine(value) {
  let raw = value;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return [];
    try { raw = JSON.parse(text); } catch { return null; }
  }
  if (raw == null) return [];
  if (!Array.isArray(raw)) return null;
  const pagine = [];
  for (const v of raw) {
    if (typeof v !== "string") return null;
    const url = v.trim();
    if (!url || url.length > 2048 || !(/^https?:\/\//i.test(url) || url.startsWith("/"))) return null;
    pagine.push(url);
  }
  return pagine;
}

/**
 * Normalizza i dati ebook da salvare: `pagine` (array o stringa JSON)
 * diventa la stringa JSON da scrivere in «Anteprima».
 * Ritorna { dati } oppure { error } con messaggio in italiano.
 */
export function normalizeEbookDati(dati) {
  if (!dati || typeof dati !== "object" || !Object.prototype.hasOwnProperty.call(dati, "pagine")) {
    return { dati };
  }
  const pagine = parsePagine(dati.pagine);
  if (pagine === null) {
    return { error: "Pagine ebook non valide: ricarica il PDF e riprova." };
  }
  if (pagine.length > EBOOK_MAX_TOTAL_PAGES) {
    return { error: `Troppe pagine: massimo ${EBOOK_MAX_TOTAL_PAGES} pagine per ebook.` };
  }
  const json = JSON.stringify(pagine);
  if (json.length > EBOOK_MAX_PAGINE_JSON) {
    return { error: "Troppe pagine per un solo ebook: dividilo in due ebook." };
  }
  return { dati: { ...dati, pagine: json }, pagine };
}

/**
 * Lo script Apps Script aggiornato conferma quali campi ha scritto
 * (campiScritti / pagineScritte). Quello vecchio ignora «pagine» in
 * silenzio e risponde solo ok: in quel caso le pagine NON sono nel
 * foglio e vanno tenute nell'override Supabase, così l'app esterna
 * funziona lo stesso finché Ezio non ridistribuisce lo script.
 */
export function sheetPersistedPagine(sheetResponse) {
  if (!sheetResponse || !sheetResponse.ok) return false;
  if (sheetResponse.pagineScritte === true) return true;
  return Array.isArray(sheetResponse.campiScritti)
    && sheetResponse.campiScritti.includes("pagine");
}

export function validateUploadCount(count) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1) {
    return { error: "Nessuna pagina da caricare." };
  }
  if (n > EBOOK_MAX_PDF_PAGES) {
    return { error: `PDF troppo lungo: massimo ${EBOOK_MAX_PDF_PAGES} pagine per caricamento.` };
  }
  return { count: n };
}

export function safeEbookSegment(codice) {
  const clean = String(codice || "ebook").toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return clean || "ebook";
}
