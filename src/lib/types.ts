export type Row = Record<string, string>;

export interface Programme {
  codice: string; data: string; ora: string; attivita: string; luogo: string;
  nota: string; aggiornato: string; straordinario: boolean; icone: string[];
  iscrizione: boolean; archivio: boolean; predefinito?: boolean;
}
export interface Notice {
  codice: string; data: string; titolo: string; testo: string; aggiornato: string;
  importante: boolean; dataFine: string; oraFine: string;
}
export interface Ebook {
  codice: string; titolo: string; link: string; aggiornato: string;
  // Pagine immagine del PDF caricato (colonna «Anteprima» del foglio,
  // stringa JSON di indirizzi); vuote = si usa il Link Canva, o le
  // 30 pagine incluse per Etica Biblica.
  pagine: string[];
}
export interface Hymn {
  codice: string; numero: number; titolo: string; testo: string; aggiornato: string;
  cartella: string; accordi: string; tonalita: string; trasposizione: number;
}
export interface Diretta {
  codice: string; etichetta: string; link: string; aggiornato: string;
  copertina: string; condivisione: boolean; pubblico: boolean;
}
export interface Contact {
  codice: string; nome: string; cognome: string; ruolo: string; telefono: string;
  cellulare: string; email: string; indirizzo: string; sito: string; note: string;
  aggiornato: string; canaleWhatsapp: string;
}
export interface Social {
  codice: string; nome: string; dettaglio: string; link: string; aggiornato: string; tipo: string;
}
export interface Contents {
  programmi: Programme[]; comunicazioni: Notice[]; ebook: Ebook[]; cantici: Hymn[];
  dirette: Diretta[]; contatti: Contact[]; social: Social[];
  immagineSocial: string; // data URL or remote URL, '' if none
  immagineSocialAggiornato: string;
}
export const emptyContents: Contents = {
  programmi: [], comunicazioni: [], ebook: [], cantici: [], dirette: [],
  contatti: [], social: [], immagineSocial: '', immagineSocialAggiornato: '',
};

export const ICONS: { key: string; emoji: string; nome: string }[] = [
  { key: 'culto', emoji: '📖', nome: 'Culto' },
  { key: 'classe-biblica', emoji: '📚', nome: 'Classe Biblica' },
  { key: 'preghiera', emoji: '🙏', nome: 'Preghiera' },
  { key: 'lode', emoji: '🎸', nome: 'Lode e adorazione' },
  { key: 'giovani', emoji: '🧑‍🤝‍🧑', nome: 'Giovani' },
  { key: 'scuola-domenicale', emoji: '🧒', nome: 'Scuola Domenicale' },
  { key: 'responsabili', emoji: '👥', nome: 'Riunione responsabili' },
  { key: 'evangelizzazione', emoji: '📢', nome: 'Evangelizzazione' },
  { key: 'cena', emoji: '🥖🍷', nome: 'Cena del Signore' },
  { key: 'battesimo', emoji: '💧', nome: 'Battesimo' },
  { key: 'ospite', emoji: '👔', nome: 'Ospite' },
  { key: 'agape', emoji: '🍽️', nome: 'Agape' },
  { key: 'uscita', emoji: '🚌', nome: 'Uscita' },
  { key: 'tenda', emoji: '⛺', nome: 'Tenda' },
];
export const iconEmoji = (key: string) => ICONS.find((i) => i.key === key)?.emoji ?? '';
export const iconName = (key: string) => ICONS.find((i) => i.key === key)?.nome ?? key;

/** Sheet "Icone" cell holds emoji + plain key pairs; extract known keys, else map emoji. */
export function parseIcons(cell: string): string[] {
  if (!cell) return [];
  const found: string[] = [];
  for (const icon of ICONS) {
    if (cell.includes(icon.key) || cell.includes(icon.emoji) || cell.toLowerCase().includes(icon.nome.toLowerCase())) {
      if (!found.includes(icon.key)) found.push(icon.key);
    }
  }
  return found;
}
