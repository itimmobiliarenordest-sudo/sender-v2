/**
 * Worker "recensioni" (Cloudflare Workers)
 *
 * Ogni 30 minuti legge le nuove recensioni Google delle schede Gabetti
 * (Google Business Profile API) e le pubblica nel gruppo Telegram.
 * Espone anche /manual per il form manuale (manual.html) come piano B.
 *
 * Collegamenti da configurare nel pannello Cloudflare (vedi worker/ISTRUZIONI.md):
 *   KV namespace:  RECENSIONI_STORICO (già esistente)
 *   Secrets:       BOT_TOKEN, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ADMIN_KEY
 *   Variabili:     CHAT_ID (gruppo), CHAT_ID_DEBUG (chat di prova)
 *   Cron trigger:  *\/30 * * * *
 */

// Schede da controllare: si confronta il nome della scheda Google con queste parole.
const SEDI = ["Portogruaro", "San Vito", "Pordenone", "Udine"];

const EMOJIS = {
  5: ["🥳", "💪", "👏", "🦾", "🤟", "🤩", "🎉", "📈", "🎇", "🎆", "💣", "💥", "🥇", "🆒"],
  4: ["👍", "💪", "👏", "🦾", "🤟", "🤩", "🧨", "🥈"],
  3: ["😯", "🫤", "🤔", "🥉"],
  2: ["📉", "😠", "👿", "☔", "🙈", "💩"],
  1: ["🆘", "❗", "🤬", "😡", "🙈", "🚨", "💩"],
};
const STELLE = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const SCOPE = "https://www.googleapis.com/auth/business.manage https://www.googleapis.com/auth/spreadsheets";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function componiMessaggio({ agenzia, autore, stelle, data, testo, test }) {
  const n = Math.min(5, Math.max(1, parseInt(stelle, 10) || 3));
  const lista = EMOJIS[n];
  const emoji = lista[Math.floor(Math.random() * lista.length)];
  return (
    `${test ? "⚠️ [TEST] " : ""}${emoji} <b>Nuova recensione per ${esc(agenzia)}:</b>\n\n` +
    `👤 <b>${esc(autore || "Anonimo")}</b>\n📅 ${esc(data)}\n${"⭐".repeat(n)}\n\n` +
    `<i>${esc(testo || "(Nessun testo)")}</i>`
  );
}

async function inviaTelegram(env, testo, test = false) {
  const chatId = test ? env.CHAT_ID_DEBUG : (await env.RECENSIONI_STORICO.get("chat_id")) || env.CHAT_ID;
  const invia = (id) =>
    fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: id, text: testo, parse_mode: "HTML" }),
    }).then((r) => r.json());

  let r = await invia(chatId);
  // Se il gruppo è diventato "supergruppo" Telegram comunica il nuovo ID: lo salviamo e riproviamo.
  const nuovo = r?.parameters?.migrate_to_chat_id;
  if (!r.ok && nuovo && !test) {
    await env.RECENSIONI_STORICO.put("chat_id", String(nuovo));
    r = await invia(nuovo);
  }
  if (!r.ok) throw new Error(`Telegram: ${r.description || "errore"}`);
  return r;
}

// ---------- Google ----------

async function tokenGoogle(env) {
  const refresh = await env.RECENSIONI_STORICO.get("google_refresh_token");
  if (!refresh) throw new Error("Account Google non collegato: apri /collega-google?key=...");
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refresh,
      grant_type: "refresh_token",
    }),
  }).then((x) => x.json());
  if (!r.access_token) throw new Error(`Google token: ${JSON.stringify(r)}`);
  return r.access_token;
}

// Chiamata a Google con 3 tentativi se Google è momentaneamente non disponibile (errori 5xx o 429).
async function gget(url, token) {
  let ultimoErrore;
  for (let tentativo = 1; tentativo <= 3; tentativo++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (r.ok) return d;
    ultimoErrore = Object.assign(new Error(`Google ${r.status}: ${JSON.stringify(d.error || d)}`), { status: r.status });
    if (r.status < 500 && r.status !== 429) throw ultimoErrore;
    await new Promise((ok) => setTimeout(ok, 2000 * tentativo));
  }
  throw ultimoErrore;
}

