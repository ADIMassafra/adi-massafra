// Scrittura verso Google Fogli tramite Apps Script di Ezio.
// Il webhook gira come Ezio (execute as me) ed è protetto da un segreto
// lungo che sta solo in Vercel e nelle Proprietà script: mai nel browser.
export function sheetsConfigured() {
  return Boolean(process.env.GOOGLE_SHEETS_WEBHOOK_URL && process.env.GOOGLE_SHEETS_WEBHOOK_SECRET);
}

export async function sheetsWrite(payload) {
  if (!sheetsConfigured()) return { ok: false, configured: false, error: "Google Fogli non ancora collegato" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(process.env.GOOGLE_SHEETS_WEBHOOK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: process.env.GOOGLE_SHEETS_WEBHOOK_SECRET, ...payload }),
      signal: ctrl.signal,
      redirect: "follow",
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.ok) {
      return { ok: false, configured: true, error: body.error || `Google Fogli: ${res.status}` };
    }
    return { ok: true, configured: true, ...body };
  } catch (e) {
    return { ok: false, configured: true, error: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}
