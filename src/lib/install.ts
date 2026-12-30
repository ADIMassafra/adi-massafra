// Installazione PWA: cattura l'evento Android/Chrome appena possibile,
// prima che React monti la schermata di accesso, e lo conserva anche
// quando si passa dall'accesso alla home (il componente si rimonta).
export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let captureStarted = false;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

export function captureInstallPrompt() {
  if (captureStarted || typeof window === 'undefined') return;
  captureStarted = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    try { localStorage.setItem('adi-app-installata', '1'); } catch { /* ignore */ }
    notify();
  });
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function hasInstallPrompt(): boolean {
  return deferredPrompt !== null;
}

export function wasInstalled(): boolean {
  try { return localStorage.getItem('adi-app-installata') === '1'; } catch { return false; }
}

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  notify();
  await promptEvent.prompt();
  const choice = await promptEvent.userChoice;
  if (choice.outcome === 'accepted') {
    try { localStorage.setItem('adi-app-installata', '1'); } catch { /* ignore */ }
    notify();
  }
  return choice.outcome;
}

export function isAndroidDevice(): boolean {
  return /android/i.test(navigator.userAgent);
}

export function isIOSDevice(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
