// ADI Massafra — scrittura dell'app esterna nei fogli Google condivisi.
// Gira come Ezio. Protetto dal segreto WEBHOOK_SECRET (Proprietà script),
// lo stesso valore va su Vercel come GOOGLE_SHEETS_WEBHOOK_SECRET.
var CONTENUTI_ID = '1uL6nQG41AJvlfla0KkglW5x_kcuWX_Znq9_ZGLEIG6Y';
var ISCRIZIONI_ID = '1PVgSmtGvypiyIFQoUwC4NDWS01G4cH7dyiXjZsyIcyU';

var ICONE = {
  'culto': '📖 culto', 'classe-biblica': '📚 classe-biblica',
  'preghiera': '🙏 preghiera', 'lode': '🎸 lode', 'giovani': '🧑‍🤝‍🧑 giovani',
  'scuola-domenicale': '🧒 scuola-domenicale', 'responsabili': '👥 responsabili',
  'evangelizzazione': '📢 evangelizzazione', 'cena': '🥖🍷 cena',
  'battesimo': '💧 battesimo', 'ospite': '👔 ospite', 'agape': '🍽️ agape',
  'uscita': '🚌 uscita'
};

// sezione -> scheda + campo app -> inizio intestazione colonna
var SEZIONI = {
  programmi: { tab: 'Programmi', campi: {
    data: 'Data', ora: 'Ora', attivita: 'Attività', luogo: 'Luogo', nota: 'Nota',
    straordinario: 'Straordinario', icone: 'Icone', iscrizione: 'Iscrizione',
    archivio: 'Tieni in archivio' } },
  comunicazioni: { tab: 'Comunicazioni', campi: {
    data: 'Data', titolo: 'Titolo', testo: 'Testo', importante: 'Importante',
    dataFine: 'Data di fine', oraFine: 'Ora di fine' } },
  ebook: { tab: 'Ebook', campi: { titolo: 'Titolo', link: 'Link Canva' } },
  cantici: { tab: 'Cantici', campi: {
    numero: 'Numero', titolo: 'Titolo', testo: 'Testo', cartella: 'Cartella',
    accordi: 'Accordi', tonalita: 'Tonalità', trasposizione: 'Trasposizione' } },
  dirette: { tab: 'Dirette', campi: {
    etichetta: 'Etichetta', link: 'Link YouTube', copertina: 'Copertina',
    condivisione: 'Consenti condivisione' } },
  contatti: { tab: 'Contatti', campi: {
    nome: 'Nome', cognome: 'Cognome', ruolo: 'Ruolo', telefono: 'Telefono',
    cellulare: 'Cellulare', email: 'Email', indirizzo: 'Indirizzo',
    sito: 'Sito web', note: 'Note', canaleWhatsapp: 'Canale WhatsApp' } },
  social: { tab: 'Social', campi: {
    nome: 'Nome', dettaglio: 'Dettaglio', link: 'Link', tipo: 'Tipo social' } }
};

