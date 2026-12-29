import { randomUUID } from "crypto";
import { sheetsWrite } from "./_sheets.js";
import { insertRegistration } from "./_registrations.js";
import { checkReaderAccess } from "./_reader.js";

// Iscrizione lettore: va su Supabase (elenco nell'app esterna) e,
// se collegato, anche nel foglio privato delle iscrizioni condiviso
// con l'app Muse (schede Iscrizioni + Iscritti).
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ ok: false, error: "method" });
  const p = req.body || {};
  const access = await checkReaderAccess(req, p.deviceId);
  if (access.error) return res.status(access.status).json({ ok: false, error: "Accedi come lettore autorizzato per iscriverti." });
  const nome = String(p.nome || "").trim();
  const cognome = String(p.cognome || "").trim();
  const partecipanti = Math.min(50, Math.max(1, Number(p.partecipanti) || 1));
  if (!p.programma_codice || !nome || !cognome) {
    return res.status(400).json({ ok: false, error: "Scrivi nome e cognome." });
  }
  const id = randomUUID();
  const iscrittoIl = new Date().toISOString();
  try {
    await insertRegistration({
      id, programma_codice: String(p.programma_codice),
      programma_titolo: String(p.programma_titolo || ""),
      programma_data: String(p.programma_data || "") || null,
      nome, cognome, partecipanti, created_at: iscrittoIl,
    });
  } catch {
    return res.status(500).json({ ok: false, error: "Iscrizione non riuscita: riprova tra poco." });
  }
  const sheet = await sheetsWrite({
    action: "register", id,
    programma_codice: String(p.programma_codice),
    programma_titolo: String(p.programma_titolo || ""),
    programma_data: String(p.programma_data || ""),
    nome, cognome, partecipanti, iscritto_il: iscrittoIl,
  });
  return res.status(200).json({ ok: true, sheet: sheet.ok });
}
