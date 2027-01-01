// Pulizia notturna Programmi (00:05 Europe/Rome), nell'app esterna
// definitiva: niente più job delle app Muse, che duplicavano la
// stessa pulizia sullo stesso foglio.
//
// Regola di Ezio: un programma passato senza spunta «Tieni in
// archivio» si cancella anche dal foglio Google; con la spunta
// scompare dall'app ma resta archiviato nel foglio. Programmi di
// oggi/futuri e occorrenze predefinite (codice default-…) non si
// toccano mai.
//
// Le intestazioni si riconoscono per inizio parola, così quelle
// chiarite il 2026-12-30 («Codice (automatico)», «Tieni in archivio
// (Sì / vuoto)»…) funzionano: era il confronto con l'intestazione
// intera a far fallire la vecchia pulizia dal 31/12. Se la
// struttura non si riconosce, non si cancella nulla e l'errore
// resta registrato per riprovare, non si ripete in silenzio.
import { sheetsConfigured, sheetsWrite } from "./_sheets.js";
import { isDefaultProgrammeCode } from "./_programme.js";

const SHEET_ID = "1uL6nQG41AJvlfla0KkglW5x_kcuWX_Znq9_ZGLEIG6Y";
const STATE_ID = 8; // push_state: 1 novità, 2 override, 3-4 iscrizioni, 5 lock, 6 lettori, 7 richieste
const RETRY_MS = 10 * 60 * 1000;

let doneForDate = ""; // cache per istanza: evita una lettura ogni 10 secondi
let lastAttemptAt = 0;

