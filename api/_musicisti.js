import { createHash, timingSafeEqual } from "crypto";

// Password Musicisti: nel codice sta solo l'hash SHA-256 (lo stesso
// del cancello nell'app), mai la password in chiaro. Il musicista la
// scrive una volta: il server verifica l'hash e rilascia una prova
// firmata (legata alla sua email, con scadenza) che il dispositivo
// conserva, così i salvataggi successivi non la richiedono più e
// nessuna password resta salvata sul telefono. I dispositivi che
// avevano già lo sblocco ricordato (solo un sì/no locale, senza
// prova) la riscrivono una sola volta al primo salvataggio.
// Limite noto: gli accordi sono già nel foglio condiviso e il
// cancello è solo nell'app; questa prova impedisce però a un lettore
// autorizzato senza password musicisti di cambiare la tonalità.
export const MUSICISTI_PASSWORD_HASH =
  "80c449a38c222d3f9303bfb98f77782ed07b471dad368a9bd6fcbca3719761ef";

const sha256 = (text) => createHash("sha256").update(String(text)).digest("hex");

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function verifyMusicistiPassword(password, hash = MUSICISTI_PASSWORD_HASH) {
  if (!password || typeof password !== "string") return false;
  return safeEqual(sha256(password), hash);
}

// Prova firmata con la chiave server (stesso principio di
// deviceHash in _reader.js): chi la possiede ha dimostrato di
// conoscere la password musicisti per quell'email.
const pepper = () => process.env.SUPABASE_SERVICE_ROLE_KEY || "adi-massafra";
const PROOF_DAYS = 365;

export function issueMusicistiProof(email, now = Date.now()) {
  const expiry = now + PROOF_DAYS * 24 * 60 * 60 * 1000;
  const sig = sha256(`musicisti:${String(email).toLowerCase()}:${expiry}:${pepper()}`);
  return `v1.${expiry}.${sig}`;
}

export function verifyMusicistiProof(email, proof, now = Date.now()) {
  if (!email || typeof proof !== "string") return false;
  const parts = proof.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const expiry = Number(parts[1]);
  if (!Number.isFinite(expiry) || expiry < now) return false;
  const sig = sha256(`musicisti:${String(email).toLowerCase()}:${expiry}:${pepper()}`);
  return safeEqual(sig, parts[2]);
}

// Salvataggio di sola trasposizione di un cantico: nessun altro
// campo può passare da questa strada (il resto si salva solo da
// responsabile, come prima).
export function isTranspositionOnly(body) {
  return Boolean(
    body
    && !body.action
    && body.sezione === "cantici"
    && body.codice
    && !body.eliminato
    && body.dati
    && typeof body.dati === "object"
    && Object.keys(body.dati).length === 1
    && Number.isInteger(body.dati.trasposizione),
  );
}

// Chi può salvare la tonalità per tutti: il proprietario sempre;
// lettori autorizzati e collaboratori solo con la prova (o la
// password) musicisti. `auth` è l'esito di checkReaderAccess:
// senza accesso autorizzato all'app non si arriva nemmeno qui.
export function musicistiSaveDecision(auth, body) {
  if (!auth || auth.error) {
    return { allowed: false, status: auth?.status || 403, error: auth?.error || "email non autorizzata", code: auth?.code };
  }
  if (auth.role === "owner" || auth.isOwner) return { allowed: true, via: "owner" };
  if (body?.musicistiPassword) {
    return verifyMusicistiPassword(body.musicistiPassword)
      ? { allowed: true, via: "password" }
      : { allowed: false, status: 403, error: "Password musicisti errata. Riprova.", code: "musicisti-password" };
  }
  if (verifyMusicistiProof(auth.email, body?.musicistiProof)) {
    return { allowed: true, via: "proof" };
  }
  return {
    allowed: false,
    status: 403,
    error: "Inserisci di nuovo la password musicisti per salvare la tonalità.",
    code: "musicisti-proof",
  };
}
