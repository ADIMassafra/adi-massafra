import { adminClient, authorized, sendToAll } from "./_push.js";

// Controlla i fogli Google: se c'è una novità (nuova voce o voce modificata,
// stesso criterio dei badge "Novità"), invia la notifica sonora a tutti
// i dispositivi iscritti. Chiamato ogni 5 minuti da Supabase pg_cron
// (vedi supabase/push.sql) e una volta al giorno dal cron Vercel.
const SHEET_ID = "1uL6nQG41AJvlfla0KkglW5x_kcuWX_Znq9_ZGLEIG6Y";
const SECTIONS = [
  { tab: "Programmi", view: "programmi", label: "Programmi", titleCols: ["Attività", "Attivita"] },
  { tab: "Comunicazioni", view: "comunicazioni", label: "Comunicazioni", titleCols: ["Titolo"] },
  { tab: "Ebook", view: "ebook", label: "Ebook Classe Biblica", titleCols: ["Titolo"] },
  { tab: "Dirette", view: "dirette", label: "Dirette", titleCols: ["Etichetta", "Titolo"], requireCols: ["Link YouTube", "Link"] },
  { tab: "Contatti", view: "contatti", label: "Contatti", titleCols: ["Nome"] },
  { tab: "Social", view: "social", label: "Social", titleCols: ["Nome", "Titolo"] },
];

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

export default async function handler(req, res) {
  if (!authorized(req)) return res.status(401).json({ error: "Non autorizzato" });
  try {
    const sb = adminClient();
    const items = {};
    const news = [];
    for (const s of SECTIONS) {
      const rows = await fetchTab(s.tab).catch(() => []);
      rows.forEach((r, i) => {
        if (s.requireCols && !get(r, ...s.requireCols)) return;
        const codice = get(r, "Codice") || `${s.view}-${i}`;
        const aggiornato = get(r, "Aggiornato");
        if (!aggiornato) return;
        items[`${s.view}:${codice}`] = aggiornato;
        news.push({ key: `${s.view}:${codice}`, aggiornato, view: s.view, label: s.label, title: get(r, ...s.titleCols) });
      });
    }
    // Novità salvate dall'app esterna (override su Supabase): prima il
    // controllo guardava solo il foglio e la notifica non arrivava.
    const LABELS = { programmi: "Programmi", comunicazioni: "Comunicazioni", ebook: "Ebook Classe Biblica", dirette: "Dirette", contatti: "Contatti", social: "Social", "immagine-social": "Social" };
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
      if (o.sezione === "cantici") continue;
      const title = d.attivita || d.titolo || d.etichetta || d.nome || "";
      const key = `${o.sezione}:${o.codice}`;
      const aggiornato = String(o.aggiornato_il || "");
      if (!aggiornato) continue;
      if (!items[key] || aggiornato > items[key]) {
        items[key] = aggiornato;
        const existing = news.findIndex((n) => n.key === key);
        const entry = { key, aggiornato, view: o.sezione === "immagine-social" ? "social" : o.sezione, label: LABELS[o.sezione], title };
        if (existing >= 0) news[existing] = entry; else news.push(entry);
      }
    }
    const { data: state } = await sb.from("push_state").select("seen").eq("id", 1).maybeSingle();
    const seen = state?.seen || null;
    await sb.from("push_state").upsert({ id: 1, seen: items, aggiornato_il: new Date().toISOString() });
    if (!seen) return res.status(200).json({ ok: true, baseline: true, items: Object.keys(items).length });
    const fresh = news.filter((n) => seen[n.key] !== n.aggiornato);
    if (!fresh.length) return res.status(200).json({ ok: true, news: 0 });
    const first = fresh[0];
    const payload = fresh.length === 1
      ? { title: `ADI Massafra — ${first.label}`, body: first.title ? `Novità: ${first.title}` : "C'è una novità nell'app.", url: `/?sezione=${first.view}`, tag: `adi-${first.key}` }
      : { title: "ADI Massafra", body: `Ci sono ${fresh.length} novità nell'app. Tocca per vederle.`, url: "/", tag: "adi-novita" };
    const result = await sendToAll(payload);
    return res.status(200).json({ ok: true, news: fresh.length, ...result });
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e) });
  }
}
