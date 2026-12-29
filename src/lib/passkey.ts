// Blocco collaboratori con impronta / volto / PIN / segno del dispositivo
// (WebAuthn, chiave di piattaforma). Ogni dispositivo si attiva da solo:
// lo stesso collaboratore può attivarlo su telefono e tablet, con una
// chiave diversa per dispositivo, legata alla sua email autorizzata.
// La chiave privata non lascia mai il dispositivo; qui conserviamo solo
// l'identificativo della credenziale e la chiave pubblica, per verificare
// la firma a ogni sblocco. Disattivando, l'app dimentica la credenziale
// su questo dispositivo (il ritorno al comportamento precedente è totale).

type StoredPasskey = {
  credentialId: string; // base64url
  publicKey: string; // SPKI, base64url
  algorithm: number; // COSE: -7 ES256, -257 RS256
  email: string;
  createdAt: string;
};

const keyFor = (email: string) => `adi-passkey:${email.trim().toLowerCase()}`;

const toB64Url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromB64Url = (s: string): Uint8Array => {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};

export function passkeySupported(): boolean {
  return typeof window !== 'undefined'
    && window.isSecureContext
    && 'PublicKeyCredential' in window
    && Boolean(navigator.credentials?.create)
    && Boolean(navigator.credentials?.get);
}

export async function platformAuthenticatorAvailable(): Promise<boolean> {
  if (!passkeySupported()) return false;
  try {
    const PKC = window.PublicKeyCredential as unknown as {
      isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>;
    };
    return PKC.isUserVerifyingPlatformAuthenticatorAvailable
      ? await PKC.isUserVerifyingPlatformAuthenticatorAvailable()
      : true;
  } catch {
    return false;
  }
}

export function storedPasskey(email: string | null | undefined): StoredPasskey | null {
  if (!email) return null;
  try {
    const raw = localStorage.getItem(keyFor(email));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredPasskey;
    return parsed.credentialId && parsed.publicKey ? parsed : null;
  } catch {
    return null;
  }
}

export function removePasskey(email: string): void {
  try { localStorage.removeItem(keyFor(email)); } catch { /* ignore */ }
}

const randomChallenge = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));

export async function enrollPasskey(email: string): Promise<void> {
  if (!passkeySupported()) {
    throw new Error('Questo dispositivo o browser non supporta lo sblocco con impronta/PIN.');
  }
  const normalized = email.trim().toLowerCase();

  // Ogni dispositivo deve avere una credenziale indipendente. Prima
  // l'identificativo utente WebAuthn era l'email, uguale su telefono e
  // tablet: con le passkey sincronizzate (Google Password Manager) il
  // secondo dispositivo vedeva la credenziale del primo e non lasciava
  // crearne una sua. Ora l'identificativo è casuale e diverso a ogni
  // attivazione, e la chiave è legata a questo dispositivo
  // (residentKey "discouraged": non sincronizzata, non sostituisce
  // quella degli altri dispositivi dello stesso collaboratore).
  const createOnThisDevice = async (residentKey: ResidentKeyRequirement) => {
    const userId = crypto.getRandomValues(new Uint8Array(32));
    return navigator.credentials.create({
      publicKey: {
        challenge: randomChallenge() as BufferSource,
        rp: { name: 'ADI Massafra', id: window.location.hostname },
        user: {
          id: userId as BufferSource,
          name: normalized,
          displayName: normalized,
        },
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          residentKey,
          userVerification: 'required',
        },
        attestation: 'none',
        timeout: 60000,
      },
    }) as Promise<PublicKeyCredential | null>;
  };

  let credential: PublicKeyCredential | null;
  try {
    credential = await createOnThisDevice('discouraged');
  } catch (e) {
    const name = e instanceof DOMException ? e.name : '';
    // Alcuni dispositivi rifiutano la chiave non residente o segnalano
    // una credenziale già presente: si riprova una volta con chiave
    // residente ma sempre con identificativo nuovo, così anche il
    // secondo dispositivo ottiene la sua impronta/PIN. Se invece
    // l'utente annulla (NotAllowedError) non si riprova.
    if (name !== 'InvalidStateError' && name !== 'NotSupportedError' && name !== 'ConstraintError') {
      throw new Error(name === 'NotAllowedError'
        ? 'Attivazione annullata o non riuscita: riprova e conferma con impronta/PIN di questo dispositivo, oppure continua con la password.'
        : 'Attivazione non riuscita su questo dispositivo: riprova, oppure continua con la password.');
    }
    try {
      credential = await createOnThisDevice('preferred');
    } catch {
      throw new Error('Attivazione non riuscita su questo dispositivo: riprova e conferma con impronta/PIN di questo dispositivo, oppure continua con la password.');
    }
  }
  if (!credential) throw new Error('Attivazione non riuscita: riprova.');
  const response = credential.response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null;
    getPublicKeyAlgorithm?: () => number;
  };
  const publicKey = response.getPublicKey?.();
  const algorithm = response.getPublicKeyAlgorithm?.();
  if (!publicKey || (algorithm !== -7 && algorithm !== -257)) {
    throw new Error('Attivazione non riuscita su questo dispositivo: puoi continuare con la password.');
  }
  const stored: StoredPasskey = {
    credentialId: toB64Url(credential.rawId),
    publicKey: toB64Url(publicKey),
    algorithm,
    email: normalized,
    createdAt: new Date().toISOString(),
  };
  localStorage.setItem(keyFor(normalized), JSON.stringify(stored));
}

