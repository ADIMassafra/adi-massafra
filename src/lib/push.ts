// Notifiche push: registrazione service worker e iscrizione del dispositivo.
import { supabase } from "./supabase";
import { getDeviceId } from "./device";
const FALLBACK_VAPID_PUBLIC_KEY = "BLL31b7Qeythu3pb8U0rsMslDzpOE5bT6AYu9oMjw09HmHixqQtvPCDT2KuLLI2dT1MiVyHp_kijTshLlb1I9jo";
export const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined) || FALLBACK_VAPID_PUBLIC_KEY;

export type PushState = "unsupported" | "default" | "granted" | "denied" | "subscribed";

export function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
export function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
}
export function isIOS(): boolean { return /iphone|ipad|ipod/i.test(navigator.userAgent); }

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try { return await navigator.serviceWorker.register("/sw.js", { scope: "/" }); } catch { return null; }
}

export async function currentPushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "default") return "default";
  const reg = await registerServiceWorker();
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return sub ? "subscribed" : "granted";
}

/** Da chiamare SOLO dopo il tocco dell'utente sul pulsante (regola dei browser). */
export async function enableNotifications(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "denied" : "default";
  const reg = await registerServiceWorker();
  if (!reg) throw new Error("Service worker non disponibile");
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
    });
  }
  const { data: { session } } = supabase
    ? await supabase.auth.getSession()
    : { data: { session: null } };
  const res = await fetch("/api/subscribe", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
    },
    body: JSON.stringify({ subscription: sub.toJSON(), userAgent: navigator.userAgent, deviceId: getDeviceId() }),
  });
  if (!res.ok) throw new Error("Iscrizione notifiche non riuscita");
  localStorage.setItem("adi-notifiche", "attive");
  return "subscribed";
}

/** Se il permesso è già concesso, rinnova/salva l'iscrizione in silenzio. */
export async function ensureSubscribed(): Promise<void> {
  try {
    if (!pushSupported() || Notification.permission !== "granted") return;
    await enableNotifications();
  } catch { /* riproverà alla prossima apertura */ }
}

/**
 * Account uscito, non autorizzato o collegato a un altro dispositivo:
 * cancella dal server l'iscrizione push di questo telefono, così non
 * riceve nessuna notifica anche se l'app resta installata. Non toglie
 * il permesso del browser: un successivo accesso autorizzato sullo
 * stesso dispositivo ricollega le notifiche in automatico.
 */
export async function removePushRegistration(): Promise<void> {
  try {
    if (!pushSupported()) return;
    const reg = await registerServiceWorker();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    await fetch("/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "unregister", endpoint: sub.endpoint }),
    });
    localStorage.removeItem("adi-notifiche");
  } catch { /* il server cancella comunque le iscrizioni non autorizzate */ }
}