function doPost(e) {
  var out = function (obj) {
    return ContentService.createTextOutput(JSON.stringify(obj))
      .setMimeType(ContentService.MimeType.JSON);
  };
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse(e.postData.contents || '{}');
    var secret = PropertiesService.getScriptProperties().getProperty('WEBHOOK_SECRET');
    if (!secret || body.secret !== secret) return out({ ok: false, error: 'non autorizzato' });
    lock.waitLock(20000);
    if (body.action === 'content') return out(scriviContenuto(body));
    if (body.action === 'register') return out(scriviIscrizione(body));
    if (body.action === 'registration-update') return out(aggiornaIscrizione(body));
    if (body.action === 'registration-delete') return out(cancellaIscrizione(body));
    return out({ ok: false, error: 'azione sconosciuta' });
  } catch (err) {
    return out({ ok: false, error: String(err && err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (ignore) {}
  }
}

function intestazioni(sheet) {
  var last = Math.max(1, sheet.getLastColumn());
  return sheet.getRange(1, 1, 1, last).getValues()[0].map(function (v) {
    return String(v || '').trim();
  });
}
function colonna(headers, inizio) {
  for (var i = 0; i < headers.length; i++) {
    if (headers[i].toLowerCase().indexOf(inizio.toLowerCase()) === 0) return i + 1;
  }
  return 0;
}
function trovaRiga(sheet, codice) {
  var last = sheet.getLastRow();
  if (last < 2) return 0;
  var values = sheet.getRange(2, 1, last - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(codice)) return i + 2;
  }
  return 0;
}
function valore(campo, v) {
  if (campo === 'icone') {
    return (Array.isArray(v) ? v : []).map(function (k) { return ICONE[k] || k; }).join(', ');
  }
  if (typeof v === 'boolean') return v ? 'Sì' : '';
  if (v === null || v === undefined) return '';
  return v;
}

function scriviContenuto(body) {
  var spec = SEZIONI[body.sezione];
  if (!spec) return { ok: false, error: 'sezione sconosciuta' };
  var sheet = SpreadsheetApp.openById(CONTENUTI_ID).getSheetByName(spec.tab);
  if (!sheet) return { ok: false, error: 'scheda mancante: ' + spec.tab };
  var row = trovaRiga(sheet, body.codice);
  if (body.eliminato) {
    if (row) sheet.deleteRow(row);
    return { ok: true };
  }
  var headers = intestazioni(sheet);
  if (!row) {
    row = sheet.getLastRow() + 1;
    sheet.getRange(row, 1).setValue(body.codice);
  }
  var dati = body.dati || {};
  Object.keys(spec.campi).forEach(function (campo) {
    if (!Object.prototype.hasOwnProperty.call(dati, campo)) return; // merge: tocca solo i campi inviati
    var col = colonna(headers, spec.campi[campo]);
    if (col) sheet.getRange(row, col).setValue(valore(campo, dati[campo]));
  });
  var aggCol = colonna(headers, 'Aggiornato');
  if (aggCol && body.aggiornato) sheet.getRange(row, aggCol).setValue(body.aggiornato);
  return { ok: true };
}

function scriviIscrizione(body) {
  var ss = SpreadsheetApp.openById(ISCRIZIONI_ID);
  var nomeCognome = (body.nome + ' ' + body.cognome).trim();
  var iscrittoIl = body.iscritto_il || new Date().toISOString();
  var iscrizioni = ss.getSheetByName('Iscrizioni');
  if (iscrizioni && !trovaRiga(iscrizioni, body.id)) {
    iscrizioni.appendRow([
      body.id, body.programma_codice, body.programma_titolo, body.programma_data,
      nomeCognome, body.partecipanti, iscrittoIl, 'Iscritto', ''
    ]);
  }
  var iscritti = ss.getSheetByName('Iscritti');
  if (iscritti) {
    iscritti.appendRow([
      body.programma_titolo, body.programma_data, nomeCognome,
      body.partecipanti, iscrittoIl
    ]);
  }
  return { ok: true };
}

function aggiornaIscrizione(body) {
  var ss = SpreadsheetApp.openById(ISCRIZIONI_ID);
  var iscrizioni = ss.getSheetByName('Iscrizioni');
  if (iscrizioni) {
    var row = trovaRiga(iscrizioni, body.id);
    if (row) {
      var col = colonna(intestazioni(iscrizioni), 'Numero partecipanti');
      if (col) iscrizioni.getRange(row, col).setValue(body.partecipanti);
    }
  }
  aggiornaIscritti(ss, body, false);
  return { ok: true };
}

function cancellaIscrizione(body) {
  var ss = SpreadsheetApp.openById(ISCRIZIONI_ID);
  var iscrizioni = ss.getSheetByName('Iscrizioni');
  if (iscrizioni) {
    var row = trovaRiga(iscrizioni, body.id);
    if (row) {
      var col = colonna(intestazioni(iscrizioni), 'Stato');
      if (col) iscrizioni.getRange(row, col).setValue('Annullata');
    }
  }
  aggiornaIscritti(ss, body, true);
  return { ok: true };
}

function aggiornaIscritti(ss, body, cancella) {
  var iscritti = ss.getSheetByName('Iscritti');
  if (!iscritti || iscritti.getLastRow() < 2) return;
  var nomeCognome = (body.nome + ' ' + body.cognome).trim();
  var values = iscritti.getRange(2, 1, iscritti.getLastRow() - 1, 5).getValues();
  for (var i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(body.programma_titolo) &&
        String(values[i][2]) === nomeCognome) {
      if (cancella) iscritti.deleteRow(i + 2);
      else iscritti.getRange(i + 2, 4).setValue(body.partecipanti);
      return;
    }
  }
}
