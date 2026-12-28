// Versetti di edificazione, Riveduta 2020 (R2). Lista ricostruita per la versione
// esterna: verificare i testi con l'app Muse prima della pubblicazione definitiva.
export const VERSES: { testo: string; riferimento: string }[] = [
  { testo: 'Gettando su di lui ogni vostra preoccupazione, perché egli ha cura di voi.', riferimento: '1 Pietro 5:7' },
  { testo: 'Dio infatti non ci ha dato uno spirito di paura, ma di forza, di amore e di autocontrollo.', riferimento: '2 Timoteo 1:7' },
  { testo: 'Ogni buona donazione e ogni dono perfetto vengono dall’alto e discendono dal Padre degli astri luminosi.', riferimento: 'Giacomo 1:17' },
  { testo: 'Io posso ogni cosa in colui che mi fortifica.', riferimento: 'Filippesi 4:13' },
  { testo: 'Siate forti e coraggiosi, non temete e non vi spaventate, perché il SIGNORE, il tuo Dio, è con te dovunque andrai.', riferimento: 'Giosuè 1:9' },
  { testo: 'Il SIGNORE è il mio pastore: nulla mi manca.', riferimento: 'Salmo 23:1' },
  { testo: 'Confida nel SIGNORE con tutto il cuore e non ti appoggiare sul tuo discernimento.', riferimento: 'Proverbi 3:5' },
  { testo: 'Non temere, perché io sono con te; non ti smarrire, perché io sono il tuo Dio; io ti fortifico, io ti soccorro.', riferimento: 'Isaia 41:10' },
  { testo: 'Venite a me, voi tutti che siete affaticati e oppressi, e io vi darò riposo.', riferimento: 'Matteo 11:28' },
  { testo: 'Vi lascio pace; vi do la mia pace. Il vostro cuore non sia turbato e non si sgomenti.', riferimento: 'Giovanni 14:27' },
  { testo: 'Ora, tutte le cose cooperano al bene di quelli che amano Dio.', riferimento: 'Romani 8:28' },
  { testo: 'Siate sempre lieti; non cessate mai di pregare; in ogni cosa rendete grazie.', riferimento: '1 Tessalonicesi 5:16-18' },
  { testo: 'La gioia del SIGNORE è la vostra forza.', riferimento: 'Neemia 8:10' },
  { testo: 'Il frutto dello Spirito invece è amore, gioia, pace, pazienza, benevolenza, bontà, fedeltà, mansuetudine, autocontrollo.', riferimento: 'Galati 5:22-23' },
  { testo: 'Fermatevi, e riconoscete che io sono Dio.', riferimento: 'Salmo 46:10' },
  { testo: 'Quelli che sperano nel SIGNORE acquistano nuove forze, si alzano a volo come aquile.', riferimento: 'Isaia 40:31' },
  { testo: 'L’amore è paziente, è benevolo; l’amore non invidia; l’amore non si vanta, non si gonfia.', riferimento: '1 Corinzi 13:4' },
  { testo: 'Camminate nell’amore, come anche Cristo vi ha amati.', riferimento: 'Efesini 5:2' },
  { testo: 'Il SIGNORE ti benedica e ti protegga! Il SIGNORE faccia risplendere il suo volto su di te e ti sia propizio!', riferimento: 'Numeri 6:24-25' },
  { testo: 'Ecco, io sono con voi tutti i giorni, sino alla fine dell’età presente.', riferimento: 'Matteo 28:20' },
  { testo: 'La fede è certezza di cose che si sperano, dimostrazione di realtà che non si vedono.', riferimento: 'Ebrei 11:1' },
  { testo: 'Siate saldi, incrollabili, abbondanti sempre nell’opera del Signore.', riferimento: '1 Corinzi 15:58' },
  { testo: 'Preghiera del giusto, fatta con efficacia, molto può.', riferimento: 'Giacomo 5:16' },
  { testo: 'La mia grazia ti basta, perché la mia potenza si dimostra perfetta nella debolezza.', riferimento: '2 Corinzi 12:9' },
  { testo: 'Cercate prima il regno di Dio e la sua giustizia, e tutte queste cose vi saranno date in più.', riferimento: 'Matteo 6:33' },
  { testo: 'Io sono la luce del mondo; chi mi segue non camminerà nelle tenebre, ma avrà la luce della vita.', riferimento: 'Giovanni 8:12' },
  { testo: 'Il SIGNORE è la mia luce e la mia salvezza: di chi avrò timore?', riferimento: 'Salmo 27:1' },
  { testo: 'Dio è il nostro rifugio e la nostra forza, un aiuto sempre pronto nelle difficoltà.', riferimento: 'Salmo 46:1' },
  { testo: 'Rendete grazie al SIGNORE, perché egli è buono, perché la sua bontà dura in eterno.', riferimento: 'Salmo 107:1' },
  { testo: 'Non angustiatevi di nulla, ma in ogni cosa fate conoscere le vostre richieste a Dio in preghiere e in suppliche, accompagnate da ringraziamenti.', riferimento: 'Filippesi 4:6' },
  { testo: 'E la pace di Dio, che supera ogni intelligenza, custodirà i vostri cuori e i vostri pensieri in Cristo Gesù.', riferimento: 'Filippesi 4:7' },
  { testo: 'Siate dunque imitatori di Dio, come figli amati.', riferimento: 'Efesini 5:1' },
  { testo: 'Chi confida nel SIGNORE è come il monte Sion, che non può essere smosso, ma sta saldo in eterno.', riferimento: 'Salmo 125:1' },
  { testo: 'L’erba si secca, il fiore appassisce, ma la parola del nostro Dio dura in eterno.', riferimento: 'Isaia 40:8' },
  { testo: 'Il cielo e la terra passeranno, ma le mie parole non passeranno.', riferimento: 'Matteo 24:35' },
  { testo: 'Beati quelli che ascoltano la parola di Dio e la mettono in pratica!', riferimento: 'Luca 11:28' },
  { testo: 'Ora a colui che può fare, mediante la potenza che opera in noi, infinitamente di più di quel che domandiamo o pensiamo, a lui sia la gloria.', riferimento: 'Efesini 3:20-21' },
];

export function verseOfDay(now = new Date()) {
  const rome = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Rome' }));
  const day = Math.floor(Date.UTC(rome.getFullYear(), rome.getMonth(), rome.getDate()) / 86400000);
  return { verse: VERSES[((day % VERSES.length) + VERSES.length) % VERSES.length], date: rome };
}