export function romeNow(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value || "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

export function normDate(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/Date\((\d+),(\d+),(\d+)\)/);
  if (m) return `${m[1]}-${String(Number(m[2]) + 1).padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return "";
}

const yes = (v) => v === true || /^(s[iì]|true|1|x)$/i.test(String(v ?? "").trim());

// Colonna per inizio intestazione (maiuscole/minuscole ignorate):
// «Tieni in archivio (Sì / vuoto)» trova «Tieni in archivio».
export function findColumn(headers, prefix) {
  const p = prefix.toLowerCase();
  return headers.findIndex((h) => String(h || "").trim().toLowerCase().startsWith(p));
}

// Selezione pura, testabile: righe del foglio + override Supabase
// (programmi salvati dall'app esterna non ancora nel foglio).
// Ritorna { error } senza cancellare nulla se la struttura del
// foglio non si riconosce, altrimenti { eligible, kept }.
export function selectPastProgrammes({ headers, rows, overrides = [], today }) {
  const colCodice = findColumn(headers, "Codice");
  const colData = findColumn(headers, "Data");
  const colArchivio = findColumn(headers, "Tieni in archivio");
  if (colCodice < 0 || colData < 0 || colArchivio < 0) {
    return {
      error: "La struttura del foglio dei contenuti è cambiata, quindi non ho cancellato nulla per non perdere dati. Controlla le intestazioni della scheda Programmi e riprova.",
      headers,
      eligible: [],
    };
  }
  const byCodice = new Map();
  for (const r of rows) {
    const codice = String(r[colCodice] ?? "").trim();
    if (!codice) continue;
    byCodice.set(codice, {
      codice,
      data: normDate(r[colData]),
      archivio: yes(r[colArchivio]),
      inSheet: true,
      inOverride: false,
    });
  }
  for (const o of overrides) {
    if (!o || o.sezione !== "programmi" || o.eliminato || !o.codice) continue;
    const codice = String(o.codice);
    const base = byCodice.get(codice) || { codice, data: "", archivio: false, inSheet: false, inOverride: false };
    const dati = o.dati || {};
    if (Object.prototype.hasOwnProperty.call(dati, "data")) base.data = normDate(dati.data);
    if (Object.prototype.hasOwnProperty.call(dati, "archivio")) base.archivio = yes(dati.archivio);
    base.inOverride = true;
    byCodice.set(codice, base);
  }
  const eligible = [];
  const kept = [];
  for (const p of byCodice.values()) {
    if (!p.data) { kept.push({ ...p, reason: "senza-data" }); continue; }
    if (isDefaultProgrammeCode(p.codice)) { kept.push({ ...p, reason: "predefinito" }); continue; }
    if (p.data >= today) { kept.push({ ...p, reason: p.data === today ? "oggi" : "futuro" }); continue; }
    if (p.archivio) { kept.push({ ...p, reason: "in-archivio" }); continue; }
    eligible.push(p);
  }
  return { eligible, kept };
}

async function fetchProgrammi() {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&headers=1&sheet=Programmi`;
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Foglio Programmi: ${res.status}`);
  const text = await res.text();
  const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  let headers = (json.table.cols || []).map((c) => (c.label || "").trim());
  const rawRows = [...(json.table.rows || [])];
  if (headers.every((h) => !h) && rawRows.length) {
    headers = (rawRows[0].c || []).map((cell) => String(cell?.v ?? "").trim());
    rawRows.shift();
  }
  const rows = rawRows
    .map((r) => headers.map((_, i) => {
      const cell = (r.c || [])[i];
      return cell == null || cell.v == null ? "" : String(cell.f ?? cell.v);
    }))
    .filter((r) => r.some((v) => v.trim() !== ""));
  return { headers, rows };
}

async function loadOverrides(sb) {
  const out = [];
  try {
    const { data } = await sb.from("contenuti_extra").select("*").eq("sezione", "programmi");
    if (Array.isArray(data)) out.push(...data);
  } catch { /* grant mancanti: vale push_state */ }
  try {
    const { data } = await sb.from("push_state").select("seen").eq("id", 2).maybeSingle();
    if (Array.isArray(data?.seen?.overrides)) out.push(...data.seen.overrides);
  } catch { /* best effort */ }
  return out;
}

async function clearProgrammeOverride(sb, codice) {
  try {
    const { data } = await sb.from("push_state").select("seen").eq("id", 2).maybeSingle();
    const overrides = Array.isArray(data?.seen?.overrides) ? data.seen.overrides : [];
    const next = overrides.filter((o) => !(o.sezione === "programmi" && o.codice === codice));
    if (next.length !== overrides.length) {
      await sb.from("push_state").upsert(
        { id: 2, seen: { overrides: next }, aggiornato_il: new Date().toISOString() },
        { onConflict: "id" },
      );
    }
  } catch { /* best effort */ }
  try {
    await sb.from("contenuti_extra").delete().eq("sezione", "programmi").eq("codice", codice);
  } catch { /* grant mancanti */ }
}

// Una sola volta al giorno, dal primo controllo dopo le 00:05
// (il controllo novità gira ogni 10 secondi): se l'app era ferma,
// il primo controllo utile recupera la pulizia del giorno.
// Chiamata dentro il lock di runCheck: niente doppie esecuzioni.
export async function cleanupPastProgrammes(sb, now = new Date()) {
  const { date: today, minutes } = romeNow(now);
  if (minutes < 5) return { ok: true, skipped: "prima-delle-00:05" };
  if (doneForDate === today) return { ok: true, skipped: "gia-fatta" };
  if (Date.now() - lastAttemptAt < RETRY_MS && lastAttemptAt) {
    return { ok: true, skipped: "attesa-riprova" };
  }
  const { data: state } = await sb.from("push_state").select("seen").eq("id", STATE_ID).maybeSingle();
  if (state?.seen?.lastCleanupDate === today) {
    doneForDate = today;
    return { ok: true, skipped: "gia-fatta", lastResult: state.seen.lastResult || null };
  }
  lastAttemptAt = Date.now();
  const record = async (result) => {
    try {
      await sb.from("push_state").upsert(
        { id: STATE_ID, seen: { ...(state?.seen || {}), ...result }, aggiornato_il: new Date().toISOString() },
        { onConflict: "id" },
      );
    } catch { /* lo stato è diagnostica, non blocca la pulizia */ }
  };
  try {
    const [{ headers, rows }, overrides] = await Promise.all([fetchProgrammi(), loadOverrides(sb)]);
    const selection = selectPastProgrammes({ headers, rows, overrides, today });
    if (selection.error) {
      await record({ lastError: selection.error, lastErrorDate: today, headers: selection.headers });
      return { ok: false, error: selection.error, deleted: 0 };
    }
    const deleted = [];
    const failures = [];
    for (const p of selection.eligible) {
      if (p.inSheet) {
        if (!sheetsConfigured()) {
          failures.push({ codice: p.codice, error: "Google Fogli non ancora collegato" });
          continue;
        }
        const r = await sheetsWrite({
          action: "content", sezione: "programmi", codice: p.codice,
          dati: {}, eliminato: true, aggiornato: new Date().toISOString(),
        });
        if (!r.ok) { failures.push({ codice: p.codice, error: r.error }); continue; }
      }
      if (p.inOverride) await clearProgrammeOverride(sb, p.codice);
      deleted.push(p.codice);
    }
    if (failures.length) {
      await record({ lastError: failures.map((f) => `${f.codice}: ${f.error}`).join("; "), lastErrorDate: today });
      return { ok: false, deleted: deleted.length, failures };
    }
    doneForDate = today;
    const lastResult = {
      date: today,
      deleted,
      kept: selection.kept.map((p) => ({ codice: p.codice, data: p.data, reason: p.reason })),
    };
    await record({ lastCleanupDate: today, lastResult, lastError: null });
    return { ok: true, deleted: deleted.length, kept: selection.kept.length };
  } catch (e) {
    const error = String(e?.message || e);
    await record({ lastError: error, lastErrorDate: today });
    return { ok: false, error, deleted: 0 };
  }
}
