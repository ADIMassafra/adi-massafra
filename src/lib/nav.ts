// Navigazione preservata al ricaricamento (pull-to-refresh):
// sezione e pagina aperta vivono nell'URL (?sezione=…&dettaglio=…),
// così trascinando giù per ricaricare si resta dove si era, invece
// di tornare alla home. Come riserva, l'ultima navigazione è anche
// in sessionStorage e viene ripristinata solo se il browser ha
// ricaricato la pagina senza parametri (tipo di navigazione "reload"):
// un'apertura nuova dal link o dall'icona parte sempre dalla home.
const KEY = 'adi-nav';

export function currentParams(): URLSearchParams {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('sezione')) {
    try {
      const nav = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      if (nav?.type === 'reload') {
        const saved = sessionStorage.getItem(KEY);
        if (saved) return new URLSearchParams(saved);
      }
    } catch {
      /* storage/performance non disponibili: si parte dalla home */
    }
  }
  return params;
}

export function updateNav(updates: Record<string, string | null>): void {
  try {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(updates)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    history.replaceState(null, '', url.pathname + url.search + url.hash);
    sessionStorage.setItem(KEY, url.searchParams.toString());
  } catch {
    /* URL/storage non disponibili: la navigazione resta in memoria */
  }
}
