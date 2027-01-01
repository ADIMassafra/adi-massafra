// ADI Massafra — scrittura dell'app esterna nei fogli Google condivisi. Versione 4: pagine ebook PDF nella colonna Anteprima (stringa JSON), con conferma dei campi scritti.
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
  ebook: { tab: 'Ebook', campi: { titolo: 'Titolo', link: 'Link Canva', pagine: 'Anteprima' } },
  cantici: { tab: 'Cantici', campi: {
    numero: 'Numero', titolo: 'Titolo', testo: 'Testo', cartella: 'Cartella',
    accordi: 'Accordi', tonalita: 'Tonalità', trasposizione: 'Trasposizione' } },
  dirette: { tab: 'Dirette', campi: {
    etichetta: 'Etichetta', link: 'Link YouTube', copertina: 'Copertina',
    condivisione: 'Consenti condivisione', pubblico: 'Link pubblico' } },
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
    if (body.action === 'programme-cancel') return out(annullaProgramma(body));
    if (body.action === 'archive-backfill') return out(ricostruisciArchivio());
    if (body.action === 'ping') return out({ ok: true, version: 4 });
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
  if (campo === 'pagine') {
    // Pagine ebook: in «Anteprima» sta la stringa JSON degli
    // indirizzi immagine, uguale per tutte le app.
    return Array.isArray(v) ? JSON.stringify(v) : String(v || '');
  }
  if (campo === 'icone') {
    return (Array.isArray(v) ? v : []).map(function (k) { return ICONE[k] || k; }).join(', ');
  }
  if (campo === 'pubblico') return v ? 'Sì' : 'No';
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
  var campiScritti = [];
  Object.keys(spec.campi).forEach(function (campo) {
    if (!Object.prototype.hasOwnProperty.call(dati, campo)) return; // merge: tocca solo i campi inviati
    var col = colonna(headers, spec.campi[campo]);
    if (col) {
      sheet.getRange(row, col).setValue(valore(campo, dati[campo]));
      campiScritti.push(campo);
    }
  });
  var aggCol = colonna(headers, 'Aggiornato');
  if (aggCol && body.aggiornato) sheet.getRange(row, aggCol).setValue(body.aggiornato);
  // Conferma dei campi scritti: l'app esterna così sa se le pagine
  // ebook sono davvero finite in «Anteprima» o se lo script in uso
  // è ancora quello vecchio (che non conferma niente).
  return {
    ok: true, campiScritti: campiScritti,
    pagineScritte: campiScritti.indexOf('pagine') >= 0
  };
}

