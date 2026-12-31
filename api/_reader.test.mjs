import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeMembers, OWNER_EMAIL } from "./_reader.js";

test("membri: lettori, collaboratori con scudo e proprietario in un unico elenco", () => {
  const members = mergeMembers(
    [
      { email: "lucia@esempio.it", nome: "Lucia", cognome: "Bianchi", deviceRegistered: true },
      { email: "mario@esempio.it", nome: "Mario", cognome: "Rossi", deviceRegistered: true },
    ],
    ["mario@esempio.it"],
    { [OWNER_EMAIL]: { nome: "Ezio", cognome: "Proprietario" } },
  );
  const byEmail = Object.fromEntries(members.map((m) => [m.email, m]));
  assert.equal(byEmail["lucia@esempio.it"].role, "reader");
  assert.equal(byEmail["lucia@esempio.it"].deviceRegistered, true);
  // Chi è collaboratore non resta legato a un solo dispositivo.
  assert.equal(byEmail["mario@esempio.it"].role, "collaborator");
  assert.equal(byEmail["mario@esempio.it"].deviceRegistered, false);
  // Il proprietario c'è sempre, anche senza riga lettore.
  assert.equal(byEmail[OWNER_EMAIL].role, "owner");
  assert.equal(members.length, 3);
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
