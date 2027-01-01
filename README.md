# ADI Massafra — App web esterna

Questa è la versione **esterna** dell'app **ADI Massafra**, la piccola app della Chiesa Cristiana Evangelica di Massafra.

È pensata per essere aperta da chiunque con un semplice link, dal telefono o dal computer, senza dover installare Muse.

Dentro l'app ci sono le sezioni che già conosci:

- **Programmi**
- **Comunicazioni**
- **Ebook Classe Biblica** (da responsabile, nell'editor: **Carica PDF** per un ebook nuovo o senza pagine, **Aggiungi pagine PDF** per aggiungere in fondo, **Sostituisci PDF** per cambiare tutte le pagine; il Link Canva è facoltativo. Le pagine del PDF vengono ottimizzate e salvate nella colonna **Anteprima** del foglio Ebook, così le leggono tutte le app; Etica Biblica conserva le sue 30 pagine finché non viene sostituita)
- **Cantici**
- **Dirette** (da collaboratore, **Modifica copertina** fa scegliere l'immagine dalla galleria del dispositivo: viene caricata su Supabase e l'indirizzo salvato nel foglio Google, così la vedono tutti i lettori)
- **Contatti** e **Social**

I lettori vedono i contenuti in sola lettura. Solo tu e i collaboratori autorizzati (gli "admin") potete entrare con email e password per modificare i contenuti e vedere l'elenco degli iscritti.

---

## Come è fatta (in parole semplici)

Non serve capirlo a fondo, ma ecco i pezzi:

| Pezzo | A cosa serve |
|---|---|
| **GitHub** | È il "magazzino" dove sta il codice dell'app. Il repository è già stato creato: https://github.com/ADIMassafra/adi-massafra.git |
| **Vercel** | Prende il codice da GitHub e lo pubblica su internet, dandoti il link da condividere. Ogni volta che il codice su GitHub cambia, Vercel aggiorna l'app da solo. |
| **Supabase** | È il servizio dove stanno: gli utenti admin (email e password), le iscrizioni ai programmi (per esempio agape e uscite) e le modifiche fatte dall'app esterna. |
| **Google Sheet** | I contenuti principali (programmi, comunicazioni, cantici, ecc.) continuano a essere letti dal foglio Google che già usi. L'ID del foglio è: `1uL6nQG41AJvlfla0KkglW5x_kcuWX_Znq9_ZGLEIG6Y` |

L'app è costruita con Vite + React + TypeScript: sono solo i nomi degli strumenti usati per costruirla, non devi fare nulla con loro.

---

## Cosa serve prima di iniziare

Tre account gratuiti:

1. **GitHub** — già fatto, il repository esiste: https://github.com/ADIMassafra/adi-massafra.git
2. **Vercel** — da creare su [vercel.com](https://vercel.com) (puoi entrare con lo stesso account GitHub, è il modo più semplice).
3. **Supabase** — da creare su [supabase.com](https://supabase.com) (anche qui puoi entrare con GitHub).

> **Importante:** le password e le chiavi segrete non vanno mai scritte nel codice né inviate in chat. Vanno inserite solo nei pannelli di Vercel e Supabase, come spiegato sotto.

---

## Passo 1 — Pubblicare il codice su GitHub

Il repository è già creato: **https://github.com/ADIMassafra/adi-massafra.git**

Se il codice dell'app non è ancora dentro il repository, va caricato lì. Ci sono due modi:

### Modo A — Da Muse (consigliato)

Chiedi a Muse di fare il push del codice su GitHub. Muse preparerà i file e li caricherà nel repository. Tu dovrai solo confermare quando ti viene chiesto.

### Modo B — A mano dal sito GitHub

1. Apri https://github.com/ADIMassafra/adi-massafra
2. Se il repository è vuoto, vedrai una scritta tipo *"uploading an existing file"* oppure il pulsante **Add file → Upload files**.
3. Trascina dentro i file e le cartelle dell'app.
4. Premi **Commit changes** per confermare.

> Attenzione: **non caricare mai** il file `.env` (quello con le chiavi vere). Il file `.env.example` invece va bene: è solo un esempio senza chiavi.

Quando il codice è su GitHub, sei pronto per il passo successivo.

---

## Passo 2 — Setup di Supabase

Supabase terrà le iscrizioni, gli utenti admin e le modifiche fatte dall'app esterna.

### 2.1 Creare il progetto

1. Vai su [supabase.com](https://supabase.com) e accedi.
2. Premi **New project**.
3. Dai un nome al progetto, per esempio `adi-massafra`.
4. Scegli una password per il database e **conservala in un posto sicuro** (serve raramente, ma non perderla).
5. Scegli la regione più vicina, per esempio **Frankfurt (eu-central-1)** o **Milan** se disponibile.
6. Premi **Create new project** e aspetta qualche minuto che finisca di prepararsi.

### 2.2 Creare le tabelle

1. Nel menu a sinistra di Supabase, premi **SQL Editor**.
2. Premi **New query**.
3. Apri il file `supabase/schema.sql` che trovi in questa cartella, copia **tutto** il suo contenuto e incollalo nell'editor.
4. Premi **Run** (in basso a destra).

Se tutto va bene, vedrai un messaggio di successo. Questo passaggio crea:

- la tabella degli **admin** (`admin_users`),
- la tabella delle **iscrizioni** (`iscrizioni`),
- la tabella delle **modifiche extra** (`contenuti_extra`),
- le regole di sicurezza: i lettori possono solo iscriversi e leggere, solo gli admin possono modificare e vedere gli iscritti,
- lo spazio `social` per l'immagine scaricabile della sezione Social.

> Se premi **Run** una seconda volta non succede niente di male: lo script è fatto per poter essere rieseguito.

### 2.3 Prendere le chiavi da dare a Vercel

1. Nel menu a sinistra, vai in **Project Settings** (icona ingranaggio) → **API**.
2. Copia questi due valori, ti serviranno nel Passo 3:
   - **Project URL** → sarà la variabile `VITE_SUPABASE_URL`
   - **anon public** (la chiave chiamata `anon`) → sarà la variabile `VITE_SUPABASE_ANON_KEY`

La chiave `anon` è fatta per stare nell'app pubblica: è sicura perché le regole create al punto 2.2 impediscono ai lettori di fare danni.

> **Non usare mai** la chiave `service_role`: quella è segreta e non deve mai finire nell'app né su GitHub.

---

## Passo 3 — Creare l'utente admin (tu)

L'admin sei tu (e, se vuoi, i collaboratori). Servono due cose: creare l'utente con email e password, e dire a Supabase che quell'email è un admin.

### 3.1 Creare l'utente

1. In Supabase, nel menu a sinistra, vai in **Authentication** → **Users**.
2. Premi **Add user** → **Create new user**.
3. Scrivi la tua email e scegli una password.
4. Se c'è la spunta **Auto Confirm User**, attivala (così non serve confermare via email).
5. Premi **Create user**.

### 3.2 Dire a Supabase che sei admin

1. Vai in **SQL Editor** → **New query**.
2. Incolla questa riga, sostituendo l'email con la tua (la stessa usata al punto 3.1):

   ```sql
   insert into public.admin_users (email) values ('tua-email@esempio.it')
   on conflict (email) do nothing;
   ```

3. Premi **Run**.

Fatto: con quella email e password potrai entrare nell'app esterna come admin.

Per aggiungere un collaboratore, ripeti i punti 3.1 e 3.2 con la sua email. Per togliere un admin, esegui invece:

```sql
delete from public.admin_users where email = 'email-da-togliere@esempio.it';
```

**Sezione proprietario (solo Ezio):** nell'app esterna, in **Impostazioni**, solo l'email proprietaria vede **Collaboratori autorizzati**: elenco, autorizzazione di una nuova email e revoca con conferma (il proprietario non può revocare se stesso). Per rendere la regola valida anche nel database, esegui **una volta** in Supabase → SQL Editor il file `supabase/owner.sql`: da quel momento solo il proprietario può aggiungere/togliere collaboratori, anche fuori dall'app. Il collaboratore autorizzato poi fa **Primo accesso** nella schermata iniziale, scrive la sua email e sceglie la sua password (se Supabase chiede la conferma via email, la conferma e poi accede).

**Cambiare / recuperare la password:** ogni collaboratore collegato trova in **Impostazioni → Cambia password** la sezione per cambiare la propria password (nuova password + ripetizione). Se l'ha dimenticata, nella schermata di accesso tocca **Password dimenticata?** dopo aver scritto la sua email: riceve un'email con un link che apre l'app per impostare la nuova password. Perché il link torni all'app, in Supabase vai in **Authentication → URL Configuration** e aggiungi tra i **Redirect URLs**: `https://adi-massafra.vercel.app/**`

> Consiglio: in **Authentication → Sign In / Providers** (o **Providers → Email**) puoi disattivare la registrazione libera (**Allow new users to sign up**), così nessuno può crearsi un account da solo. Gli admin li crei tu a mano come sopra.

---

## Passo 4 — Importare l'app in Vercel

Vercel pubblica l'app su internet partendo da GitHub.

1. Vai su [vercel.com](https://vercel.com) e accedi (meglio con GitHub).
2. Premi **Add New…** → **Project**.
3. Nella lista dei repository GitHub, scegli **`ADIMassafra/adi-massafra`** e premi **Import**.
   - Se non lo vedi, premi **Adjust GitHub App Permissions** e autorizza Vercel a vedere quel repository.
4. Vercel riconosce da solo che è un'app Vite: lascia le impostazioni così come sono (Framework Preset: **Vite**).
5. **Prima di premere Deploy**, apri la sezione **Environment Variables** e aggiungi le tre variabili del Passo 5.
6. Premi **Deploy** e aspetta che finisca (di solito 1–2 minuti).

Alla fine Vercel ti mostra il link pubblico dell'app, tipo `https://adi-massafra.vercel.app`. Quello è il link da condividere con i fratelli.

Da quel momento: **ogni modifica caricata su GitHub aggiorna l'app da sola**, senza fare altro.

---

## Passo 5 — Le variabili ambiente

Le "variabili ambiente" sono tre informazioni che l'app deve conoscere per funzionare. Vanno inserite in Vercel (Passo 4, punto 5). Se le hai dimenticate, puoi aggiungerle dopo: in Vercel vai nel progetto → **Settings** → **Environment Variables**, poi fai un nuovo deploy da **Deployments** → **Redeploy**.

| Nome | Valore | Dove lo trovi |
|---|---|---|
| `VITE_SUPABASE_URL` | L'indirizzo del tuo progetto Supabase, tipo `https://abcdefgh.supabase.co` | Supabase → Project Settings → API → **Project URL** |
| `VITE_SUPABASE_ANON_KEY` | La chiave pubblica `anon` (una lunga stringa) | Supabase → Project Settings → API → **anon public** |
| `VITE_SHEET_ID` | `1uL6nQG41AJvlfla0KkglW5x_kcuWX_Znq9_ZGLEIG6Y` | È l'ID del foglio Google dei contenuti, già pronto da copiare |

Nel file `.env.example` trovi gli stessi nomi, come promemoria.

> Se cambi una variabile in Vercel, ricordati di fare **Redeploy**: l'app già pubblicata non si aggiorna da sola quando cambia solo una variabile.

---

## Come aggiornare l'app in futuro

1. Le modifiche al codice vengono caricate su GitHub (puoi chiederlo a Muse).
2. Vercel se ne accorge e pubblica la nuova versione da solo, in 1–2 minuti.
3. Il link dell'app resta sempre lo stesso: i fratelli non devono fare nulla.

I contenuti (programmi, comunicazioni, ecc.) invece **non** richiedono aggiornamenti del codice: l'app li legge dal foglio Google, come spiegato qui sotto.

---

## Limiti noti (importante da sapere)

- **Pagine ebook e Apps Script:** per scrivere le pagine PDF nella colonna **Anteprima** del foglio serve il `Codice.gs` aggiornato (versione 4): incolla il nuovo codice in Apps Script e fai **Distribuisci → Gestisci distribuzioni → Modifica → Nuova versione → Distribuisci** (stesso URL). Finché non lo fai, le pagine caricate dall'app esterna restano su Supabase e si leggono nell'app esterna; dopo la nuova distribuzione, **Impostazioni → Google Fogli → Sincronizza ora** le sposta nel foglio per l'app Muse.

- **I contenuti del foglio Google restano sincronizzati con l'app Muse.** Programmi, comunicazioni, cantici, ebook, dirette, contatti e social che stanno nel foglio Google vengono letti sia dall'app Muse sia da questa app esterna. Se modifichi il foglio (o lo modifica l'app Muse), l'app esterna vede gli stessi contenuti aggiornati.

- **Le modifiche dall'app esterna vanno nel foglio Google** (dopo il collegamento qui sotto): programmi, comunicazioni, ebook, cantici, dirette, contatti e social inseriti/modificati/cancellati dall'app esterna finiscono nello stesso foglio dell'app Muse, quindi si vedono in entrambe. Finché il collegamento non è attivo, la modifica resta su Supabase e si vede solo nell'app esterna; poi **Impostazioni → Google Fogli → Sincronizza ora** la sposta nel foglio.

- **Le iscrizioni dall'app esterna** stanno su Supabase (elenco nell'app) e, dopo il collegamento, anche nel foglio privato delle iscrizioni condiviso con l'app Muse (schede **Iscrizioni** e **Iscritti**); − / + / Cancella aggiornano entrambi.

- **L'immagine scaricabile della sezione Social**, se caricata dall'app esterna, viene salvata nello spazio `social` di Supabase e si vede solo nell'app esterna.

- **Notifiche push:** chi attiva le notifiche nell'app esterna riceve una notifica per le novità, anche inserite dall'app esterna stessa (immediata al salvataggio dall'app esterna; controllo ogni 10 secondi per le novità dall'app Muse).

---

## Se qualcosa non funziona

- **L'app si apre ma è vuota / senza contenuti** → controlla che in Vercel ci sia `VITE_SHEET_ID` con il valore giusto e che il foglio Google sia condiviso in lettura a chiunque abbia il link. Poi fai **Redeploy**.
- **Non riesco a entrare come admin** → controlla di aver creato l'utente in Supabase (Passo 3.1) **e** di aver aggiunto la stessa email in `admin_users` (Passo 3.2). Le due email devono essere identiche.
- **Le iscrizioni non arrivano** → controlla `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` in Vercel, e che lo script `supabase/schema.sql` sia stato eseguito senza errori (Passo 2.2).
- **Ho cambiato una variabile ma non cambia nulla** → fai **Redeploy** in Vercel (Deployments → ⋯ → Redeploy).
- **La pagina si rompe ricaricando su una sezione interna** → il file `vercel.json` in questa cartella serve proprio a evitare questo problema; controlla che sia stato caricato su GitHub insieme al resto del codice.

Se resti bloccato, chiedi a Muse descrivendo cosa vedi sullo schermo (o mandando una foto): ti guiderà passo passo.

## Notifiche push (suono sul telefono)

All'apertura dell'app compare il riquadro **«🔔 Attiva le notifiche»**:
toccando **Attiva notifiche** il telefono chiede il permesso (regola dei
browser: parte solo dopo il tocco) e, se accettato, quel dispositivo
riceve una notifica con il suono predefinito quando c'è una novità
(programma, comunicazione, ebook, diretta, contatto, social).
Su iPhone funziona solo con l'app aggiunta alla schermata Home.

Attivazione una volta sola, tutto gratis:

1. **Supabase** → SQL Editor: esegui `supabase/push.sql`
   (prima sostituisci `IL-TUO-CRON-SECRET` con il valore `CRON_SECRET`).
   Crea le tabelle `push_subscriptions`/`push_state` e il controllo
   automatico ogni 10 secondi (pg_cron + pg_net).
2. **Vercel** → progetto `adi-massafra` → Settings → Environment
   Variables (Production), aggiungi: `VITE_VAPID_PUBLIC_KEY`,
   `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`,
   `CRON_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
   (vedi `.env.example`). La chiave privata VAPID e la secret Supabase
   non vanno mai su GitHub né in chat.
3. **Vercel** → Deployments → ultimo → **Redeploy** (per leggere le
   nuove variabili).
4. Apri l'app, tocca **Attiva notifiche**, accetta, poi inserisci una
   novità di prova: subito (dall'app esterna) o entro ~10 secondi (dall'app Muse) deve arrivare la notifica sonora.
   Il primo controllo crea solo la base (nessuna notifica per il passato).

Invio manuale di prova: `POST /api/send-push` con header
`Authorization: Bearer <CRON_SECRET>` e JSON `{"title":"...","body":"..."}`.


---

## Collegare la scrittura in Google Fogli (una volta sola)

Così l'app esterna e l'app Muse sono tutt'una: stessa fonte, il foglio Google.

1. Apri https://script.google.com con il tuo account Google e premi **Nuovo progetto**. Chiamalo `ADI Massafra - Fogli`.
2. Cancella il codice presente, incolla tutto il file `google-apps-script/Codice.gs` di questo progetto e premi **Salva** (icona dischetto).
3. A sinistra premi **Impostazioni progetto** (ingranaggio) → in fondo **Proprietà script** → **Aggiungi proprietà script**: nome `WEBHOOK_SECRET`, valore il segreto lungo che ti ha dato Muse. Premi **Salva proprietà script**.
4. In alto a destra premi **Distribuisci → Nuova distribuzione**. Tipo: **App web**. Descrizione: `ADI Massafra`. **Esegui come: Me**. **Chi ha accesso: Chiunque**. Premi **Distribuisci** e autorizza con il tuo account (se Google avvisa che l'app non è verificata: **Avanzate → Vai a ADI Massafra - Fogli**).
5. Copia l'**URL dell'app web** (finisce con `/exec`).
6. Su Vercel → progetto `adi-massafra` → **Settings → Environment Variables** aggiungi in **Production**:
   - `GOOGLE_SHEETS_WEBHOOK_URL` = l'URL `/exec` copiato
   - `GOOGLE_SHEETS_WEBHOOK_SECRET` = lo stesso segreto del punto 3
7. Su Vercel fai **Redeploy**.
8. Apri l'app esterna, entra come proprietario → **Impostazioni → Google Fogli → Sincronizza ora**. Da quel momento ogni inserimento dall'app esterna va direttamente nel foglio Google.

Il segreto non va mai in chat né su GitHub: sta solo nelle Proprietà script e su Vercel. Se un giorno lo perdi, ne crei uno nuovo e lo cambi in entrambi i posti (poi Redeploy).

## Sblocco collaboratori con impronta / PIN

- A ogni apertura dell'app la modalità collaboratore è bloccata: si resta lettori.
- Entrando in **Impostazioni** o toccando **Esci dall'anteprima**, l'app chiede lo sblocco con impronta, volto, PIN o segno del dispositivo (WebAuthn), se attivato su quel dispositivo; in alternativa si può sempre usare la password dell'account. Chi annulla o sbaglia resta lettore.
- L'attivazione si fa da **Impostazioni → Sblocco dispositivo** (o dalla scheda «Proteggi questo dispositivo») dopo il primo accesso con email e password. Vale per singolo dispositivo e singolo account: lo stesso collaboratore può attivarla su telefono e tablet, uno alla volta. La chiave privata resta sul dispositivo; l'app conserva solo identificativo e chiave pubblica per verificare la firma.
- **Disattiva su questo dispositivo** rimuove l'attivazione e si torna alla sola password. La funzione è reversibile anche nel codice: il punto precedente è il commit `0511d6e`.
- Dopo 2 minuti con l'app in secondo piano la modalità collaboratore si riblocca. Nota: è un blocco d'uso sull'interfaccia del dispositivo; l'autorizzazione vera resta email in `admin_users` + password Supabase.


## Accesso membri autorizzati (un solo dispositivo)

- Al primo avvio l'app mostra solo logo, **ADI Massafra**, «Accesso riservato ai membri comunitari», email, password, **Accedi**, **Primo accesso** e **Password dimenticata?**. Senza autorizzazione i contenuti non vengono caricati né mostrati.
- **Gerarchia (solo app esterna):** Ezio Pignatelli > Pastore > Collaboratori > Membri. In **Impostazioni** Pastore e collaboratori vedono solo **Cambio password**, **Sblocco dispositivo**, **Membri autorizzati** ed **Elenco iscritti**; tutti gli altri menù (**Collaboratori autorizzati**, **Immagine Social**, **Contenuti**, **Google Fogli**) li vede solo Ezio, anche lato server/API. Il Pastore ha gli stessi permessi dei collaboratori (contenuti nelle sezioni, autorizza/rifiuta richieste, iscritti, più dispositivi, sblocco dispositivo) e riceve la notifica di nuova richiesta come Ezio e i collaboratori. La lista **Membri autorizzati** mostra solo nome e cognome, con **camicia e cravatta oro = Pastore** e scudo dorato **= collaboratore** nella legenda; Ezio compare come **Ezio Pignatelli** senza etichette. Toccando un nome si apre la **Scheda membro** con email e **Copia email / Reset dispositivo / Rimuovi** su un solo rigo, più i pulsanti di ruolo secondo la gerarchia: Ezio vede **Pastore** e **Collaboratore**, il Pastore vede solo **Collaboratore**, i collaboratori non vedono pulsanti di ruolo; nella scheda di Ezio non ci sono pulsanti di ruolo e **Rimuovi/Reset dispositivo** sono disattivati per tutti. Solo Ezio assegna/toglie il Pastore (togliendolo, resta collaboratore; il Pastore è collaboratore in automatico); Ezio e il Pastore assegnano/tolgono il Collaboratore (togliendolo, resta membro su un solo dispositivo). **Rimuovi**: Ezio rimuove tutti, il Pastore collaboratori e membri, i collaboratori solo i membri; chi è rimosso perde subito accesso e notifiche. Le stesse regole sono applicate dal server/API, non solo dai pulsanti. I ruoli Pastore/Collaboratore assegnati dalla scheda stanno sul server in Supabase (`push_state` id=6, campi `roles`/`revokedAdmins`): **nessun SQL da eseguire** per questa funzione. I collaboratori storici in `admin_users` restano validi finché non vengono rimossi o retrocessi dalla scheda.
- Il lettore autorizzato fa il primo accesso con la sua email e sceglie la sua password; quel primo dispositivo resta collegato e la sessione resta memorizzata, quindi alle aperture successive non deve reinserire la password. Da un altro dispositivo l'accesso è bloccato finché Ezio, il Pastore o un collaboratore non fa **Reset dispositivo**; poi il primo accesso dal nuovo dispositivo lo collega, sempre uno solo.
- Nella home del lettore non c'è il pulsante **Esci**. Se un responsabile rimuove il lettore o resetta il dispositivo, l'app aperta lo rileva al ritorno in primo piano e comunque entro un minuto.
- Ezio, Pastore e collaboratori usano lo stesso unico account della schermata iniziale, possono entrare da più dispositivi e poi entrano in **Accesso responsabili** con lo sblocco impronta/PIN o password già esistente. Non devono fare un secondo accesso da lettori.
- **Password dimenticata?** invia il link alla email dell'utente; dal link imposta la nuova password e poi l'app ricontrolla autorizzazione e dispositivo.
- Tecnicamente l'elenco lettori e l'impronta del dispositivo collegato stanno nella riga privata `push_state` id 6, letta/scritta solo dal server Vercel con la chiave service role: non serve eseguire nuovo SQL perché la tabella esiste già. Iscrizioni e iscrizione alle notifiche richiedono la stessa autorizzazione.
- Punto zero reversibile prima di questa funzione: commit GitHub `9f2eb4ed9b5e667168437f6a32032bdb31e7be1a` e copia locale `adi-massafra-punti-zero/2026-12-29-prima-accesso-lettori`. Tornando a quel commit l'app torna aperta come prima; l'elenco lettori in Supabase resta innocuo e non viene letto dalla vecchia versione.
