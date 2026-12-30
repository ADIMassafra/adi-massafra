import { readerWatchFingerprint } from "./_reader.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "metodo non consentito" });
  try {
    return res.status(200).json({ fingerprint: await readerWatchFingerprint() });
  } catch (e) {
    console.error("reader-watch:", e?.message || e);
    return res.status(500).json({ error: "controllo non riuscito" });
  }
}
