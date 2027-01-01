import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canRemoveMember, canResetDevice, canSetRole, effectiveAdminRole, mergeMembers, OWNER_EMAIL,
} from "./_reader.js";
import { isAuthorizedPushEntry } from "./_push.js";

test("membri: nomi, Pastore con icona camicia e cravatta, collaboratori con scudo, Ezio senza etichetta", () => {
  const members = mergeMembers(
    [
      { email: "lucia@esempio.it", nome: "Lucia", cognome: "Bianchi", deviceRegistered: true },
      { email: "mario@esempio.it", nome: "Mario", cognome: "Rossi", deviceRegistered: true },
      { email: "cosimo@esempio.it", nome: "Cosimo", cognome: "Motolese", deviceRegistered: true },
    ],
    ["mario@esempio.it"],
    { [OWNER_EMAIL]: { nome: "Nome", cognome: "Vecchio" } },
    { "cosimo@esempio.it": "pastor" },
  );
  const byEmail = Object.fromEntries(members.map((m) => [m.email, m]));
  assert.equal(byEmail["lucia@esempio.it"].role, "reader");
  assert.equal(byEmail["lucia@esempio.it"].deviceRegistered, true);
  // Chi è collaboratore non resta legato a un solo dispositivo.
  assert.equal(byEmail["mario@esempio.it"].role, "collaborator");
  assert.equal(byEmail["mario@esempio.it"].deviceRegistered, false);
  // Il Pastore è responsabile a tutti gli effetti, più dispositivi.
  assert.equal(byEmail["cosimo@esempio.it"].role, "pastor");
  assert.equal(byEmail["cosimo@esempio.it"].deviceRegistered, false);
  // Ezio c'è sempre come Ezio Pignatelli, qualunque profilo salvato.
  assert.equal(byEmail[OWNER_EMAIL].role, "owner");
  assert.equal(byEmail[OWNER_EMAIL].nome, "Ezio");
  assert.equal(byEmail[OWNER_EMAIL].cognome, "Pignatelli");
  assert.equal(members.length, 4);
});

test("membri: nome dal profilo e nessun duplicato", () => {
  const members = mergeMembers(
    [{ email: "anna@esempio.it", deviceRegistered: false }],
    ["anna@esempio.it", "anna@esempio.it", OWNER_EMAIL],
    { "anna@esempio.it": { nome: "Anna", cognome: "Russo" } },
  );
  assert.equal(members.filter((m) => m.email === "anna@esempio.it").length, 1);
  assert.equal(members.find((m) => m.email === "anna@esempio.it").nome, "Anna");
});

test("membri: rimosso o retrocesso non rientra dalla vecchia riga collaboratore", () => {
  const members = mergeMembers(
    [{ email: "retrocesso@esempio.it", nome: "Re", cognome: "Trocesso", deviceRegistered: false }],
    ["retrocesso@esempio.it", "rimosso@esempio.it"],
    {},
    {},
    ["retrocesso@esempio.it", "rimosso@esempio.it"],
  );
  const byEmail = Object.fromEntries(members.map((m) => [m.email, m]));
  // Retrocesso: resta membro. Rimosso del tutto: sparisce.
  assert.equal(byEmail["retrocesso@esempio.it"].role, "reader");
  assert.equal(byEmail["rimosso@esempio.it"], undefined);
});

test("gerarchia ruoli: Pastore solo Ezio, Collaboratore Ezio e Pastore", () => {
  // Assegnare/togliere Pastore: solo Ezio, mai su Ezio.
  assert.equal(canSetRole("owner", "reader", "pastor", true), true);
  assert.equal(canSetRole("owner", "pastor", "pastor", false), true);
  assert.equal(canSetRole("pastor", "reader", "pastor", true), false);
  assert.equal(canSetRole("pastor", "pastor", "pastor", false), false);
  assert.equal(canSetRole("collaborator", "reader", "pastor", true), false);
  assert.equal(canSetRole("owner", "owner", "pastor", true), false);
  // Collaboratore: Ezio e Pastore; collaboratori mai.
  assert.equal(canSetRole("owner", "reader", "collaborator", true), true);
  assert.equal(canSetRole("pastor", "reader", "collaborator", true), true);
  assert.equal(canSetRole("pastor", "collaborator", "collaborator", false), true);
  assert.equal(canSetRole("collaborator", "reader", "collaborator", true), false);
  assert.equal(canSetRole("reader", "reader", "collaborator", true), false);
  // Al Pastore non si toglie il Collaboratore: prima il Pastore.
  assert.equal(canSetRole("owner", "pastor", "collaborator", false), false);
  assert.equal(canSetRole("pastor", "pastor", "collaborator", false), false);
  assert.equal(canSetRole("owner", "owner", "collaborator", true), false);
});