// Trova le schede (account + location) che corrispondono alle SEDI.
async function trovaSchede(token) {
  const out = [];
  const acc = await gget("https://mybusinessaccountmanagement.googleapis.com/v1/accounts", token);
  for (const a of acc.accounts || []) {
    let pageToken = "";
    do {
      const d = await gget(
        `https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations` +
          `?readMask=name,title&pageSize=100${pageToken ? `&pageToken=${pageToken}` : ""}`,
        token
      );
      for (const l of d.locations || []) {
        const sede = SEDI.find((s) => (l.title || "").toLowerCase().includes(s.toLowerCase()));
        if (sede) out.push({ account: a.name, location: l.name, titolo: l.title, sede });
      }
      pageToken = d.nextPageToken || "";
    } while (pageToken);
  }
  return out;
}

// L'elenco delle sedi cambia di rado: lo si tiene in memoria per 24 ore.
async function elencoSchede(env, token) {
  const KV = env.RECENSIONI_STORICO;
  let schede = JSON.parse((await KV.get("schede_cache")) || "null");
  if (!schede || !schede.length) {
    schede = await trovaSchede(token);
    await KV.put("schede_cache", JSON.stringify(schede), { expirationTtl: 24 * 3600 });
  }
  return schede;
}

// ---------- Foglio Google ----------

const dataIT = (iso) => new Date(iso).toLocaleDateString("it-IT", { timeZone: "Europe/Rome" });
const rigaFoglio = (s, r) => [`Gabetti ${s.sede}`, dataIT(r.createTime), r.reviewer?.displayName || "Anonimo", STELLE[r.starRating] || ""];

async function gsend(method, url, token, body) {
  for (let tentativo = 1; tentativo <= 3; tentativo++) {
    const r = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok) return d;
    const err = new Error(`Google Sheets ${r.status}: ${JSON.stringify(d.error || d)}`);
    if (r.status < 500 && r.status !== 429) throw err;
    if (tentativo === 3) throw err;
    await new Promise((ok) => setTimeout(ok, 2000 * tentativo));
  }
}

// Una scheda senza recensioni o non ancora attiva su Google può rispondere 404: la si tratta come "nessuna recensione".
async function paginaRecensioni(token, s, pageToken = "") {
  try {
    return await gget(
      `https://mybusiness.googleapis.com/v4/${s.account}/${s.location}/reviews?pageSize=50&orderBy=updateTime%20desc` +
        (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""),
      token
    );
  } catch (e) {
    if (e.status === 404) return { reviews: [], nonDisponibile: true };
    throw e;
  }
}

async function tutteLeRecensioni(token, s) {
  const out = [];
  let pageToken = "";
  do {
    const d = await paginaRecensioni(token, s, pageToken);
    out.push(...(d.reviews || []));
    pageToken = d.nextPageToken || "";
  } while (pageToken);
  return out;
}

