// Badge Novità per utente su questo dispositivo.
// - Nuovo membro/dispositivo: baseline al primo accesso autorizzato;
//   contenuti già presenti allora niente badge, inserimenti/modifiche
//   successivi badge finché non vengono toccati.
// - Punto zero di Ezio: baseline all'istante dichiarato, anche se il
//   dispositivo riapre dopo: contenuti precedenti niente badge,
//   successivi badge (salvo già toccati).
export interface SeenState {
  baselineVersion: string;
  baselineAt: string;
  snapshotReady: boolean;
  migrated: boolean;
  initial: Record<string, string>;
  seen: Record<string, string>;
}

export const PUNTO_ZERO_AT = '2027-01-01T19:18:00+01:00';

const time = (value: string) => {
  const t = Date.parse(value);
  return Number.isFinite(t) ? t : null;
};

export function newSeenState(baselineVersion: string, nowIso: string): SeenState {
  return {
    baselineVersion,
    baselineAt: nowIso,
    snapshotReady: false,
    migrated: false,
    initial: {},
    seen: {},
  };
}

export function migratedSeenState(
  baselineVersion: string,
  seen: Record<string, string>,
): SeenState {
  return {
    baselineVersion,
    baselineAt: PUNTO_ZERO_AT,
    snapshotReady: true,
    migrated: true,
    initial: {},
    seen: { ...seen },
  };
}

// Nuovo punto zero futuro: sposta solo la baseline, conserva i tocchi.
export function applyPuntoZero(state: SeenState, baselineVersion: string): SeenState {
  if (state.baselineVersion === baselineVersion) return state;
  return {
    ...state,
    baselineVersion,
    baselineAt: PUNTO_ZERO_AT,
    snapshotReady: true,
    migrated: true,
    initial: {},
  };
}

export function snapshotSeen(
  state: SeenState,
  items: Array<{ codice: string; aggiornato: string }>,
): SeenState {
  if (state.snapshotReady) return state;
  const baseline = time(state.baselineAt) ?? 0;
  const initial: Record<string, string> = {};
  const seen: Record<string, string> = { ...state.seen };
  for (const item of items) {
    initial[item.codice] = item.aggiornato;
    const t = time(item.aggiornato);
    // Già presente al primo accesso: visto. Inserito dopo il primo
    // accesso (anche mentre caricava): resta novità.
    if (t === null || t <= baseline) seen[item.codice] = item.aggiornato;
  }
  return { ...state, snapshotReady: true, initial, seen };
}

export function isNewItem(
  state: SeenState | null,
  codice: string,
  aggiornato: string,
): boolean {
  if (!state || !state.snapshotReady || !aggiornato || aggiornato === 'default') return false;
  if (state.seen[codice] === aggiornato) return false;
  const t = time(aggiornato);
  const baseline = time(state.baselineAt) ?? 0;
  if (t !== null && t > baseline) return true;
  if (state.migrated) return false;
  // Timestamp assente/non valido: novità solo se non era così al
  // primo accesso (nuovo codice o valore cambiato dopo).
  return state.initial[codice] !== aggiornato;
}

export function markSeen(state: SeenState, codice: string, aggiornato: string): SeenState {
  if (state.seen[codice] === aggiornato) return state;
  return { ...state, seen: { ...state.seen, [codice]: aggiornato } };
}
