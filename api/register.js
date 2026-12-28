import { randomUUID } from "crypto";
import { sheetsWrite } from "./_sheets.js";

// Iscrizione lettore: va su Supabase (elenco nell'app esterna) e,
// se collegato, anche nel foglio privato delle iscrizioni condiviso
// con l'app Muse (schede Iscrizioni + Iscritti).
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const p = req.body || {};
  const nome = String(p.nome || "").trim();
  const cognome = String(p.cognome || "").trim();
  const partecipanti = Math.min(50, Math.max(1, Number(p.partecipanti) || 1));
  if (!p.programma_codice || !nome || !cognome) {
    return res.status(400).json({ ok: false, error: "Scrivi nome e cognome." });
  }
  const id = randomUUID();
  const iscrittoIl = new Date().toISOString();
  const url = "https://ommmagmgxamnaitfvttl.supabase.co";
  const anon = process.env.VITE_SUPABASE_ANON_KEY;
  const r = await fetch(`${url}/rest/v1/iscrizioni`, {
    method: "POST",
    headers: {
      apikey: anon, Authorization: `Bearer ${anon}`,
      "Content-Type": "application/json", Prefer: "return=minimal",
    },
    body: JSON.stringify({
      id, programma_codice: String(p.programma_codice),
      programma_titolo: String(p.programma_titolo || ""),
      programma_data: String(p.programma_data || ""),
      nome, cognome, partecipanti,
    }),
  });
  if (!r.ok) return res.status(500).json({ ok: false, error: "Iscrizione non riuscita: riprova tra poco." });
  const sheet = await sheetsWrite({
    action: "register", id,
    programma_codice: String(p.programma_codice),
    programma_titolo: String(p.programma_titolo || ""),
    programma_data: String(p.programma_data || ""),
    nome, cognome, partecipanti, iscritto_il: iscrittoIl,
  });
  return res.status(200).json({ ok: true, sheet: sheet.ok });
}
