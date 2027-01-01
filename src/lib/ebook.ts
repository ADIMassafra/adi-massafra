// Ebook: le pagine stanno nella colonna «Anteprima» del foglio Ebook
// come stringa JSON (array di indirizzi immagine), uguale in tutte le
// app. Qui la lettura/normalizzazione condivisa da elenco, lettore ed
// editor, e le 30 pagine già incluse di «Etica Biblica».

export const ETICA_TOTAL_PAGES = 30;
export const EBOOK_MAX_PDF_PAGES = 200;
export const EBOOK_MAX_TOTAL_PAGES = 250;
export const EBOOK_MAX_PDF_BYTES = 50 * 1024 * 1024;

/** Accetta array, stringa JSON o valore vuoto; restituisce solo URL validi. */
export function parsePagine(value: unknown): string[] {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return [];
    try { raw = JSON.parse(text); } catch { return []; }
  }
  if (!Array.isArray(raw)) return [];
  return raw
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter((v) => /^https?:\/\//i.test(v) || v.startsWith('/'));
}

export function isEticaEbook(e: { codice?: unknown; titolo?: unknown }): boolean {
  return String(e.codice ?? '') === 'etica-biblica' || /etica/i.test(String(e.titolo ?? ''));
}

/** Le 30 pagine incluse nell'app, come indirizzi assoluti (per il foglio). */
export function eticaBundledPages(origin: string = window.location.origin): string[] {
  return Array.from({ length: ETICA_TOTAL_PAGES }, (_, i) =>
    `${origin.replace(/\/$/, '')}/ebook/etica-biblica/pagina-${String(i + 1).padStart(2, '0')}.jpg`);
}

/**
 * Pagine da leggere: quelle salvate in «Anteprima» se ci sono;
 * altrimenti, per Etica Biblica, le 30 incluse nell'app (come prima).
 */
export function ebookPages(e: { codice?: unknown; titolo?: unknown; pagine?: unknown }): string[] {
  const pagine = parsePagine(e.pagine);
  if (pagine.length) return pagine;
  if (isEticaEbook(e)) {
    return Array.from({ length: ETICA_TOTAL_PAGES }, (_, i) =>
      `/ebook/etica-biblica/pagina-${String(i + 1).padStart(2, '0')}.jpg`);
  }
  return [];
}

/**
 * Anteprima in elenco: prima pagina; per Etica Biblica resta la
 * pagina 3 inclusa (finché le pagine sono quelle incluse o l'aggiunta
 * parte da esse). Se Etica viene sostituita da un altro PDF, prima pagina.
 */
export function ebookPreview(e: { codice?: unknown; titolo?: unknown; pagine?: unknown }): string {
  const pagine = parsePagine(e.pagine);
  if (isEticaEbook(e) && (!pagine.length || /\/ebook\/etica-biblica\/pagina-01\.jpg$/.test(pagine[0]))) {
    return '/ebook/etica-biblica/pagina-03.jpg';
  }
  return pagine[0] ?? '';
}

/**
 * Pagine già presenti da cui parte «Aggiungi pagine PDF»: quelle
 * salvate; per Etica senza pagine salvate, le 30 incluse in assoluto,
 * così l'aggiunta le conserva tutte davanti alle nuove.
 */
export function ebookExistingPagesForAppend(
  e: { codice?: unknown; titolo?: unknown; pagine?: unknown },
  origin: string = window.location.origin,
): string[] {
  const pagine = parsePagine(e.pagine);
  if (pagine.length) return pagine;
  if (isEticaEbook(e)) return eticaBundledPages(origin);
  return [];
}