// Crea il foglio "Recensioni Gabetti" e ci scrive tutte le recensioni esistenti.
async function creaFoglio(env) {
  const KV = env.RECENSIONI_STORICO;
  const token = await tokenGoogle(env);
  const schede = await elencoSchede(env, token);
  const tutte = [];
  for (const s of schede) for (const r of await tutteLeRecensioni(token, s)) tutte.push({ s, r });
  tutte.sort((a, b) => a.r.createTime.localeCompare(b.r.createTime));

  const foglio = await gsend("POST", "https://sheets.googleapis.com/v4/spreadsheets", token, {
    properties: { title: "Recensioni Gabetti", locale: "it_IT", timeZone: "Europe/Rome" },
    sheets: [{ properties: { title: "Recensioni", gridProperties: { frozenRowCount: 1 } } }],
  });
  const id = foglio.spreadsheetId;
  await gsend("PUT", `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/Recensioni!A1?valueInputOption=USER_ENTERED`, token, {
    values: [["Sede", "Data", "Nominativo", "Stelle"], ...tutte.map(({ s, r }) => rigaFoglio(s, r))],
  });
  await gsend("POST", `https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`, token, {
    requests: [
      {
        repeatCell: {
          range: { sheetId: foglio.sheets[0].properties.sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: { userEnteredFormat: { textFormat: { bold: true } } },
          fields: "userEnteredFormat.textFormat.bold",
        },
      },
      { autoResizeDimensions: { dimensions: { sheetId: foglio.sheets[0].properties.sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 4 } } },
    ],
  });
  await KV.put("foglio_id", id);
  await KV.delete("foglio_coda");
  return { link: foglio.spreadsheetUrl, recensioni_scritte: tutte.length };
}

// Aggiunge al foglio le righe in coda; se Google non risponde restano in coda per il giro dopo.
async function aggiornaFoglio(env, token, nuoveRighe) {
  const KV = env.RECENSIONI_STORICO;
  const id = await KV.get("foglio_id");
  if (!id) return;
  const coda = [...JSON.parse((await KV.get("foglio_coda")) || "[]"), ...nuoveRighe];
  if (!coda.length) return;
  await KV.put("foglio_coda", JSON.stringify(coda));
  await gsend(
    "POST",
    `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/Recensioni!A:D:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    token,
    { values: coda }
  );
  await KV.delete("foglio_coda");
}

async function controllaRecensioni(env) {
  const KV = env.RECENSIONI_STORICO;
  const token = await tokenGoogle(env);
  const schede = await elencoSchede(env, token);
  const report = [];
  const errori = [];
  const righeFoglio = [];

  for (const s of schede) {
    try {
      const d = await paginaRecensioni(token, s);
      const recensioni = (d.reviews || []).sort((x, y) => x.createTime.localeCompare(y.createTime));

      // Si ricordano gli ID delle recensioni già viste (non solo la data): così una recensione
      // che Google mostra in ritardo, con una data precedente, viene comunque pubblicata.
      const chiaveVisti = `visti:${s.location}`;
      let visti = JSON.parse((await KV.get(chiaveVisti)) || "null");
      const primaVolta = !visti;
      if (primaVolta) {
        const ultima = await KV.get(`ultima:${s.location}`); // dato della versione precedente
        visti = recensioni.filter((r) => !ultima || r.createTime <= ultima).map((r) => r.reviewId);
      }
      const giaVisti = new Set(visti);
      const nuove = recensioni.filter((r) => !giaVisti.has(r.reviewId));

      for (const r of nuove) {
        await inviaTelegram(
          env,
          componiMessaggio({
            agenzia: `Gabetti ${s.sede}`,
            autore: r.reviewer?.displayName,
            stelle: STELLE[r.starRating],
            data: new Date(r.createTime).toLocaleDateString("it-IT", { timeZone: "Europe/Rome" }),
            testo: (r.comment || "").replace(/\(Translated by Google\)[\s\S]*$/, "").trim(),
          })
        );
        visti.push(r.reviewId);
        righeFoglio.push(rigaFoglio(s, r));
        await KV.put(chiaveVisti, JSON.stringify(visti.slice(-300)));
      }
      if (primaVolta || nuove.length) await KV.put(chiaveVisti, JSON.stringify(visti.slice(-300)));

      const ultimaRec = recensioni[recensioni.length - 1];
      report.push({
        scheda: s.titolo,
        nuove_inviate: nuove.length,
        ultima_recensione: ultimaRec
          ? `${ultimaRec.reviewer?.displayName} – ${new Date(ultimaRec.createTime).toLocaleString("it-IT", { timeZone: "Europe/Rome" })}`
          : d.nonDisponibile
            ? "nessuna (Google non restituisce recensioni per questa scheda)"
            : "nessuna",
      });
    } catch (e) {
      // Un errore su una sede non blocca le altre: si riprova al giro successivo.
      errori.push(`${s.titolo}: ${e.message}`);
      report.push({ scheda: s.titolo, errore: e.message });
    }
  }
  try {
    await aggiornaFoglio(env, token, righeFoglio);
  } catch (e) {
    errori.push(`Foglio: ${e.message}`);
  }
  if (errori.length) throw Object.assign(new Error(errori.join(" | ")), { report });
  return { schede_trovate: schede.length, dettaglio: report };
}

// ---------- HTTP ----------

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      (async () => {
        const KV = env.RECENSIONI_STORICO;
        // Finché l'account Google non è collegato non fa nulla (nessun avviso).
        if (!(await KV.get("google_refresh_token"))) return;
        try {
          await controllaRecensioni(env);
          await KV.delete("errori_consecutivi");
        } catch (e) {
          // Google ogni tanto è irraggiungibile per qualche minuto: si riprova ogni 30 minuti
          // e si avvisa solo se il problema dura da circa 2 ore, al massimo una volta ogni 6 ore.
          const n = parseInt((await KV.get("errori_consecutivi")) || "0", 10) + 1;
          await KV.put("errori_consecutivi", String(n));
          if (n < 4 || (await KV.get("avviso_inviato"))) return;
          await KV.put("avviso_inviato", "1", { expirationTtl: 6 * 3600 });
          await inviaTelegram(env, `⚠️ Bot recensioni: da circa 2 ore non riesco a leggere le recensioni. ${esc(e.message)}`, true).catch(() => {});
        }
      })()
    );
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { headers: CORS });
    const admin = url.searchParams.get("key") === env.ADMIN_KEY && !!env.ADMIN_KEY;
    const redirectUri = `${url.origin}/google-callback`;

    try {
      // Form manuale (manual.html)
      if (url.pathname === "/manual" && request.method === "POST") {
        const b = await request.json();
        await inviaTelegram(env, componiMessaggio(b), !!b.test);
        return json({ ok: true });
      }

      // 1) Collegamento una tantum dell'account Google proprietario delle schede
      if (url.pathname === "/collega-google") {
        if (!admin) return json({ errore: "chiave mancante o errata" }, 403);
        const state = crypto.randomUUID();
        await env.RECENSIONI_STORICO.put("oauth_state", state, { expirationTtl: 600 });
        const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        auth.search = new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: SCOPE,
          access_type: "offline",
          prompt: "consent",
          state,
        });
        return Response.redirect(auth.toString(), 302);
      }

      if (url.pathname === "/google-callback") {
        const state = await env.RECENSIONI_STORICO.get("oauth_state");
        if (!state || url.searchParams.get("state") !== state) return json({ errore: "sessione scaduta, riprova" }, 400);
        const r = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({
            code: url.searchParams.get("code") || "",
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
          }),
        }).then((x) => x.json());
        if (!r.refresh_token) return json({ errore: "Google non ha restituito il refresh token", dettaglio: r }, 400);
        await env.RECENSIONI_STORICO.put("google_refresh_token", r.refresh_token);
        await env.RECENSIONI_STORICO.delete("oauth_state");
        return new Response("✅ Account Google collegato. Puoi chiudere questa pagina.", {
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }

      // 2) Verifiche (solo con chiave)
      if (url.pathname === "/prova-telegram") {
        if (!admin) return json({ errore: "chiave mancante o errata" }, 403);
        const gruppo = url.searchParams.get("gruppo") === "1";
        await inviaTelegram(env, "✅ Prova bot recensioni: funziona.", !gruppo);
        return json({ ok: true, inviato_a: gruppo ? "gruppo" : "chat di prova" });
      }
      if (url.pathname === "/trova-chat") {
        if (!admin) return json({ errore: "chiave mancante o errata" }, 403);
        const tg = (m) => fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${m}`).then((x) => x.json());
        const me = await tg("getMe");
        if (!me.ok) return json({ errore: `Telegram: ${me.description}` }, 500);
        const hook = await tg("getWebhookInfo");
        const r = await tg("getUpdates");
        const chat = {};
        for (const u of r.result || []) {
          const c = (u.message || u.my_chat_member || u.edited_message || u.channel_post || {}).chat;
          if (c) chat[c.id] = { chat_id: String(c.id), nome: c.title || [c.first_name, c.last_name].filter(Boolean).join(" "), tipo: c.type };
        }
        return json({
          bot_collegato: "@" + me.result.username,
          webhook_attivo: hook.result?.url || "nessuno",
          aggiornamenti_ricevuti: (r.result || []).length,
          errore_getUpdates: r.ok ? undefined : r.description,
          chat_trovate: Object.values(chat),
          nota: "Se la lista è vuota: scrivi 'ciao' al bot qui sopra in privato e un messaggio nel gruppo, poi ricarica.",
        });
      }
      if (url.pathname === "/crea-foglio") {
        if (!admin) return json({ errore: "chiave mancante o errata" }, 403);
        const id = await env.RECENSIONI_STORICO.get("foglio_id");
        if (id && url.searchParams.get("nuovo") !== "1")
          return json({ gia_creato: `https://docs.google.com/spreadsheets/d/${id}`, nota: "Per crearne uno nuovo aggiungi &nuovo=1" });
        return json(await creaFoglio(env));
      }
      if (url.pathname === "/schede") {
        if (!admin) return json({ errore: "chiave mancante o errata" }, 403);
        return json(await trovaSchede(await tokenGoogle(env)));
      }
      if (url.pathname === "/controlla") {
        if (!admin) return json({ errore: "chiave mancante o errata" }, 403);
        try {
          return json(await controllaRecensioni(env));
        } catch (e) {
          return json({ errore: e.message, dettaglio: e.report }, 500);
        }
      }

      return json({ ok: true, servizio: "recensioni" });
    } catch (e) {
      return json({ errore: e.message }, 500);
    }
  },
};
