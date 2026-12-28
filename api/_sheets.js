// Scrittura verso Google Fogli tramite Apps Script di Ezio.
// Il webhook gira come Ezio (execute as me) ed è protetto da un segreto
// lungo che sta solo in Vercel e nelle Proprietà script: mai nel browser.
export function sheetsConfigured() {
  return Boolean(webhookUrl() && webhookSecret());
}

export function webhookUrl(){return (process.env.GOOGLE_SHEETS_WEBHOOK_URL||"").trim();}
export function webhookSecret(){return (process.env.GOOGLE_SHEETS_WEBHOOK_SECRET||process.env.GOOGLE_SHEETS_WEBHOOK_SERET||"").trim();}
export async function sheetsWrite(payload) {
  if (!sheetsConfigured()) return { ok: false, configured: false, error: "Google Fogli non ancora collegato" };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(webhookUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: webhookSecret(), ...payload }),
      signal: ctrl.signal,
      redirect: "follow",
    });
    const text = await res.text();
    let body = {};
    try { body = JSON.parse(text); } catch { /* risposta non JSON: pagina di errore Google */ }
    if (!res.ok || !body.ok) {
      const detail = body.error || (res.status === 401 || res.status === 403 || text.includes("accounts.google.com") || text.includes("ServiceLogin")
        ? "Google blocca l'accesso (401): in Apps Script la distribuzione deve avere accesso Chiunque ed Esegui come Me"
        : `risposta Google ${res.status}`);
      return { ok: false, configured: true, status: res.status, error: detail };
    }
    return { ok: true, configured: true, ...body };
  } catch (e) {
    return { ok: false, configured: true, error: String(e?.message || e) };
  } finally {
    clearTimeout(timer);
  }
}

// Diagnostica senza segreti: azione sconosciuta = segreto giusto;
// "non autorizzato" = segreto diverso tra Vercel e Apps Script.
export async function sheetsProbe() {
  if (!sheetsConfigured()) return { configured: false };
  const r = await sheetsWrite({ action: "ping" });
  return {
    configured: true,
    secretOk: r.ok || r.error === "azione sconosciuta",
    scriptVersion: r.version || 1,
    error: r.error || null,
    status: r.status || null,
  };
}
