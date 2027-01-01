// Caricamento PDF ebook dall'editor (solo responsabili: gli
// indirizzi firmati li crea il server dopo requireAdmin).
// Ogni pagina del PDF viene disegnata nel browser a circa 1400 px di
// larghezza, salvata come JPEG ottimizzato e caricata su Supabase
// Storage; alla fine tornano gli indirizzi pubblici delle pagine,
// da salvare nella colonna «Anteprima» del foglio Ebook.
import { supabase } from './supabase';
import { EBOOK_MAX_PDF_BYTES, EBOOK_MAX_PDF_PAGES } from './ebook';

export type EbookPdfProgress = (messaggio: string) => void;

const TARGET_WIDTH = 1400;
const MAX_HEIGHT = 2200;

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Pagina non creata: riprova.'))),
      'image/jpeg', quality,
    );
  });
}

async function renderPdfPages(
  file: File, onProgress: EbookPdfProgress, maxPages: number,
): Promise<Blob[]> {
  if (file.size > EBOOK_MAX_PDF_BYTES) {
    throw new Error('PDF troppo grande: massimo 50 MB.');
  }
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) throw new Error('Scegli un file PDF.');
  // Caricato solo quando serve: il lettore resta leggero.
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  } catch {
    throw new Error('PDF non leggibile: potrebbe essere protetto da password o danneggiato.');
  }
  try {
    if (doc.numPages < 1) throw new Error('Il PDF non ha pagine.');
    if (doc.numPages > Math.min(EBOOK_MAX_PDF_PAGES, maxPages)) {
      throw new Error(maxPages < EBOOK_MAX_PDF_PAGES
        ? `Troppe pagine: con quelle già presenti si supera il massimo per un ebook.`
        : `PDF troppo lungo: massimo ${EBOOK_MAX_PDF_PAGES} pagine per caricamento.`);
    }
    const blobs: Blob[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      onProgress(`Preparazione pagina ${n} di ${doc.numPages}…`);
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(TARGET_WIDTH / base.width, MAX_HEIGHT / base.height);
      const viewport = page.getViewport({ scale: Math.max(scale, 0.1) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Pagina non creata: riprova da un altro browser.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      let blob = await canvasToJpeg(canvas, 0.82);
      // Pagine molto pesanti (foto a tutta pagina): ricomprimi una volta.
      if (blob.size > 1_500_000) blob = await canvasToJpeg(canvas, 0.68);
      blobs.push(blob);
      page.cleanup();
    }
    return blobs;
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}

interface SignedUpload { path: string; token: string; publicUrl: string }

async function requestSignedUploads(codice: string, count: number): Promise<SignedUpload[]> {
  if (!supabase) throw new Error('Supabase non configurato');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Accedi di nuovo come responsabile, poi riprova.');
  const res = await fetch('/api/upload-cover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ action: 'ebook-pages', codice, count }),
  });
  const body = await res.json().catch(() => ({})) as {
    ok?: boolean; uploads?: SignedUpload[]; error?: string;
  };
  if (!res.ok || !body.ok || !Array.isArray(body.uploads) || body.uploads.length !== count) {
    throw new Error(body.error || 'Caricamento delle pagine non riuscito: riprova tra poco.');
  }
  return body.uploads;
}

/**
 * Trasforma il PDF in pagine immagine e le carica.
 * Restituisce gli indirizzi pubblici in ordine di pagina.
 * In caso di errore non restituisce pagine parziali.
 */
export async function uploadEbookPdf(
  file: File, codice: string, onProgress: EbookPdfProgress,
  maxPages: number = EBOOK_MAX_PDF_PAGES,
): Promise<string[]> {
  // Prima le pagine, poi gli indirizzi firmati (che richiedono la
  // sessione responsabile): così un PDF non valido si scopre subito.
  const blobs = await renderPdfPages(file, onProgress, maxPages);
  const uploads = await requestSignedUploads(codice, blobs.length);
  const urls: string[] = new Array(blobs.length);
  let done = 0;
  let next = 0;
  const worker = async () => {
    while (next < blobs.length) {
      const i = next++;
      const up = uploads[i];
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        const { error } = await supabase!.storage.from('social')
          .uploadToSignedUrl(up.path, up.token, blobs[i], { contentType: 'image/jpeg' });
        if (!error) { lastError = null; break; }
        lastError = error;
      }
      if (lastError) {
        throw new Error(`Caricamento non riuscito alla pagina ${i + 1} di ${blobs.length}: controlla la connessione e riprova.`);
      }
      urls[i] = up.publicUrl;
      done++;
      onProgress(`Caricamento pagina ${done} di ${blobs.length}…`);
    }
  };
  // Tre caricamenti alla volta: veloce senza saturare il telefono.
  await Promise.all([worker(), worker(), worker()]);
  return urls;
}