test("gerarchia rimozione: Ezio tutti, Pastore collaboratori e membri, collaboratori solo membri", () => {
  assert.equal(canRemoveMember("owner", "pastor"), true);
  assert.equal(canRemoveMember("owner", "collaborator"), true);
  assert.equal(canRemoveMember("owner", "reader"), true);
  assert.equal(canRemoveMember("pastor", "collaborator"), true);
  assert.equal(canRemoveMember("pastor", "reader"), true);
  assert.equal(canRemoveMember("pastor", "pastor"), false);
  assert.equal(canRemoveMember("pastor", "owner"), false);
  assert.equal(canRemoveMember("collaborator", "reader"), true);
  assert.equal(canRemoveMember("collaborator", "collaborator"), false);
  assert.equal(canRemoveMember("collaborator", "pastor"), false);
  assert.equal(canRemoveMember("collaborator", "owner"), false);
  assert.equal(canRemoveMember("reader", "reader"), false);
  assert.equal(canRemoveMember("owner", "owner"), false);
});

test("reset dispositivo: Ezio, Pastore e collaboratori solo sui membri semplici", () => {
  assert.equal(canResetDevice("owner", "reader"), true);
  assert.equal(canResetDevice("pastor", "reader"), true);
  assert.equal(canResetDevice("collaborator", "reader"), true);
  assert.equal(canResetDevice("reader", "reader"), false);
  assert.equal(canResetDevice("owner", "collaborator"), false);
  assert.equal(canResetDevice("owner", "pastor"), false);
  assert.equal(canResetDevice("owner", "owner"), false);
  assert.equal(canResetDevice("pastor", "collaborator"), false);
  assert.equal(canResetDevice("collaborator", "collaborator"), false);
});

test("ruolo effettivo: server roles vincono, revoca chiude la vecchia riga", () => {
  assert.equal(effectiveAdminRole(OWNER_EMAIL, {}), "owner");
  assert.equal(effectiveAdminRole("p@esempio.it", { roles: { "p@esempio.it": "pastor" } }), "pastor");
  assert.equal(effectiveAdminRole("c@esempio.it", { roles: { "c@esempio.it": "collaborator" } }), "collaborator");
  assert.equal(effectiveAdminRole("c@esempio.it", { legacyCollaborators: ["c@esempio.it"] }), "collaborator");
  assert.equal(effectiveAdminRole("c@esempio.it", {
    legacyCollaborators: ["c@esempio.it"], revokedAdmins: ["c@esempio.it"],
  }), null);
  // Riassegnato dopo la revoca: il ruolo sul server riapre.
  assert.equal(effectiveAdminRole("c@esempio.it", {
    roles: { "c@esempio.it": "collaborator" },
    legacyCollaborators: ["c@esempio.it"], revokedAdmins: ["c@esempio.it"],
  }), "collaborator");
  assert.equal(effectiveAdminRole("m@esempio.it", {}), null);
});

test("push: il Pastore riceve come collaboratore, il rimosso no", () => {
  const collaborators = ["pastore@esempio.it", "collab@esempio.it"];
  assert.equal(isAuthorizedPushEntry(
    { email: "pastore@esempio.it", role: "pastor" }, {}, collaborators), true);
  assert.equal(isAuthorizedPushEntry(
    { email: "collab@esempio.it", role: "collaborator" }, {}, collaborators), true);
  assert.equal(isAuthorizedPushEntry(
    { email: "rimosso@esempio.it", role: "pastor" }, {}, collaborators), false);
  assert.equal(isAuthorizedPushEntry(
    { email: OWNER_EMAIL, role: "owner" }, {}, collaborators), true);
});
