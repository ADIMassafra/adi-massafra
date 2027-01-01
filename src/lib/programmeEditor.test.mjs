import test from "node:test";
import assert from "node:assert/strict";
import {
  initialProgrammeTitle, programmeTitleAfterIcons, programmeUnchanged,
} from "./programmeEditor.ts";

const NAMES = {
  culto: "Culto",
  "classe-biblica": "Classe Biblica",
  preghiera: "Preghiera",
};

// Predefinito del venerdì: titolo «Studio Biblico», icona Classe Biblica.
const venerdi = {
  codice: "default-2027-01-08-studio-biblico", data: "2027-01-08", ora: "18:30",
  attivita: "Studio Biblico", icone: ["classe-biblica"],
  aggiornato: "default", predefinito: true,
};

test("venerdì predefinito: aggiungi Culto e togli Classe Biblica, il titolo diventa Culto", () => {
  const start = initialProgrammeTitle(venerdi, NAMES);
  assert.equal(start.attivita, "Studio Biblico");
  assert.equal(start.automatica, true);
  const entrambe = programmeTitleAfterIcons(
    ["classe-biblica", "culto"], start.attivita, start.automatica, NAMES, start.aliasStudioBiblico);
  assert.equal(entrambe, "Studio Biblico – Culto");
  const soloCulto = programmeTitleAfterIcons(
    ["culto"], entrambe, start.automatica, NAMES, start.aliasStudioBiblico);
  assert.equal(soloCulto, "Culto");
});

test("venerdì predefinito: togli Classe Biblica e metti Culto, il titolo diventa Culto", () => {
  const start = initialProgrammeTitle(venerdi, NAMES);
  const nessuna = programmeTitleAfterIcons(
    [], start.attivita, start.automatica, NAMES, start.aliasStudioBiblico);
  assert.equal(nessuna, "");
  assert.equal(programmeTitleAfterIcons(
    ["culto"], nessuna, start.automatica, NAMES, start.aliasStudioBiblico), "Culto");
});

test("tornando alla sola Classe Biblica il titolo torna Studio Biblico (invariato)", () => {
  const start = initialProgrammeTitle(venerdi, NAMES);
  const conCulto = programmeTitleAfterIcons(
    ["classe-biblica", "culto"], start.attivita, start.automatica, NAMES, start.aliasStudioBiblico);
  const indietro = programmeTitleAfterIcons(
    ["classe-biblica"], conCulto, start.automatica, NAMES, start.aliasStudioBiblico);
  assert.equal(indietro, "Studio Biblico");
  assert.equal(programmeUnchanged(venerdi, { ...venerdi, attivita: indietro }), true);
});

test("vecchio salvataggio col bug: Studio Biblico con icona Culto si allinea a Culto", () => {
  const salvato = { ...venerdi, aggiornato: "2027-01-01T15:00:00.000Z", predefinito: undefined, icone: ["culto"] };
  const start = initialProgrammeTitle(salvato, NAMES);
  assert.equal(start.attivita, "Culto");
  assert.equal(start.automatica, true);
  // È una vera modifica rispetto a quanto salvato: il salvataggio scrive.
  assert.equal(programmeUnchanged(salvato, { ...salvato, attivita: start.attivita }), false);
});

test("titolo scritto a mano non viene sovrascritto dalle icone", () => {
  const manuale = {
    codice: "default-2027-01-01-studio-biblico", data: "2027-01-01", ora: "18:30",
    attivita: "Culto di inizio anno 2027", icone: ["culto"],
    aggiornato: "2027-01-01T15:15:55.685Z",
  };
  const start = initialProgrammeTitle(manuale, NAMES);
  assert.equal(start.attivita, "Culto di inizio anno 2027");
  assert.equal(start.automatica, false);
  assert.equal(programmeTitleAfterIcons(
    ["culto", "preghiera"], start.attivita, start.automatica, NAMES, start.aliasStudioBiblico),
  "Culto di inizio anno 2027");
});

test("titolo personalizzato su occorrenza predefinita resta a mano", () => {
  const personalizzato = {
    ...venerdi, attivita: "Culto di inizio anno 2027", icone: ["culto"],
    aggiornato: "2027-01-01T15:15:55.685Z",
  };
  const start = initialProgrammeTitle(personalizzato, NAMES);
  assert.equal(start.attivita, "Culto di inizio anno 2027");
  assert.equal(start.automatica, false);
});

test("predefinito Preghiera/Culto: il titolo segue le icone come prima", () => {
  const mercoledi = { ...venerdi, attivita: "Preghiera", icone: ["preghiera"] };
  const start = initialProgrammeTitle(mercoledi, NAMES);
  assert.equal(start.automatica, true);
  assert.equal(programmeTitleAfterIcons(
    ["culto"], "Preghiera", start.automatica, NAMES, start.aliasStudioBiblico), "Culto");
});

test("nuovo programma: titolo vuoto segue le icone, Classe Biblica resta Classe Biblica", () => {
  const start = initialProgrammeTitle({}, NAMES);
  assert.equal(start.automatica, true);
  assert.equal(programmeTitleAfterIcons(
    ["classe-biblica"], "", start.automatica, NAMES, start.aliasStudioBiblico), "Classe Biblica");
});

test("salvataggio invariato riconosciuto, vera modifica no", () => {
  assert.equal(programmeUnchanged(venerdi, { ...venerdi }), true);
  assert.equal(programmeUnchanged(venerdi, { ...venerdi, luogo: "  " }), true);
  assert.equal(programmeUnchanged(venerdi, { ...venerdi, attivita: "Culto", icone: ["culto"] }), false);
  assert.equal(programmeUnchanged(venerdi, { ...venerdi, ora: "19:00" }), false);
  assert.equal(programmeUnchanged(venerdi, { ...venerdi, straordinario: true }), false);
});
