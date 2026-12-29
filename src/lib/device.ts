// Identificativo casuale di questo browser/dispositivo. Il server ne
// conserva solo l'impronta: serve a collegare ogni lettore a un solo
// dispositivo finché il proprietario non fa il reset.
export function getDeviceId(): string {
  const key = 'adi-device-id';
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing)) return existing;
    const created = crypto.randomUUID().replace(/-/g, '');
    localStorage.setItem(key, created);
    return created;
  } catch {
    return 'dispositivo-non-memorizzato';
  }
}
