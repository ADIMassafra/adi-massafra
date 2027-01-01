import {
  Contents, Programme, emptyContents, parseIcons, type Row,
} from './types';
import { fetchOverrides, type Override } from './supabase';
import { parsePagine } from './ebook';

// Hardcoded on purpose: a mistyped VITE_SHEET_ID in Vercel must not break contents.
const SHEET_ID = '1uL6nQG41AJvlfla0KkglW5x_kcuWX_Znq9_ZGLEIG6Y';

async function fetchTab(tab: string): Promise<Row[]> {
  // headers=1: without it gviz returns empty column labels and the header
  // row as data, so every section parsed as empty.
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent(tab)}`;
  // no-store: al pull-to-refresh la tonalità appena salvata da un
  // altro musicista si vede subito, senza copie in cache.
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Foglio ${tab}: ${res.status}`);
  const text = await res.text();
  const json = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  let cols: string[] = (json.table.cols ?? []).map((c: { label?: string }) => (c.label ?? '').trim());
  const rawRows = json.table.rows ?? [];
  // Fallback: if labels are still empty, first row holds the headers.
  if (cols.every((c) => !c) && rawRows.length) {
    cols = (rawRows[0].c ?? []).map((cell: { v?: unknown } | null) => String(cell?.v ?? '').trim());
    rawRows.shift();
  }
  const rows: Row[] = [];
  for (const r of rawRows) {
    const row: Row = {};
    (r.c ?? []).forEach((cell: { v?: unknown; f?: string } | null, i: number) => {
      if (!cols[i]) return;
      row[cols[i]] = cell == null || cell.v == null ? '' : String(cell.f ?? cell.v);
    });
    if (Object.values(row).some((v) => v.trim() !== '')) rows.push(row);
  }
  return rows;
}

const get = (row: Row, ...names: string[]) => {
  for (const n of names) {
    const key = Object.keys(row).find((k) => k.toLowerCase().startsWith(n.toLowerCase()));
    if (key && row[key] !== undefined) return row[key].trim();
  }
  return '';
};
const yes = (v: string) => /^(s[iì]|true|1|x)$/i.test(v.trim());

/** Normalise sheet dates (dd/mm/yyyy, ISO, gviz Date(...)) to yyyy-mm-dd. */
export function normDate(v: string): string {
  if (!v) return '';
  const iso = v.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const it = v.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (it) return `${it[3]}-${it[2].padStart(2, '0')}-${it[1].padStart(2, '0')}`;
  const gv = v.match(/Date\((\d+),(\d+),(\d+)\)/);
  if (gv) return `${gv[1]}-${String(Number(gv[2]) + 1).padStart(2, '0')}-${gv[3].padStart(2, '0')}`;
  return v;
}
export function normTime(v: string): string {
  const m = v.match(/(\d{1,2})[:.](\d{2})/);
  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : v;
}

/** Default weekly programmes (badge-free), same ranges as the Muse app. */
export function defaultProgrammes(): Programme[] {
  const out: Programme[] = [];
  const specs = [
    { dow: 3, from: '2026-12-30', to: '2027-06-30', attivita: 'Preghiera', icone: ['preghiera'] },
    { dow: 5, from: '2027-01-01', to: '2027-06-25', attivita: 'Studio Biblico', icone: ['classe-biblica'] },
    { dow: 0, from: '2026-12-27', to: '2027-06-27', attivita: 'Culto', icone: ['culto'] },
  ];
  for (const s of specs) {
    const d = new Date(`${s.from}T12:00:00`);
    const end = new Date(`${s.to}T12:00:00`);
    while (d <= end) {
      if (d.getDay() === s.dow) {
        const data = d.toISOString().slice(0, 10);
        out.push({
          codice: `default-${data}-${s.attivita.toLowerCase().replace(/\s+/g, '-')}`,
          data, ora: '18:30', attivita: s.attivita, luogo: '', nota: '',
          aggiornato: 'default', straordinario: false, icone: s.icone,
          iscrizione: false, archivio: false, predefinito: true,
        });
      }
      d.setDate(d.getDate() + 1);
    }
  }
  return out;
}

