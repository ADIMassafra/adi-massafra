import test from "node:test";
import assert from "node:assert/strict";
import {
  applyPuntoZero, isNewItem, markSeen, migratedSeenState, newSeenState, snapshotSeen,
} from "./seen.ts";

const V = "2027-01-01-1902-punto-zero";
const before = "2027-01-01T10:00:00.000Z";
const after = "2027-01-02T10:00:00.000Z";

test("nuovo membro: esistenti al primo accesso senza badge, successivi con badge finché toccati", () => {
  let s = newSeenState(V, "2027-01-03T10:00:00.000Z");
  s = snapshotSeen(s, [
    { codice: "vecchia", aggiornato: before },
    { codice: "recente-prima-accesso", aggiornato: after },
    { codice: "senza-data", aggiornato: "" },
  ]);
  assert.equal(isNewItem(s, "vecchia", before), false);
  assert.equal(isNewItem(s, "recente-prima-accesso", after), false);
  assert.equal(isNewItem(s, "nuova", "2027-01-04T10:00:00.000Z"), true);
  s = markSeen(s, "nuova", "2027-01-04T10:00:00.000Z");
  assert.equal(isNewItem(s, "nuova", "2027-01-04T10:00:00.000Z"), false);
  // Modifica successiva di un contenuto esistente: badge.
  assert.equal(isNewItem(s, "vecchia", "2027-01-05T10:00:00.000Z"), true);
});

test("inserito dopo primo accesso ma durante caricamento: badge", () => {
  let s = newSeenState(V, "2027-01-03T10:00:00.000Z");
  s = snapshotSeen(s, [{ codice: "appena", aggiornato: "2027-01-03T10:00:05.000Z" }]);
  assert.equal(isNewItem(s, "appena", "2027-01-03T10:00:05.000Z"), true);
});

test("punto zero preservato anche riaprendo dopo: prima niente, dopo badge", () => {
  const s = migratedSeenState(V, {});
  assert.equal(isNewItem(s, "prima", "2027-01-01T18:01:00+01:00"), false);
  assert.equal(isNewItem(s, "dopo", "2027-01-01T19:03:00+01:00"), true);
  const tapped = markSeen(s, "dopo", "2027-01-01T19:03:00+01:00");
  assert.equal(isNewItem(tapped, "dopo", "2027-01-01T19:03:00+01:00"), false);
});

test("nuovo punto zero sposta baseline senza perdere tocchi", () => {
  let s = migratedSeenState("vecchia", { x: after });
  s = applyPuntoZero(s, V);
  assert.equal(isNewItem(s, "x", after), false);
  assert.equal(isNewItem(s, "y", before), false);
});

test("default e vuoti mai badge", () => {
  const s = migratedSeenState(V, {});
  assert.equal(isNewItem(s, "d", "default"), false);
  assert.equal(isNewItem(s, "d", ""), false);
  assert.equal(isNewItem(null, "d", after), false);
});
