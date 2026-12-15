# Guida passo passo: bot Telegram (B) e Cloudflare (C)

Tempo totale: circa 30 minuti. Ti conviene usare il **computer**, con Telegram aperto
(app o https://web.telegram.org) e il browser in un'altra finestra.

Tieni aperto un **blocco note** (Note, Blocco note di Windows, Word…): ci incollerai
via via 3 cose che serviranno dopo:
- il **token** del bot (parte B1)
- la tua **parola segreta** (parte C4)
- i due **numeri di chat** (parte C6)

> Il token del bot è come la password del bot. Non mandarlo in chat a nessuno,
> nemmeno a me, e non metterlo in pagine web. Va solo nel blocco note e poi su Cloudflare.

---

## PARTE B — Il bot su Telegram

### B1. Creare il bot

1. In Telegram, in alto, tocca la **lente / barra di ricerca** e scrivi `BotFather`.
2. Apri **BotFather** (ha la spunta blu di verifica: deve essere quello, non altri).
3. Premi **Avvia** (o **Start**) in basso. Compare un elenco di comandi.
4. Scrivi `/newbot` e invia.
5. BotFather chiede il **nome** del bot: scrivi `Recensioni Gabetti` e invia.
6. Chiede lo **username**: deve finire con `bot` e non essere già usato.
   Prova `RecensioniGabettiNordestBot`. Se risponde che è già preso, prova con un'altra
   variante (es. `RecensioniGabettiNE_bot`).
7. Quando va a buon fine, BotFather risponde con un messaggio che inizia con
   **"Done! Congratulations on your new bot."** Dentro c'è una riga lunga tipo
   `7123456789:AAH...` sotto la scritta *"Use this token to access the HTTP API"*.
   **Quello è il token.** Toccalo (si copia da solo) e incollalo nel blocco note.

✅ **Ha funzionato se:** hai nel blocco note una riga che inizia con dei numeri, poi `:`, poi lettere.

### B2. Aggiungere il bot al gruppo delle recensioni

1. Apri il **gruppo** in cui vanno pubblicate le recensioni.
2. Tocca il **nome del gruppo** in alto: si apre la scheda del gruppo.
3. Tocca **Aggiungi membri** (su computer: icona omino con il "+", oppure **Aggiungi**).
4. Nella ricerca scrivi lo **username del bot** (quello del punto B1.6), selezionalo e conferma.
   - Se Telegram dice che non puoi aggiungere membri, chiedi a un amministratore del gruppo di farlo.
5. Consigliato: nella scheda del gruppo vai su **Amministratori → Aggiungi amministratore**,
   scegli il bot e conferma con **Salva** / **Fatto** (i permessi lasciali come sono).
6. Torna nel gruppo e **scrivi un messaggio qualsiasi**, es. `prova bot`.

✅ **Ha funzionato se:** nel gruppo compare la riga grigia "*Tu hai aggiunto Recensioni Gabetti*"
e il bot è nell'elenco membri.

### B3. Avviare la chat privata col bot

1. Nella ricerca di Telegram scrivi lo username del bot e aprilo.
2. Premi **Avvia** (Start) in basso.
   Il bot non risponderà nulla: è normale.

✅ **Ha funzionato se:** nella chat col bot vedi il tuo messaggio `/start`.

---

## PARTE C — Il servizio su Cloudflare

Usa lo **stesso account Cloudflare** del servizio annunci già esistente
(`telegram-gabetti-bot`). Se non ricordi l'accesso, chiedi a chi l'aveva creato.

> I nomi dei pulsanti di Cloudflare a volte cambiano leggermente. Se uno non lo trovi
> identico, cerca quello più simile; se ti blocchi scrivimi il numero del passo.

### C1. Creare il servizio (Worker)

> **Aggiornamento:** riutilizziamo il Worker `recensioni` che esiste già (e il suo magazzino KV `RECENSIONI_STORICO`). Salta C1 e C3: parti da C2 aprendo il Worker `recensioni`.

1. Vai su https://dash.cloudflare.com e accedi.
2. Nel menu a sinistra apri **Compute (Workers)** → **Workers & Pages**.
   Dovresti vedere nell'elenco `telegram-gabetti-bot`: sei nel posto giusto.
3. Premi il pulsante blu **Create** (o **Create application**).
4. Scegli **Start with Hello World!** (oppure scheda **Workers** → **Create Worker**).
5. Nel campo del nome scrivi esattamente: `recensioni`
6. Premi **Deploy**.
7. Compare la pagina "Congratulations" con un indirizzo tipo
   `recensioni.it-immobiliarenordest.workers.dev`.

✅ **Ha funzionato se:** aprendo quell'indirizzo vedi la scritta `Hello World!`.

### C2. Incollare il codice

1. Apri il file **recensioni-worker.js** che ti ho allegato nel progetto
   (o dalla PR su GitHub: cartella `worker`). Seleziona tutto (**Ctrl+A** / **Cmd+A**) e copia (**Ctrl+C** / **Cmd+C**).
2. Torna su Cloudflare, nella pagina del Worker `recensioni`, premi **Edit code**
   (in alto a destra, icona `</>`).
3. Si apre un editor con a sinistra il file `worker.js` e al centro poche righe di codice.
4. Clicca dentro il codice al centro, **Ctrl+A** per selezionare tutto, poi **Ctrl+V** per incollare.
5. Premi **Deploy** in alto a destra e conferma se lo chiede.
6. Torna indietro con la freccia in alto a sinistra (accanto al nome del Worker).

✅ **Ha funzionato se:** aprendo l'indirizzo `https://recensioni.it-immobiliarenordest.workers.dev`
ora vedi `"servizio": "recensioni-gabetti"` invece di Hello World.

### C3. Creare il "magazzino" dove il servizio si ricorda le recensioni già inviate (KV)

1. Nel menu a sinistra apri **Storage & Databases** → **Workers KV**.
2. Premi **Create instance** (o **Create namespace**).
3. Nome: `recensioni-stato` → **Create**.
4. Torna in **Workers & Pages** → clicca su `recensioni`.
5. Apri la scheda **Bindings** (o **Settings → Bindings**) → **Add binding**.
6. Scegli **KV namespace** → **Add binding**.
7. **Variable name**: `RECENSIONI_STORICO` (maiuscolo).
   **KV namespace**: scegli `recensioni-stato` dal menu.
8. Premi **Add binding** (o **Deploy**).

✅ **Ha funzionato se:** in Bindings compare una riga `RECENSIONI_STORICO`.

### C4. Inserire token e parola segreta

1. Inventa una **parola segreta** lunga, solo lettere e numeri, senza spazi
   (es. `GabettiRecensioni2026xQ7`). Scrivila nel blocco note.
2. Nel Worker `recensioni` vai su **Settings** → sezione **Variables and Secrets** → **Add**.
3. Compila così e poi premi **Deploy** (o **Save**):
   - **Type**: `Secret` — **Variable name**: `BOT_TOKEN` — **Value**: il token dal blocco note (B1).
4. Di nuovo **Add**, e poi **Deploy**:
   - **Type**: `Secret` — **Variable name**: `ADMIN_KEY` — **Value**: la tua parola segreta.

Attenzione a scrivere i nomi **esattamente così**, maiuscole e trattino basso compresi.

✅ **Ha funzionato se:** in Variables and Secrets vedi `BOT_TOKEN` e `ADMIN_KEY` con il valore nascosto (puntini).

### C5. Attivare il controllo automatico ogni 30 minuti

1. Sempre in **Settings**, sezione **Trigger Events** (o **Triggers**) → **Add** → **Cron Triggers**.
2. Se ti propone una scelta guidata, passa alla modalità **Cron expression** e scrivi: `*/30 * * * *`
   (asterisco, barra, 30, spazio, asterisco, spazio, asterisco, spazio, asterisco, spazio, asterisco).
3. Premi **Add** (o **Deploy**).

✅ **Ha funzionato se:** compare una riga che dice "ogni 30 minuti" o `*/30 * * * *`.

### C6. Trovare i numeri delle chat

1. Nel browser apri questo indirizzo, **sostituendo LA_TUA_PAROLA** con la parola segreta di C4:

   `https://recensioni.it-immobiliarenordest.workers.dev/trova-chat?key=LA_TUA_PAROLA`

2. Vedrai un testo con un elenco `chat_trovate`. Per ognuna ci sono `chat_id`, `nome`, `tipo`.
   - Quella con **tipo `group` o `supergroup`** e il nome del vostro gruppo: copia il suo
     `chat_id` (numero che inizia con `-`, segno meno compreso) nel blocco note come **GRUPPO**.
   - Quella con **tipo `private`** e il tuo nome: copia il suo `chat_id` come **PROVA**.
3. Se l'elenco è vuoto: scrivi un altro messaggio nel gruppo, aspetta 10 secondi e ricarica la pagina.
4. Torna in **Settings → Variables and Secrets** e aggiungi due variabili (**Type: `Text`**):
   - `CHAT_ID` = il numero GRUPPO
   - `CHAT_ID_DEBUG` = il numero PROVA
   Premi **Deploy**.

✅ **Ha funzionato se:** nel blocco note hai due numeri e su Cloudflare le due variabili sono salvate.

### C7. Prova finale

1. Apri (sempre con la tua parola al posto di LA_TUA_PAROLA):

   `https://recensioni.it-immobiliarenordest.workers.dev/prova-telegram?key=LA_TUA_PAROLA`

   → nella **chat privata col bot** deve arrivare "✅ Prova bot recensioni: funziona."
2. Poi apri lo stesso indirizzo aggiungendo in fondo `&gruppo=1`:

   `https://recensioni.it-immobiliarenordest.workers.dev/prova-telegram?key=LA_TUA_PAROLA&gruppo=1`

   → lo stesso messaggio deve arrivare **nel gruppo**.

✅ **Se arrivano entrambi i messaggi, le parti B e C sono finite.** Scrivimelo e passiamo
alla parte D (collegare Google, ultimo passo).

### Se compare un errore

| Cosa vedi | Cosa significa | Cosa fare |
|---|---|---|
| `chiave mancante o errata` | la parola nell'indirizzo è diversa da `ADMIN_KEY` | ricontrolla maiuscole/minuscole |
| `Telegram: Unauthorized` | token sbagliato | rifai C4 incollando di nuovo il token di B1 |
| `Telegram: chat not found` | numero chat sbagliato o bot non nel gruppo | rifai B2 e C6 |
| `Telegram: Forbidden: bot can't initiate conversation` | non hai premuto Avvia col bot | rifai B3 |
| `Cannot read properties of undefined (reading 'get')` | manca il collegamento KV | rifai C3, nome `RECENSIONI_STORICO` |
