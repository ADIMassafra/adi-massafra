import { adminClient, cleanupUnauthorizedPush, sendToAll } from "./_push.js";
import { cleanupPastProgrammes } from "./_cleanup.js";

// Controllo novità condiviso: chiamato ogni 10 secondi da Supabase
// pg_cron (novità inserite dall'app Muse/foglio) e subito al
// salvataggio dall'app esterna (notifica immediata, senza attesa).
const SHEET_ID = "1uL6nQG41AJvlfla0KkglW5x_kcuWX_Znq9_ZGLEIG6Y";
const SECTIONS = [
  { tab: "Programmi", view: "programmi", label: "Programmi", titleCols: ["Attività", "Attivita"] },
  { tab: "Comunicazioni", view: "comunicazioni", label: "Comunicazioni", titleCols: ["Titolo"] },
  { tab: "Ebook", view: "ebook", label: "Ebook Classe Biblica", titleCols: ["Titolo"] },
  { tab: "Dirette", view: "dirette", label: "Dirette", titleCols: ["Etichetta", "Titolo"], requireCols: ["Link YouTube", "Link"] },
  { tab: "Contatti", view: "contatti", label: "Contatti", titleCols: ["Nome"] },
  { tab: "Social", view: "social", label: "Social", titleCols: ["Nome", "Titolo"] },
];
export const LABELS = { programmi: "Programmi", comunicazioni: "Comunicazioni", ebook: "Ebook Classe Biblica", dirette: "Dirette", contatti: "Contatti", social: "Social", "immagine-social": "Social" };
const VIEWS = { "immagine-social": "social" };

async function fetchTab(tab) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json&headers=1&sheet=${encodeURIComponent(tab)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Foglio ${tab}: ${res.status}`);
  const text = await res.text();
  const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  let cols = (json.table.cols || []).map((c) => (c.label || "").trim());
  const rawRows = json.table.rows || [];
  if (cols.every((c) => !c) && rawRows.length) {
    cols = (rawRows[0].c || []).map((cell) => String(cell?.v ?? "").trim());
    rawRows.shift();
  }
  const rows = [];
  for (const r of rawRows) {
    const row = {};
    (r.c || []).forEach((cell, i) => {
      if (!cols[i]) return;
      row[cols[i]] = cell == null || cell.v == null ? "" : String(cell.f ?? cell.v);
    });
    if (Object.values(row).some((v) => v.trim() !== "")) rows.push(row);
  }
  return rows;
}
const get = (row, ...names) => {
  for (const n of names) {
    const key = Object.keys(row).find((k) => k.toLowerCase().startsWith(n.toLowerCase()));
    if (key && row[key]) return row[key].trim();
  }
  return "";
};

async function collect(sb) {
  const items = {};
  const news = [];
  const allRows = await Promise.all(SECTIONS.map((s) => fetchTab(s.tab).catch(() => [])));
  SECTIONS.forEach((s, idx) => {
    allRows[idx].forEach((r, i) => {
      if (s.requireCols && !get(r, ...s.requireCols)) return;
      const codice = get(r, "Codice") || `${s.view}-${i}`;
      const aggiornato = get(r, "Aggiornato");
      if (!aggiornato) return;
      items[`${s.view}:${codice}`] = aggiornato;
      news.push({ key: `${s.view}:${codice}`, aggiornato, view: s.view, label: s.label, title: get(r, ...s.titleCols) });
    });
  });
  // Novità salvate dall'app esterna (override su Supabase).
  const overrides = [];
  try {
    const { data } = await sb.from("contenuti_extra").select("*");
    if (Array.isArray(data)) overrides.push(...data);
  } catch { /* grant mancanti */ }
  const { data: ovState } = await sb.from("push_state").select("seen").eq("id", 2).maybeSingle();
  if (Array.isArray(ovState?.seen?.overrides)) overrides.push(...ovState.seen.overrides);
  for (const o of overrides) {
    if (o.eliminato || !LABELS[o.sezione]) continue;
    const d = o.dati || {};
    if (o.sezione === "dirette" && !d.link && o.codice !== "copertina-dirette") continue;
    const title = d.attivita || d.titolo || d.etichetta || d.nome || "";
    const key = `${o.sezione}:${o.codice}`;
    const aggiornato = String(o.aggiornato_il || "");
    if (!aggiornato) continue;
    if (!items[key] || aggiornato > items[key]) {
      items[key] = aggiornato;
      const existing = news.findIndex((n) => n.key === key);
      const entry = { key, aggiornato, view: VIEWS[o.sezione] || o.sezione, label: LABELS[o.sezione], title };
      if (existing >= 0) news[existing] = entry; else news.push(entry);
    }
  }
  return { items, news };
}

function payloadFor(fresh) {
  const first = fresh[0];
  return fresh.length === 1
    ? { title: `ADI Massafra — ${first.label}`, body: first.title ? `Novità: ${first.title}` : "C'è una novità nell'app.", url: `/?sezione=${first.view}`, tag: `adi-${first.key}` }
    : { title: "ADI Massafra", body: `Ci sono ${fresh.length} novità nell'app. Tocca per vederle.`, url: "/", tag: "adi-novita" };
}

