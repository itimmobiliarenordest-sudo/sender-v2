# Recensioni Google → Telegram: cosa fare

Il nuovo sistema controlla da solo, ogni 30 minuti, le recensioni Google delle sedi
**Portogruaro, San Vito, Pordenone e Udine** e pubblica quelle nuove nel gruppo Telegram.
Il form manuale (`manual.html`) resta come piano B e passa dallo stesso servizio.

Per le parti B e C c'è una guida più dettagliata, clic per clic: `worker/GUIDA-PASSO-PASSO-B-C.md`.

I passi sono in ordine. La parte A è quella che richiede più tempo (Google deve approvare),
quindi conviene iniziarla subito.

---

## A. Chiedere a Google l'accesso alle recensioni (una volta sola)

Serve l'account Google che è **proprietario o gestore** delle schede.

1. Vai su <https://console.cloud.google.com/> con quell'account e crea un progetto
   (es. "Recensioni Gabetti").
2. Nella **Dashboard** del progetto copia il **Numero progetto** (Project number).
3. Compila il modulo <https://support.google.com/business/contact/api_default>:
   scegli **"Application for Basic API Access"**, inserisci il numero progetto e usa
   un indirizzo email che sia proprietario/gestore delle schede.
   Requisiti di Google: schede verificate da almeno 60 giorni e con un sito web indicato.
4. Attendi l'email di risposta (di solito qualche giorno, a volte fino a 2 settimane).
   Per controllare: in Cloud Console cerca "Google My Business API" → **Quote**.
   0 richieste/minuto = non ancora approvato; 300 = approvato.

## B. Nuovo bot Telegram

1. Su Telegram apri **@BotFather** → `/newbot` → scegli un nome (es. "Recensioni Gabetti")
   e un nome utente che finisca con `bot`. BotFather ti dà il **token**: copialo.
   **Non incollarlo in nessuna pagina HTML e non mandarlo in chat.** Va solo nel passo C.4.
2. Apri il gruppo delle recensioni → nome del gruppo → **Aggiungi membri** → cerca il bot → aggiungilo
   (meglio come amministratore). Poi scrivi un messaggio qualsiasi nel gruppo.
3. Apri la chat privata col bot e premi **Avvia** (`/start`): servirà per i messaggi di prova.

## C. Creare il servizio su Cloudflare

Usa lo stesso account Cloudflare del Worker `telegram-gabetti-bot`.

1. **Workers & Pages** → **Create** → **Create Worker** → nome: `recensioni-gabetti` → **Deploy**.
2. **Edit code**: cancella tutto, incolla il contenuto di `worker/recensioni-worker.js` → **Deploy**.
3. **Storage & Databases → KV** → **Create namespace** → nome `recensioni-stato`.
   Poi nel Worker: **Settings → Bindings → Add → KV namespace**, nome variabile `STATO`,
   namespace `recensioni-stato`.
4. **Settings → Variables and Secrets** → aggiungi:

   | Nome | Tipo | Valore |
   |---|---|---|
   | `BOT_TOKEN` | Secret | il nuovo token del passo B |
   | `ADMIN_KEY` | Secret | una parola lunga inventata da te (serve per le pagine di verifica) |
   | `CHAT_ID` | Text | ID del gruppo, dal passo C.6 |
   | `CHAT_ID_DEBUG` | Text | ID della tua chat privata col bot, dal passo C.6 |
   | `GOOGLE_CLIENT_ID` | Secret | dal passo D |
   | `GOOGLE_CLIENT_SECRET` | Secret | dal passo D |

5. **Settings → Trigger events → Add → Cron trigger** → `*/30 * * * *`.
6. Trova gli ID delle chat: dopo aver salvato `BOT_TOKEN` e `ADMIN_KEY`, apri
   `https://recensioni-gabetti.it-immobiliarenordest.workers.dev/trova-chat?key=LA_TUA_ADMIN_KEY`.
   Vedrai un elenco: il gruppo (tipo `group` o `supergroup`, numero che inizia con `-`) va in `CHAT_ID`,
   la tua chat privata (tipo `private`) va in `CHAT_ID_DEBUG`. Salva.
7. Verifica Telegram: apri
   `https://recensioni-gabetti.it-immobiliarenordest.workers.dev/prova-telegram?key=LA_TUA_ADMIN_KEY`
   → deve arrivare un messaggio di prova nella chat di prova. Aggiungendo `&gruppo=1`
   arriva nel gruppo.
   Da questo momento **il form manuale funziona di nuovo**.

## D. Collegare l'account Google (dopo l'approvazione del passo A)

1. In Cloud Console, nel progetto del passo A: **API e servizi → Libreria** → abilita
   **Google My Business API**, **My Business Account Management API** e
   **My Business Business Information API**.
2. **API e servizi → Schermata consenso OAuth**: tipo "Esterno", nome app "Recensioni Gabetti",
   aggiungi la tua email come utente di test, poi **Pubblica app** (così il collegamento non scade dopo 7 giorni).
3. **API e servizi → Credenziali → Crea credenziali → ID client OAuth** → tipo
   "Applicazione web" → in **URI di reindirizzamento autorizzati** inserisci
   `https://recensioni-gabetti.it-immobiliarenordest.workers.dev/google-callback`.
   Copia **ID client** e **Client secret** nei secret `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET` (passo C.4).
4. Apri `https://recensioni-gabetti.it-immobiliarenordest.workers.dev/collega-google?key=LA_TUA_ADMIN_KEY`,
   accedi con l'account proprietario delle schede e accetta. Deve comparire "✅ Account Google collegato".
5. Controllo schede: `.../schede?key=LA_TUA_ADMIN_KEY` deve elencare le 4 sedi.
6. Prima esecuzione: `.../controlla?key=LA_TUA_ADMIN_KEY`. La prima volta **non pubblica nulla**:
   segna solo l'ultima recensione esistente. Da lì in poi ogni nuova recensione arriva nel gruppo entro 30 minuti.

Se qualcosa si rompe (es. collegamento Google scaduto) il servizio avvisa nella chat di prova.
