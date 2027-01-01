// Logica dell'editor Programmi per il titolo automatico dalle icone.
//
// Il programma predefinito del venerdì si chiama «Studio Biblico» ma
// la sua icona si chiama «Classe Biblica»: confrontando il titolo con
// il nome dell'icona, toccare «Culto» non cambiava il titolo e il
// salvataggio restava «Studio Biblico». Qui il titolo di un programma
// predefinito (o già uguale ai nomi delle icone scelte) è considerato
// automatico e segue le icone finché non viene scritto a mano.

export interface InitialProgrammeTitle {
  attivita: string;
  automatica: boolean;
  // Vero quando il titolo iniziale è «Studio Biblico» con l'icona
  // Classe Biblica: tornando a quella sola icona il titolo torna
  // «Studio Biblico» (non «Classe Biblica»), così il programma resta
  // identico a prima e il salvataggio invariato non fa novità.
  aliasStudioBiblico: boolean;
}

// Codice di una singola occorrenza predefinita settimanale:
// «default-<data>-<nome>». Modifica ed eliminazione valgono solo
// per quella data; le occorrenze future restano predefinite.
export const isDefaultProgrammeCode = (codice: unknown): boolean => (
  /^default-\d{4}-\d{2}-\d{2}-/.test(String(codice ?? ''))
);

const iconList = (value: unknown): string[] => (
  Array.isArray(value) ? value.map((v) => String(v)) : []
);

export function programmeAutoTitle(
  icone: string[],
  iconNames: Record<string, string>,
  aliasStudioBiblico = false,
): string {
  return icone
    .map((key) => (aliasStudioBiblico && key === 'classe-biblica'
      ? 'Studio Biblico'
      : iconNames[key] ?? key))
    .join(' – ');
}

export function initialProgrammeTitle(
  initial: Record<string, unknown>,
  iconNames: Record<string, string>,
): InitialProgrammeTitle {
  const icone = iconList(initial.icone);
  const titolo = String(initial.attivita ?? '');
  const aliasStudioBiblico = titolo === 'Studio Biblico' && icone.includes('classe-biblica');
  const predefinito = initial.predefinito === true || initial.aggiornato === 'default';
  // Titoli generati dai predefiniti settimanali: solo questi sono
  // automatici. Un titolo personalizzato salvato su un'occorrenza
  // predefinita (es. «Culto di inizio anno 2027») resta a mano.
  const titoloPredefinito = ['Preghiera', 'Studio Biblico', 'Culto'].includes(titolo);
  const automatica = !titolo.trim()
    || (predefinito && titoloPredefinito)
    || titolo === programmeAutoTitle(icone, iconNames)
    || titolo === programmeAutoTitle(icone, iconNames, true)
    // Stato già salvato col vecchio bug: titolo «Studio Biblico» ma
    // icona diversa (es. Culto). Il titolo segue l'icona scelta.
    || (titolo === 'Studio Biblico' && icone.length > 0);
  // All'apertura, un titolo automatico che non corrisponde alle
  // icone (predefinito o vecchio salvataggio «Studio Biblico» con
  // icona Culto) viene subito allineato alle icone: salvare scrive
  // il titolo giusto, con badge Novità e notifica come ogni vera
  // modifica. Un titolo scritto a mano resta intatto.
  const daAllineare = automatica && icone.length > 0 && titolo.trim() !== ''
    && ((predefinito && titoloPredefinito) || titolo === 'Studio Biblico')
    && titolo !== programmeAutoTitle(icone, iconNames, aliasStudioBiblico);
  return {
    attivita: daAllineare
      ? programmeAutoTitle(icone, iconNames, aliasStudioBiblico)
      : titolo,
    automatica,
    aliasStudioBiblico,
  };
}

export function programmeTitleAfterIcons(
  nextIcone: string[],
  currentTitle: unknown,
  automatica: boolean,
  iconNames: Record<string, string>,
  aliasStudioBiblico = false,
): string {
  const titolo = String(currentTitle ?? '');
  if (!automatica && titolo.trim() !== '') return titolo;
  return programmeAutoTitle(nextIcone, iconNames, aliasStudioBiblico);
}

const text = (value: unknown): string => String(value ?? '').trim();

// Salvataggio senza nessuna modifica: l'editor chiude senza scrivere
// nel foglio, così non parte badge Novità né notifica push (vale in
// particolare per un programma predefinito aperto e risalvato uguale).
export function programmeUnchanged(
  initial: Record<string, unknown>,
  editing: Record<string, unknown>,
): boolean {
  const campiTesto = ['data', 'ora', 'attivita', 'luogo', 'nota'];
  if (campiTesto.some((campo) => text(initial[campo]) !== text(editing[campo]))) return false;
  const campiSpunta = ['straordinario', 'iscrizione', 'archivio'];
  if (campiSpunta.some((campo) => Boolean(initial[campo]) !== Boolean(editing[campo]))) return false;
  const prima = iconList(initial.icone);
  const dopo = iconList(editing.icone);
  return prima.length === dopo.length && prima.every((key, i) => key === dopo[i]);
}
