import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeEbookDati, parsePagine, safeEbookSegment,
  sheetPersistedPagine, validateUploadCount,
} from "./_ebook.js";

test("pagine: array diventa stringa JSON per la colonna Anteprima", () => {
  const urls = ["https://example.com/pagina-01.jpg", "https://example.com/pagina-02.jpg"];
  const out = normalizeEbookDati({ titolo: "Prova", link: "", pagine: urls });
  assert.equal(out.dati.pagine, JSON.stringify(urls));
  assert.deepEqual(out.pagine, urls);
});

test("pagine: stringa JSON già pronta resta valida, vuota resta vuota", () => {
  const json = JSON.stringify(["https://example.com/a.jpg"]);
  assert.equal(normalizeEbookDati({ pagine: json }).dati.pagine, json);
  assert.equal(normalizeEbookDati({ pagine: [] }).dati.pagine, "[]");
  assert.deepEqual(parsePagine(""), []);
});

test("pagine: valori non validi rifiutati in italiano", () => {
  assert.match(normalizeEbookDati({ pagine: "non-json" }).error, /non valide/);
  assert.match(normalizeEbookDati({ pagine: ["javascript:alert(1)"] }).error, /non valide/);
  assert.match(normalizeEbookDati({ pagine: [42] }).error, /non valide/);
  const troppe = Array.from({ length: 251 }, (_, i) => `https://example.com/${i}.jpg`);
  assert.match(normalizeEbookDati({ pagine: troppe }).error, /Troppe pagine/);
});

test("pagine: senza campo pagine i dati non cambiano", () => {
  const dati = { titolo: "Etica Biblica", link: "https://canva.example" };
  assert.equal(normalizeEbookDati(dati).dati, dati);
});

test("script vecchio: ok senza conferma pagine = non persistite", () => {
  assert.equal(sheetPersistedPagine({ ok: true }), false);
  assert.equal(sheetPersistedPagine({ ok: true, campiScritti: ["titolo", "link"] }), false);
  assert.equal(sheetPersistedPagine({ ok: false, pagineScritte: true }), false);
});

test("script aggiornato: conferma pagine riconosciuta", () => {
  assert.equal(sheetPersistedPagine({ ok: true, pagineScritte: true }), true);
  assert.equal(sheetPersistedPagine({ ok: true, campiScritti: ["titolo", "pagine"] }), true);
});

test("caricamento: limiti pagine per PDF", () => {
  assert.deepEqual(validateUploadCount(30), { count: 30 });
  assert.match(validateUploadCount(0).error, /Nessuna pagina/);
  assert.match(validateUploadCount(201).error, /massimo 200/);
  assert.match(validateUploadCount("x").error, /Nessuna pagina/);
});

test("segmento percorso sicuro dal codice", () => {
  assert.equal(safeEbookSegment("etica-biblica"), "etica-biblica");
  assert.equal(safeEbookSegment("../Prova Ebook!"), "prova-ebook");
  assert.equal(safeEbookSegment(""), "ebook");
});
