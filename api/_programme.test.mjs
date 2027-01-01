import test from "node:test";
import assert from "node:assert/strict";
import { isDefaultProgrammeCode, isDefaultProgrammeDeletion } from "./_programme.js";

test("codice occorrenza predefinita riconosciuto, altri no", () => {
  assert.equal(isDefaultProgrammeCode("default-2027-01-08-studio-biblico"), true);
  assert.equal(isDefaultProgrammeCode("default-2027-01-06-preghiera"), true);
  assert.equal(isDefaultProgrammeCode("default-2027-01-10-culto"), true);
  assert.equal(isDefaultProgrammeCode("programmi-myae9zg7"), false);
  assert.equal(isDefaultProgrammeCode("default-studio-biblico"), false);
  assert.equal(isDefaultProgrammeCode(""), false);
  assert.equal(isDefaultProgrammeCode(undefined), false);
});

test("lapide solo per eliminazione di un'occorrenza predefinita", () => {
  assert.equal(isDefaultProgrammeDeletion({
    sezione: "programmi", codice: "default-2027-01-08-studio-biblico", eliminato: true,
  }), true);
  // Modifica di un'occorrenza: va nel foglio, nessuna lapide.
  assert.equal(isDefaultProgrammeDeletion({
    sezione: "programmi", codice: "default-2027-01-08-studio-biblico", eliminato: false,
  }), false);
  // Eliminazione di un programma normale: basta togliere la riga.
  assert.equal(isDefaultProgrammeDeletion({
    sezione: "programmi", codice: "programmi-myae9zg7", eliminato: true,
  }), false);
  assert.equal(isDefaultProgrammeDeletion({
    sezione: "comunicazioni", codice: "default-2027-01-08-x", eliminato: true,
  }), false);
  assert.equal(isDefaultProgrammeDeletion(null), false);
});
