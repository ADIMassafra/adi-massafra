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

// Nome leggibile di questo dispositivo per la scheda membro.
export function getDeviceLabel(): string {
  const ua = navigator.userAgent || '';
  if (/iPad/i.test(ua)) return 'Tablet iPad';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/Android/i.test(ua)) {
    const tablet = /Tablet/i.test(ua) || !/Mobile/i.test(ua);
    const model = (ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/i)?.[1] || '').trim();
    const useful = model && !/^(K|wv|Mobile)$/i.test(model) ? ` (${model.slice(0, 40)})` : '';
    return tablet ? `Tablet Android${useful}` : `Telefono Android${useful}`;
  }
  if (/CrOS/i.test(ua)) return 'Computer Chromebook';
  if (/Windows/i.test(ua)) return 'Computer Windows';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Computer Mac';
  if (/Linux/i.test(ua)) return 'Computer Linux';
  return 'Dispositivo collegato';
}
