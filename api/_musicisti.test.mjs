import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";
import {
  isTranspositionOnly, issueMusicistiProof, musicistiSaveDecision,
  verifyMusicistiPassword, verifyMusicistiProof,
} from "./_musicisti.js";

const sha256 = (t) => createHash("sha256").update(t).digest("hex");
const reader = { email: "musicista@example.com", role: "reader" };
const collaborator = { email: "collab@example.com", role: "collaborator" };
const owner = { email: "proprietario@example.com", role: "owner", isOwner: true };
const body = { sezione: "cantici", codice: "inno-1", dati: { trasposizione: 2 } };

test("password musicisti: hash verificato, password errata rifiutata", () => {
  assert.equal(verifyMusicistiPassword("prova", sha256("prova")), true);
  assert.equal(verifyMusicistiPassword("sbagliata", sha256("prova")), false);
  assert.equal(verifyMusicistiPassword(""), false);
  assert.equal(verifyMusicistiPassword(undefined), false);
});

test("prova firmata: valida per la sua email, non per altri né manomessa/scaduta", () => {
  const proof = issueMusicistiProof(reader.email);
  assert.equal(verifyMusicistiProof(reader.email, proof), true);
  assert.equal(verifyMusicistiProof("altro@example.com", proof), false);
  assert.equal(verifyMusicistiProof(reader.email, `${proof}x`), false);
  assert.equal(verifyMusicistiProof(reader.email, "v1.123.abc"), false);
  const old = issueMusicistiProof(reader.email, Date.now() - 400 * 24 * 60 * 60 * 1000);
  assert.equal(verifyMusicistiProof(reader.email, old), false);
});

test("musicista con prova salva la tonalità", () => {
  const proof = issueMusicistiProof(reader.email);
  assert.deepEqual(
    musicistiSaveDecision(reader, { ...body, musicistiProof: proof }),
    { allowed: true, via: "proof" },
  );
  const collabProof = issueMusicistiProof(collaborator.email);
  assert.equal(
    musicistiSaveDecision(collaborator, { ...body, musicistiProof: collabProof }).allowed,
    true,
  );
});

test("senza prova: lettore e collaboratore rifiutati 403, proprietario sempre", () => {
  const noProof = musicistiSaveDecision(reader, body);
  assert.equal(noProof.allowed, false);
  assert.equal(noProof.status, 403);
  assert.equal(noProof.code, "musicisti-proof");
  assert.equal(musicistiSaveDecision(collaborator, body).allowed, false);
  assert.deepEqual(musicistiSaveDecision(owner, body), { allowed: true, via: "owner" });
});

test("non autorizzato all'app: rifiutato prima della prova", () => {
  const denied = { error: "richiesta in attesa di autorizzazione", status: 403, code: "pending" };
  const proof = issueMusicistiProof(reader.email);
  const decision = musicistiSaveDecision(denied, { ...body, musicistiProof: proof });
  assert.equal(decision.allowed, false);
  assert.equal(decision.status, 403);
  assert.equal(musicistiSaveDecision(null, body).allowed, false);
});

test("solo trasposizione: altri campi o eliminazione non passano da qui", () => {
  assert.equal(isTranspositionOnly(body), true);
  assert.equal(isTranspositionOnly({ ...body, dati: { trasposizione: 2, titolo: "X" } }), false);
  assert.equal(isTranspositionOnly({ ...body, dati: { titolo: "X" } }), false);
  assert.equal(isTranspositionOnly({ ...body, eliminato: true }), false);
  assert.equal(isTranspositionOnly({ ...body, sezione: "programmi" }), false);
  assert.equal(isTranspositionOnly({ ...body, dati: { trasposizione: 1.5 } }), false);
  assert.equal(isTranspositionOnly({ ...body, action: "reorder" }), false);
  assert.equal(isTranspositionOnly(null), false);
});
