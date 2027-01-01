import test from "node:test";
import assert from "node:assert/strict";
import { selectPastProgrammes, romeNow } from "./_cleanup.js";

// Intestazioni reali dopo la chiaritura del 2026-12-30: era il
// confronto con l'intestazione intera a far fallire la pulizia.
const HEADERS = [
  "Codice (automatico)", "Data", "Ora", "Attività (nome programma)",
  "Luogo (facoltativo)", "Nota (facoltativa)", "Aggiornato il (automatico)",
  "Straordinario 📌 (Sì / vuoto)", "Icone (automatiche)",
  "Iscrizione (Sì / vuoto)", "Tieni in archivio (Sì / vuoto)",
];
const row = (codice, data, archivio = "") => {
  const r = Array(HEADERS.length).fill("");
  r[0] = codice; r[1] = data; r[3] = "Programma"; r[10] = archivio;
  return r;
};
const TODAY = "2027-01-01";

test("passato senza spunta cancellato, con spunta archiviato nel foglio", () => {
  const { eligible, kept, error } = selectPastProgrammes({
    headers: HEADERS, today: TODAY,
    rows: [row("agape-30", "2026-12-30"), row("culto-27", "2026-12-27", "Sì")],
  });
  assert.equal(error, undefined);
  assert.deepEqual(eligible.map((p) => p.codice), ["agape-30"]);
  assert.deepEqual(kept.map((p) => [p.codice, p.reason]), [["culto-27", "in-archivio"]]);
});

test("oggi e futuri mai toccati (Culto 01/01 compreso)", () => {
  const { eligible, kept } = selectPastProgrammes({
    headers: HEADERS, today: TODAY,
    rows: [
      row("default-2027-01-01-studio-biblico", "2027-01-01"),
      row("oggi-normale", "2027-01-01"),
      row("futuro", "2027-01-06"),
    ],
  });
  assert.deepEqual(eligible, []);
  assert.equal(kept.length, 3);
});

test("occorrenze predefinite passate mai pulite", () => {
  const { eligible, kept } = selectPastProgrammes({
    headers: HEADERS, today: TODAY,
    rows: [row("default-2026-12-30-preghiera", "2026-12-30")],
  });
  assert.deepEqual(eligible, []);
  assert.equal(kept[0].reason, "predefinito");
});

test("date italiane e gviz riconosciute", () => {
  const { eligible } = selectPastProgrammes({
    headers: HEADERS, today: TODAY,
    rows: [row("a", "30/12/2026"), row("b", "Date(2026,11,31)")],
  });
  assert.deepEqual(eligible.map((p) => p.codice), ["a", "b"]);
});

test("struttura non riconosciuta: errore e nessuna cancellazione", () => {
  const { eligible, error } = selectPastProgrammes({
    headers: ["Codice", "Data", "Attività"], today: TODAY,
    rows: [["x", "2026-12-30", "Agape"]],
  });
  assert.ok(error);
  assert.deepEqual(eligible, []);
});

test("override Supabase: passato senza spunta cancellato, spunta vince sul foglio", () => {
  const { eligible, kept } = selectPastProgrammes({
    headers: HEADERS, today: TODAY,
    rows: [row("nel-foglio", "2026-12-29")],
    overrides: [
      { sezione: "programmi", codice: "solo-override", eliminato: false, dati: { data: "2026-12-28", archivio: false } },
      { sezione: "programmi", codice: "nel-foglio", eliminato: false, dati: { archivio: true } },
      { sezione: "programmi", codice: "gia-eliminato", eliminato: true, dati: { data: "2026-12-01" } },
    ],
  });
  assert.deepEqual(eligible.map((p) => p.codice), ["solo-override"]);
  assert.deepEqual(kept.map((p) => p.codice), ["nel-foglio"]);
});

test("ora di Roma per il via alle 00:05", () => {
  // 2027-01-01T23:10Z = 2027-01-02 00:10 a Roma (CET).
  assert.deepEqual(romeNow(new Date("2027-01-01T23:10:00Z")), { date: "2027-01-02", minutes: 10 });
  assert.deepEqual(romeNow(new Date("2027-01-01T17:00:00Z")), { date: "2027-01-01", minutes: 18 * 60 });
});