// Lucchetto in push_state id=5: evita doppie notifiche quando il
// salvataggio immediato e il controllo ogni 10 secondi si incrociano.
async function acquireLock(sb, waitMs) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const { error } = await sb.from("push_state").insert({ id: 5, seen: { lock: new Date().toISOString() }, aggiornato_il: new Date().toISOString() });
    if (!error) return true;
    const { data } = await sb.from("push_state").select("aggiornato_il").eq("id", 5).maybeSingle();
    const age = data?.aggiornato_il ? Date.now() - new Date(data.aggiornato_il).getTime() : Infinity;
    if (age > 90000) { await sb.from("push_state").delete().eq("id", 5); continue; }
    if (Date.now() >= deadline) return false;
    await new Promise((r) => setTimeout(r, 400));
  }
}
async function releaseLock(sb) {
  try { await sb.from("push_state").delete().eq("id", 5); } catch { /* scade da solo */ }
}

export async function runCheck() {
  const sb = adminClient();
  if (!(await acquireLock(sb, 0))) return { ok: true, skipped: true };
  try {
    // Ogni controllo cancella anche le iscrizioni push di chi non è
    // più autorizzato (o non lo è mai stato), così non restano nel
    // database in attesa della prossima novità.
    const pushCleanup = await cleanupUnauthorizedPush().catch((e) => ({ error: String(e?.message || e) }));
    // Pulizia Programmi passati: una volta al giorno dopo le 00:05
    // Europe/Rome, dentro questo stesso lock (niente job duplicati
    // delle app Muse sullo stesso foglio). Un suo errore non deve
    // bloccare le notifiche: resta registrato e riprova più tardi.
    const programmeCleanup = await cleanupPastProgrammes(sb)
      .catch((e) => ({ ok: false, error: String(e?.message || e) }));
    const { items, news } = await collect(sb);
    const { data: state } = await sb.from("push_state").select("seen").eq("id", 1).maybeSingle();
    const seen = state?.seen || null;
    await sb.from("push_state").upsert({ id: 1, seen: items, aggiornato_il: new Date().toISOString() });
    if (!seen) return { ok: true, baseline: true, items: Object.keys(items).length, pushCleanup: { removedUnauthorized: pushCleanup.removedUnauthorized || 0 }, programmeCleanup };
    const fresh = news.filter((n) => seen[n.key] !== n.aggiornato);
    if (!fresh.length) return { ok: true, news: 0, pushCleanup: { removedUnauthorized: pushCleanup.removedUnauthorized || 0 }, programmeCleanup };
    const result = await sendToAll(payloadFor(fresh));
    return { ok: true, news: fresh.length, programmeCleanup, ...result };
  } finally { await releaseLock(sb); }
}

// Notifica immediata al salvataggio dall'app esterna: non aspetta
// che il foglio Google si aggiorni in lettura, e segna la voce come
// già notificata così il controllo ogni 10 secondi non la rimanda.
export async function notifySaved(row) {
  if (!row || row.eliminato || !LABELS[row.sezione]) return { ok: true, skipped: true };
  const d = row.dati || {};
  if (row.sezione === "dirette" && !d.link && row.codice !== "copertina-dirette") return { ok: true, skipped: true };
  const sb = adminClient();
  if (!(await acquireLock(sb, 8000))) return { ok: true, skipped: true };
  try {
    const key = `${row.sezione}:${row.codice}`;
    const entry = {
      key, aggiornato: String(row.aggiornato_il || ""),
      view: VIEWS[row.sezione] || row.sezione, label: LABELS[row.sezione],
      title: d.attivita || d.titolo || d.etichetta || d.nome || "",
    };
    const { items, news } = await collect(sb);
    const { data: state } = await sb.from("push_state").select("seen").eq("id", 1).maybeSingle();
    const seen = state?.seen || null;
    // Altre novità in attesa (es. inserite da Muse): vanno nella
    // stessa notifica. La voce appena salvata conta una volta sola,
    // anche se il foglio la mostra già aggiornata.
    const fresh = seen ? news.filter((n) => seen[n.key] !== n.aggiornato && n.key !== key) : [];
    const all = [entry, ...fresh];
    const nextSeen = seen ? { ...items, [key]: entry.aggiornato } : { ...items, [key]: entry.aggiornato };
    await sb.from("push_state").upsert({ id: 1, seen: nextSeen, aggiornato_il: new Date().toISOString() });
    const result = await sendToAll(payloadFor(all));
    return { ok: true, news: all.length, ...result };
  } finally { await releaseLock(sb); }
}
