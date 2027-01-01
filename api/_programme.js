// Programmi predefiniti settimanali (Preghiera mercoledì, Studio
// Biblico venerdì, Culto domenica): nell'app hanno codice
// «default-<data>-<nome>», uno per occorrenza, e non stanno nel
// foglio finché non vengono modificati.
//
// Modificare un'occorrenza scrive una riga nel foglio con lo stesso
// codice: sostituisce solo quella data, le altre occorrenze
// predefinite restano. Eliminarla invece deve lasciare una
// «lapide» (override eliminato su Supabase): cancellando solo la
// riga del foglio, il predefinito generato dall'app ricomparirebbe
// al ricaricamento. La lapide nasconde solo quel codice, cioè solo
// quella data; i venerdì/mercoledì/domeniche futuri restano.
export function isDefaultProgrammeCode(codice) {
  return /^default-\d{4}-\d{2}-\d{2}-/.test(String(codice || ""));
}

export function isDefaultProgrammeDeletion(row) {
  return Boolean(row)
    && row.sezione === "programmi"
    && Boolean(row.eliminato)
    && isDefaultProgrammeCode(row.codice);
}