function applyOverrides<T extends { codice: string }>(items: T[], overrides: Override[], sezione: string): T[] {
  const map = new Map(items.map((i) => [i.codice, i]));
  for (const o of overrides.filter((x) => x.sezione === sezione)) {
    if (o.eliminato) { map.delete(o.codice); continue; }
    const base = map.get(o.codice) ?? ({ codice: o.codice } as T);
    map.set(o.codice, { ...base, ...(o.dati as Partial<T>), codice: o.codice, aggiornato: o.aggiornato_il } as T);
  }
  return [...map.values()];
}

export async function loadContents(): Promise<Contents> {
  const [programmi, comunicazioni, ebook, cantici, dirette, contatti, social, immagine, overrides] =
    await Promise.all([
      fetchTab('Programmi'), fetchTab('Comunicazioni'), fetchTab('Ebook'), fetchTab('Cantici'),
      fetchTab('Dirette'), fetchTab('Contatti'), fetchTab('Social'),
      fetchTab('Immagine Social').catch(() => [] as Row[]), fetchOverrides(),
    ]);

  const sheetProgrammes: Programme[] = programmi.map((r, i) => ({
    codice: get(r, 'Codice') || `programma-${i}`,
    data: normDate(get(r, 'Data')), ora: normTime(get(r, 'Ora')),
    attivita: get(r, 'Attività', 'Attivita'), luogo: get(r, 'Luogo'), nota: get(r, 'Nota'),
    aggiornato: get(r, 'Aggiornato'), straordinario: yes(get(r, 'Straordinario')),
    icone: parseIcons(get(r, 'Icone')), iscrizione: yes(get(r, 'Iscrizione')),
    archivio: yes(get(r, 'Tieni in archivio')),
  })).filter((p) => p.data && p.attivita);

  // A sheet row on the same date+time replaces the default occurrence.
  const defaults = defaultProgrammes().filter(
    (d) => !sheetProgrammes.some((p) => p.data === d.data && p.ora === d.ora),
  );

  // Downloadable Social image: stored uncompressed in parts in the sheet.
  let immagineSocial = '';
  let immagineSocialAggiornato = '';
  const parts = immagine
    .map((r) => ({ codice: get(r, 'Codice'), agg: get(r, 'Aggiornato'), parte: get(r, 'Parte immagine', 'Parte') }))
    .filter((p) => p.parte)
    .sort((a, b) => a.codice.localeCompare(b.codice, undefined, { numeric: true }));
  if (parts.length) {
    immagineSocialAggiornato = parts[0].agg;
    const joined = parts.map((p) => p.parte).join('');
    if (joined.startsWith('data:') || joined.startsWith('http')) immagineSocial = joined;
    else {
      try {
        const meta = JSON.parse(parts[0].parte);
        const rest = parts.slice(1).map((p) => p.parte).join('');
        if (rest) immagineSocial = `data:${meta.tipo || meta.mime || 'image/jpeg'};base64,${rest}`;
      } catch { /* unknown format: leave empty, documented limitation */ }
    }
  }

  const contents: Contents = {
    ...emptyContents,
    programmi: applyOverrides([...defaults, ...sheetProgrammes], overrides, 'programmi')
      .sort((a, b) => `${a.data}${a.ora}`.localeCompare(`${b.data}${b.ora}`)),
    comunicazioni: applyOverrides(comunicazioni.map((r, i) => ({
      codice: get(r, 'Codice') || `comunicazione-${i}`, data: normDate(get(r, 'Data')),
      titolo: get(r, 'Titolo'), testo: get(r, 'Testo'), aggiornato: get(r, 'Aggiornato'),
      importante: yes(get(r, 'Importante')), dataFine: normDate(get(r, 'Data di fine')),
      oraFine: normTime(get(r, 'Ora di fine')),
    })).filter((n) => n.titolo), overrides, 'comunicazioni')
      .sort((a, b) => (b.data || b.aggiornato).localeCompare(a.data || a.aggiornato)),
    // «Anteprima» contiene le pagine del PDF (stringa JSON di
    // indirizzi immagine). L'override Supabase può portarle come
    // array o stringa: normalizza sempre in array dopo il merge,
    // così l'app funziona anche prima che lo script Apps Script
    // aggiornato scriva le pagine nel foglio.
    ebook: applyOverrides(ebook.map((r, i) => ({
      codice: get(r, 'Codice') || `ebook-${i}`, titolo: get(r, 'Titolo'),
      link: get(r, 'Link Canva', 'Link'), aggiornato: get(r, 'Aggiornato'),
      pagine: parsePagine(get(r, 'Anteprima')),
    })).filter((e) => e.titolo), overrides, 'ebook')
      .map((e) => ({ ...e, pagine: parsePagine(e.pagine) })),
    cantici: applyOverrides(cantici.map((r, i) => ({
      codice: get(r, 'Codice') || `inno-${i + 1}`, numero: Number(get(r, 'Numero')) || i + 1,
      titolo: get(r, 'Titolo'), testo: get(r, 'Testo'), aggiornato: get(r, 'Aggiornato'),
      cartella: get(r, 'Cartella') || 'Inni di Lode', accordi: get(r, 'Accordi'),
      tonalita: get(r, 'Tonalità', 'Tonalita'), trasposizione: Number(get(r, 'Trasposizione')) || 0,
    })).filter((h) => h.titolo), overrides, 'cantici').sort((a, b) => a.numero - b.numero),
    dirette: applyOverrides(dirette.map((r, i) => {
      const codice = get(r, 'Codice') || `diretta-${i}`;
      const etichetta = get(r, 'Etichetta');
      const pubblicoRaw = get(r, 'Link pubblico');
      return {
        codice, etichetta,
        link: get(r, 'Link YouTube', 'Link'), aggiornato: get(r, 'Aggiornato'),
        copertina: get(r, 'Copertina'), condivisione: yes(get(r, 'Consenti condivisione')),
        // Spunta «Link pubblico»: Sì/No nel foglio. Se la colonna è
        // ancora vuota, default: Predica pubblica, Culto privato.
        pubblico: pubblicoRaw ? yes(pubblicoRaw)
          : codice === 'predica' || etichetta.trim().toLowerCase().startsWith('predica della parola'),
      };
    }).filter((d) => d.etichetta || d.codice === 'copertina-dirette'), overrides, 'dirette'),
    contatti: applyOverrides(contatti.map((r, i) => ({
      codice: get(r, 'Codice') || `contatto-${i}`, nome: get(r, 'Nome'), cognome: get(r, 'Cognome'),
      ruolo: get(r, 'Ruolo'), telefono: get(r, 'Telefono'), cellulare: get(r, 'Cellulare'),
      email: get(r, 'Email'), indirizzo: get(r, 'Indirizzo'), sito: get(r, 'Sito web'),
      note: get(r, 'Note'), aggiornato: get(r, 'Aggiornato'), canaleWhatsapp: get(r, 'Canale WhatsApp'),
    })).filter((c) => c.nome), overrides, 'contatti'),
    social: applyOverrides(social.map((r, i) => ({
      codice: get(r, 'Codice') || `social-${i}`, nome: get(r, 'Nome'), dettaglio: get(r, 'Dettaglio'),
      link: get(r, 'Link'), aggiornato: get(r, 'Aggiornato'), tipo: get(r, 'Tipo social').toLowerCase(),
    })).filter((s) => s.nome), overrides, 'social'),
    immagineSocial, immagineSocialAggiornato,
  };

  // Admin-uploaded Social image (Supabase) wins over the sheet one.
  const imgOverride = overrides.find((o) => o.sezione === 'immagine-social' && !o.eliminato);
  if (imgOverride && typeof imgOverride.dati.url === 'string') {
    contents.immagineSocial = imgOverride.dati.url;
    contents.immagineSocialAggiornato = imgOverride.aggiornato_il;
  }
  return contents;
}