// Firma ECDSA WebAuthn è ASN.1 DER; WebCrypto vuole r||s grezzi (32+32).
function derToRaw(der: Uint8Array): Uint8Array {
  let offset = 2; // SEQUENCE + lunghezza
  if (der[1] & 0x80) offset += der[1] & 0x7f;
  const readInt = (): Uint8Array => {
    // INTEGER tag + lunghezza + valore
    const len = der[offset + 1];
    let value = der.slice(offset + 2, offset + 2 + len);
    offset += 2 + len;
    while (value.length > 32 && value[0] === 0) value = value.slice(1);
    const out = new Uint8Array(32);
    out.set(value, 32 - value.length);
    return out;
  };
  const r = readInt();
  const s = readInt();
  const raw = new Uint8Array(64);
  raw.set(r, 0); raw.set(s, 32);
  return raw;
}

export async function verifyPasskey(email: string): Promise<boolean> {
  const stored = storedPasskey(email);
  if (!stored || !passkeySupported()) return false;
  const challenge = randomChallenge();
  const credential = await navigator.credentials.get({
    publicKey: {
      challenge: challenge as BufferSource,
      rpId: window.location.hostname,
      allowCredentials: [{
        type: 'public-key',
        id: fromB64Url(stored.credentialId) as BufferSource,
        transports: ['internal'],
      }],
      userVerification: 'required',
      timeout: 60000,
    },
  }) as PublicKeyCredential | null;
  if (!credential || toB64Url(credential.rawId) !== stored.credentialId) return false;
  const response = credential.response as AuthenticatorAssertionResponse;

  // clientDataJSON: tipo, challenge e origine devono corrispondere.
  const clientData = JSON.parse(new TextDecoder().decode(response.clientDataJSON)) as {
    type?: string; challenge?: string; origin?: string;
  };
  if (clientData.type !== 'webauthn.get') return false;
  if (clientData.challenge !== toB64Url(challenge)) return false;
  if (clientData.origin !== window.location.origin) return false;

  // authenticatorData: hash RP + presenza utente + verifica utente (UV).
  const authData = new Uint8Array(response.authenticatorData);
  if (authData.length < 37) return false;
  const rpHash = new Uint8Array(await crypto.subtle.digest(
    'SHA-256', new TextEncoder().encode(window.location.hostname)));
  if (!rpHash.every((b, i) => authData[i] === b)) return false;
  const flags = authData[32];
  if (!(flags & 0x01)) return false; // user present
  if (!(flags & 0x04)) return false; // user verified (impronta/PIN/segno)

  // Firma su authenticatorData || SHA-256(clientDataJSON).
  const clientHash = new Uint8Array(await crypto.subtle.digest('SHA-256', response.clientDataJSON));
  const signed = new Uint8Array(authData.length + clientHash.length);
  signed.set(authData, 0); signed.set(clientHash, authData.length);

  const spki = fromB64Url(stored.publicKey);
  if (stored.algorithm === -7) {
    const key = await crypto.subtle.importKey(
      'spki', spki as BufferSource, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' }, key,
      derToRaw(new Uint8Array(response.signature)) as BufferSource, signed as BufferSource);
  }
  const key = await crypto.subtle.importKey(
    'spki', spki as BufferSource, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify(
    { name: 'RSASSA-PKCS1-v1_5' }, key, response.signature, signed as BufferSource);
}