function scriviIscrizione(body) {
  var ss = SpreadsheetApp.openById(ISCRIZIONI_ID);
  var nomeCognome = (body.nome + ' ' + body.cognome).trim();
  var iscrittoIl = body.iscritto_il || new Date().toISOString();
  var iscrizioni = ss.getSheetByName('Iscrizioni');
  if (iscrizioni && !trovaRiga(iscrizioni, body.id)) {
    iscrizioni.appendRow([
      body.id, body.programma_codice, body.programma_titolo, dataLeggibile(body.programma_data),
      nomeCognome, body.partecipanti, dataOraLeggibile(iscrittoIl), 'Iscritto', ''
    ]);
  }
  var iscritti = ss.getSheetByName('Iscritti');
  if (iscritti && !dataPassata(body.programma_data)) {
    iscritti.appendRow([
      body.programma_titolo, dataLeggibile(body.programma_data), nomeCognome,
      body.partecipanti, dataOraLeggibile(iscrittoIl)
    ]);
  }
  // Archivio storico per programma, come nell'app Muse: scheda
  // "Titolo gg-mm-aaaa" con nomi, numeri e totale, resta per sempre.
  scriviArchivio(ss, body.programma_titolo, body.programma_data,
    body.id, nomeCognome, body.partecipanti, iscrittoIl);
  pulisciIscritti(ss);
  formattaFogliIscrizioni(ss);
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
  aggiornaArchivio(ss, body, false);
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
  aggiornaArchivio(ss, body, true);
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



// ---------- Formattazione oro/bronzo, come gli altri fogli ----------
function dataLeggibile(v) {
  var iso = dataISO(v);
  return iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : String(v || '');
}
function dataOraLeggibile(v) {
  var d = (v instanceof Date) ? v : new Date(v);
  if (!isNaN(d.getTime()) && String(v).indexOf('T') >= 0)
    return Utilities.formatDate(d, 'Europe/Rome', 'dd/MM/yyyy HH:mm');
  return String(v || '');
}
var COL = { bronzo: '#7a5510', oro: '#d4af37', crema: '#fbf3df',
  bianco: '#fffdf7', inchiostro: '#3d2c12', totale: '#f3e2ae', bordo: '#e3d3ae' };
function stileIntestazione(sheet, row, cols) {
  sheet.getRange(row, 1, 1, cols).setBackground(COL.bronzo).setFontColor('#ffffff')
    .setFontWeight('bold').setFontSize(12).setFontFamily('Arial')
    .setHorizontalAlignment('center').setVerticalAlignment('middle').setWrap(true)
    .setBorder(null, null, true, null, null, null, COL.oro, SpreadsheetApp.BorderStyle.SOLID_THICK);
  sheet.setRowHeight(row, 32);
}
function stileCorpo(sheet, start, cols, allineamenti) {
  var rows = 200;
  var range = sheet.getRange(start, 1, rows, cols);
  range.setBackground(COL.bianco).setFontColor(COL.inchiostro).setFontSize(11)
    .setFontFamily('Arial').setVerticalAlignment('middle').setWrap(true)
    .setBorder(true, true, true, true, true, true, COL.bordo, SpreadsheetApp.BorderStyle.SOLID);
  allineamenti.forEach(function (a, i) {
    if (a) sheet.getRange(start, i + 1, rows, 1).setHorizontalAlignment(a);
  });
  sheet.setRowHeights(start, rows, 24);
}
function formattaArchivio(arch) {
  var sheet = arch.sheet;
  sheet.setTabColor(COL.bronzo);
  sheet.setFrozenRows(2);
  try { sheet.setHiddenGridlines(true); } catch (e) {}
  [300, 210, 210].forEach(function (w, i) { sheet.setColumnWidth(i + 1, w); });
  sheet.hideColumns(arch.colCodice); // codice tecnico: resta, ma non si vede
  var titolo = sheet.getRange(1, 1);
  var annullata = String(titolo.getValue()).indexOf('Annullata per:') === 0;
  try { sheet.getRange(1, 1, 1, 3).merge(); } catch (e) {}
  sheet.getRange(1, 1, 1, 3)
    .setBackground(annullata ? '#f3d9d7' : COL.bronzo)
    .setFontColor(annullata ? '#7a1f1a' : '#ffffff')
    .setFontWeight('bold').setFontSize(15).setFontFamily('Arial')
    .setHorizontalAlignment('left').setVerticalAlignment('middle').setWrap(true);
  sheet.setRowHeight(1, 38);
  stileIntestazione(sheet, arch.headerRow, 3);
  stileCorpo(sheet, arch.headerRow + 1, 3, ['left', 'center', 'center']);
  var totaleRow = rigaTotaleArchivio(arch);
  if (totaleRow) {
    sheet.getRange(totaleRow, 1, 1, 3).setBackground(COL.totale)
      .setFontWeight('bold').setFontSize(12).setFontColor(COL.inchiostro)
      .setBorder(true, null, true, null, null, null, COL.oro, SpreadsheetApp.BorderStyle.SOLID_THICK);
    sheet.getRange(totaleRow, 2).setHorizontalAlignment('center').setFontSize(13);
    sheet.setRowHeight(totaleRow, 30);
  }
}
function formattaFogliIscrizioni(ss) {
  var iscritti = ss.getSheetByName('Iscritti');
  if (iscritti) {
    iscritti.setTabColor(COL.bronzo); iscritti.setFrozenRows(1);
    try { iscritti.setHiddenGridlines(true); } catch (e) {}
    [270, 140, 270, 200, 200].forEach(function (w, i) { iscritti.setColumnWidth(i + 1, w); });
    stileIntestazione(iscritti, 1, 5);
    stileCorpo(iscritti, 2, 5, ['left', 'center', 'left', 'center', 'center']);
  }
  var iscrizioni = ss.getSheetByName('Iscrizioni');
  if (iscrizioni) {
    iscrizioni.setTabColor(COL.bronzo); iscrizioni.setFrozenRows(1);
    try { iscrizioni.setHiddenGridlines(true); } catch (e) {}
    [40, 40, 270, 140, 270, 200, 200, 140, 300].forEach(function (w, i) {
      iscrizioni.setColumnWidth(i + 1, w);
    });
    iscrizioni.hideColumns(1, 2); // codici tecnici nascosti
    stileIntestazione(iscrizioni, 1, 9);
    stileCorpo(iscrizioni, 2, 9, [null, null, 'left', 'center', 'left', 'center', 'center', 'center', 'left']);
  }
}

// ---------- Archivio storico iscrizioni (come app Muse) ----------
function dataISO(v) {
  var s = String(v || '').trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + '-' + m[2] + '-' + m[3];
  m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})/);
  if (m) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  if (v instanceof Date) return Utilities.formatDate(v, 'Europe/Rome', 'yyyy-MM-dd');
  return '';
}
function dataPassata(v) {
  var iso = dataISO(v);
  if (!iso) return false;
  return iso < Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd');
}
function nomeSchedaArchivio(titolo, data) {
  var iso = dataISO(data);
  var suffisso = iso ? ' ' + iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : '';
  var nome = (String(titolo || 'Programma').trim() + suffisso)
    .replace(/[\[\]:*?\/\\]/g, '-').slice(0, 100).trim();
  return nome || 'Archivio iscrizioni';
}
// Trova (o crea) la scheda archivio; ritorna {sheet, headerRow, colCodice}
function schedaArchivio(ss, titolo, data, crea) {
  var nome = nomeSchedaArchivio(titolo, data);
  var sheet = ss.getSheetByName(nome);
  if (!sheet) {
    if (!crea) return null;
    sheet = ss.insertSheet(nome);
    sheet.getRange(1, 1).setValue(String(titolo || '') + (data ? ' — ' + dataLeggibile(data) : ''));
    sheet.getRange(2, 1, 1, 4).setValues([['Nome e cognome', 'Numero partecipanti', 'Iscritto il', 'Codice iscrizione']]);
    sheet.getRange(3, 1, 1, 2).setValues([['Totale partecipanti', 0]]);
    sheet.setFrozenRows(2);
  }
  var headerRow = 0, colCodice = 0;
  var maxRow = Math.min(sheet.getLastRow(), 6);
  if (maxRow >= 1) {
    var vals = sheet.getRange(1, 1, maxRow, Math.max(1, sheet.getLastColumn())).getValues();
    for (var r = 0; r < vals.length; r++) {
      for (var c = 0; c < vals[r].length; c++) {
        if (String(vals[r][c]).trim() === 'Nome e cognome') headerRow = r + 1;
        if (String(vals[r][c]).trim() === 'Codice iscrizione') colCodice = c + 1;
      }
      if (headerRow) break;
    }
  }
  if (!headerRow) { // scheda esistente senza intestazioni riconoscibili: aggiungile in fondo
    headerRow = sheet.getLastRow() + 1;
    sheet.getRange(headerRow, 1, 1, 4).setValues([['Nome e cognome', 'Numero partecipanti', 'Iscritto il', 'Codice iscrizione']]);
    colCodice = 4;
  }
  if (!colCodice) {
    colCodice = Math.max(4, sheet.getLastColumn() + 1);
    sheet.getRange(headerRow, colCodice).setValue('Codice iscrizione');
  }
  return { sheet: sheet, headerRow: headerRow, colCodice: colCodice };
}
function rigaTotaleArchivio(arch) {
  var last = arch.sheet.getLastRow();
  if (last <= arch.headerRow) return 0;
  var vals = arch.sheet.getRange(arch.headerRow + 1, 1, last - arch.headerRow, 1).getValues();
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === 'Totale partecipanti') return arch.headerRow + 1 + i;
  }
  return 0;
}
function aggiornaTotaleArchivio(arch) {
  var totaleRow = rigaTotaleArchivio(arch);
  var last = arch.sheet.getLastRow();
  var fine = totaleRow ? totaleRow - 1 : last;
  var somma = 0;
  if (fine > arch.headerRow) {
    var vals = arch.sheet.getRange(arch.headerRow + 1, 2, fine - arch.headerRow, 1).getValues();
    vals.forEach(function (v) { somma += Number(v[0]) || 0; });
  }
  if (!totaleRow) totaleRow = last + 1;
  arch.sheet.getRange(totaleRow, 1, 1, 2).setValues([['Totale partecipanti', somma]]);
}
function trovaRigaArchivio(arch, id, nomeCognome) {
  var last = arch.sheet.getLastRow();
  if (last <= arch.headerRow) return 0;
  var n = last - arch.headerRow;
  var codici = arch.sheet.getRange(arch.headerRow + 1, arch.colCodice, n, 1).getValues();
  for (var i = 0; i < n; i++) {
    if (id && String(codici[i][0]) === String(id)) return arch.headerRow + 1 + i;
  }
  var nomi = arch.sheet.getRange(arch.headerRow + 1, 1, n, 1).getValues();
  for (var j = 0; j < n; j++) {
    if (String(nomi[j][0]).trim() === String(nomeCognome || '').trim() &&
        String(nomi[j][0]).trim() !== 'Totale partecipanti') return arch.headerRow + 1 + j;
  }
  return 0;
}
function scriviArchivio(ss, titolo, data, id, nomeCognome, partecipanti, iscrittoIl) {
  var arch = schedaArchivio(ss, titolo, data, true);
  if (trovaRigaArchivio(arch, id, nomeCognome)) { aggiornaTotaleArchivio(arch); return; }
  var totaleRow = rigaTotaleArchivio(arch);
  var row = totaleRow || arch.sheet.getLastRow() + 1;
  if (totaleRow) arch.sheet.insertRowBefore(totaleRow);
  arch.sheet.getRange(row, 1, 1, 3).setValues([[nomeCognome, partecipanti, dataOraLeggibile(iscrittoIl)]]);
  arch.sheet.getRange(row, arch.colCodice).setValue(id || '');
  aggiornaTotaleArchivio(arch);
  formattaArchivio(arch);
}
function aggiornaArchivio(ss, body, cancella) {
  var nomeCognome = (body.nome + ' ' + body.cognome).trim();
  var arch = schedaArchivio(ss, body.programma_titolo, body.programma_data, false);
  if (!arch) return;
  var row = trovaRigaArchivio(arch, body.id, nomeCognome);
  if (!row) return;
  if (cancella) arch.sheet.deleteRow(row);
  else arch.sheet.getRange(row, 2).setValue(body.partecipanti);
  aggiornaTotaleArchivio(arch);
  formattaArchivio(arch);
}
// Cancellazione programma con iscrizione: motivo in cima alla scheda
// archivio, nomi e numeri restano; via da Iscritti (elenco corrente).
function annullaProgramma(body) {
  var ss = SpreadsheetApp.openById(ISCRIZIONI_ID);
  var arch = schedaArchivio(ss, body.programma_titolo, body.programma_data, true);
  arch.sheet.getRange(1, 1).setValue('Annullata per: ' + String(body.motivo || '').trim());
  aggiornaTotaleArchivio(arch);
  formattaArchivio(arch);
  var iscrizioni = ss.getSheetByName('Iscrizioni');
  if (iscrizioni && iscrizioni.getLastRow() >= 2) {
    var headers = intestazioni(iscrizioni);
    var colStato = colonna(headers, 'Stato');
    var vals = iscrizioni.getRange(2, 1, iscrizioni.getLastRow() - 1, Math.max(2, headers.length)).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][1]) === String(body.programma_codice) && colStato) {
        iscrizioni.getRange(i + 2, colStato).setValue('Annullata');
      }
    }
  }
  var iscritti = ss.getSheetByName('Iscritti');
  if (iscritti && iscritti.getLastRow() >= 2) {
    var righe = iscritti.getRange(2, 1, iscritti.getLastRow() - 1, 5).getValues();
    for (var j = righe.length - 1; j >= 0; j--) {
      if (String(righe[j][0]) === String(body.programma_titolo) &&
          dataISO(righe[j][1]) === dataISO(body.programma_data)) iscritti.deleteRow(j + 2);
    }
  }
  return { ok: true, archivio: arch.sheet.getName() };
}
// Iscritti = solo programmi in arrivo: i passati restano solo in archivio.
function pulisciIscritti(ss) {
  var iscritti = ss.getSheetByName('Iscritti');
  if (!iscritti || iscritti.getLastRow() < 2) return;
  var righe = iscritti.getRange(2, 1, iscritti.getLastRow() - 1, 5).getValues();
  for (var i = righe.length - 1; i >= 0; i--) {
    if (dataPassata(righe[i][1])) iscritti.deleteRow(i + 2);
  }
}
// Ricostruisce le schede archivio dalle iscrizioni già nel foglio
// (idempotente: chi c'è già non viene duplicato).
function ricostruisciArchivio() {
  var ss = SpreadsheetApp.openById(ISCRIZIONI_ID);
  var iscrizioni = ss.getSheetByName('Iscrizioni');
  var create = 0;
  if (iscrizioni && iscrizioni.getLastRow() >= 2) {
    var headers = intestazioni(iscrizioni);
    var col = function (nome, fallback) { var i = headers.indexOf(nome); return i >= 0 ? i : fallback - 1; };
    var cId = col('Codice', 1), cTitolo = col('Programma', 3), cData = col('Data', 4);
    var cNome = col('Nome e cognome', 5), cNum = col('Numero partecipanti', 6);
    var cQuando = col('Iscritto il', 7), cStato = col('Stato', 8);
    var vals = iscrizioni.getRange(2, 1, iscrizioni.getLastRow() - 1, headers.length).getValues();
    vals.forEach(function (v) {
      if (String(v[cStato]).trim() === 'Annullata') return;
      if (!v[cTitolo] || !v[cNome]) return;
      scriviArchivio(ss, v[cTitolo], v[cData], v[cId], v[cNome], v[cNum], v[cQuando]);
      create++;
    });
  }
  pulisciIscritti(ss);
  formattaFogliIscrizioni(ss);
  return { ok: true, archivio: create };
}
