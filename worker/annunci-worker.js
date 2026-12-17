// Worker "telegram-gabetti-bot": pubblica i nuovi annunci (vendita e affitto)
// sui canali Telegram Gabetti. Usato da telegram.html e affitto.html.
//
// Segreti da impostare su Cloudflare (Impostazioni → Variabili e segreti):
//   BOT_TOKEN        token del bot Telegram (da @BotFather), admin dei canali
//   GABETTI_API_KEY  chiave X-API-KEY di api.gabettigroup.com
// Niente token o chiavi in questo file: il repository è pubblico.

const API_URL = 'https://api.gabettigroup.com/portfolio2/api/Immobile/search';
const ID_AGENZIA = 904;

// CONFIGURAZIONE CHAT
const debug = false;
const ID_CANALE_AFFITTO = '-1002419450926'; // CANALE AFFITTI
const ID_GRUPPO = '-489618185';             // GRUPPO VENDITE ("Team Gabetti")
const ID_CANALE_VENDITE = '-1001452738600'; // CANALE VENDITE ("Gabetti")
const ID_DEBUG = '';                        // chat personale per i test (se debug = true)

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { headers: corsHeaders });

    if (url.pathname === '/get-status') {
      return json({ debug });
    }

    // Controllo senza pubblicare nulla: il bot è valido ed è admin dei canali?
    if (url.pathname === '/controlla-bot') {
      return json(await controllaBot(env));
    }

    if (url.pathname === '/get-immobile') {
      return json(await getImmobile(url, env));
    }

    if (url.pathname === '/send-telegram' && request.method === 'POST') {
      try {
        return json(await inviaAnnuncio(await request.json(), env));
      } catch (e) {
        return json({ ok: false, error: e.message, details: { description: e.message } }, 500);
      }
    }

    return new Response('Not Found', { status: 404, headers: corsHeaders });
  },
};

async function telegram(env, metodo, body) {
  if (!env.BOT_TOKEN) {
    return { ok: false, description: 'BOT_TOKEN non impostato nel Worker' };
  }
  const endpoint = `https://api.telegram.org/bot${env.BOT_TOKEN}/${metodo}`;
  const init = body instanceof FormData
    ? { method: 'POST', body }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  try {
    return await (await fetch(endpoint, init)).json();
  } catch (e) {
    return { ok: false, description: 'Telegram non raggiungibile: ' + e.message };
  }
}

async function controllaBot(env) {
  const me = await telegram(env, 'getMe');
  if (!me.ok) return { ok: false, bot: me.description || 'token non valido' };
  const risultato = { ok: true, bot: '@' + me.result.username, chat: {} };
  const chats = { 'canale vendite': ID_CANALE_VENDITE, 'canale affitti': ID_CANALE_AFFITTO, 'gruppo vendite': ID_GRUPPO };
  for (const [nome, id] of Object.entries(chats)) {
    const m = await telegram(env, 'getChatMember', { chat_id: id, user_id: me.result.id });
    if (!m.ok) {
      risultato.chat[nome] = 'NON raggiungibile: ' + m.description;
      risultato.ok = false;
      continue;
    }
    const s = m.result.status;
    const puoScrivere = s === 'creator' || s === 'member' ||
      (s === 'administrator' && (m.result.can_post_messages !== false)) ||
      (s === 'restricted' && m.result.can_send_messages);
    risultato.chat[nome] = puoScrivere ? `OK (${s})` : `il bot non può scrivere (${s})`;
    if (!puoScrivere) risultato.ok = false;
  }
  return risultato;
}

async function getImmobile(url, env) {
  const idRicercato = url.searchParams.get('id');
  const tipo = url.searchParams.get('tipo');
  const isVendita = (tipo !== 'affitto');

  const found = await searchImmobileParallel(idRicercato, isVendita, env);
  if (!found) return { success: false };

  const dizionarioTipologie = {
    '1-28': 'Appartamento', '6-5': 'Casa Indipendente', '16-12': 'Villa bifamiliare',
    '16-11': 'Villa singola', '6-14': 'Villa a schiera', '1': 'Appartamento',
    '5': 'Capannone', '6': 'Casa Indipendente', '9': 'Negozio', '14': 'Terreno',
    '16': 'Villa', '24': 'Ufficio', '10': 'Garage/Box', '7': 'Attico'
  };

  const idT = found.IdTipologia;
  const idS = found.IdSottotipologia;
  const chiaveComposta = `${idT}-${idS}`;
  const tipologiaPulita = dizionarioTipologie[chiaveComposta] || dizionarioTipologie[String(idT)] || found.NomeTipologia || 'Immobile';

  let camereLabel = 'Camere';
  let camereVal = found.NumeroCamereDaLetto || found.NumeroVani || '0';
  if (['Capannone', 'Negozio', 'Ufficio'].includes(tipologiaPulita)) {
    camereLabel = 'Locali';
    camereVal = found.NumeroLocali || found.NumeroVani || '0';
  }

  let fotoUrl = '';
  if (found.ListImmagini && found.ListImmagini.length > 0) {
    const soleFoto = found.ListImmagini.filter(img => img.tipoImmagine === 0).sort((a, b) => a.ordine - b.ordine);
    if (soleFoto.length > 0) {
      fotoUrl = `https://api.gabettigroup.com/images-web/immobili/2/${ID_AGENZIA}/${found.IdImmobile}/${soleFoto[0].filename}`;
    }
  }
  if (!fotoUrl) fotoUrl = found.UrlFoto || found.UrlImmaginePrincipale || '';

  return {
    success: true,
    tipologia: tipologiaPulita,
    comune: found.Indirizzo ? found.Indirizzo.comune : (found.NomeComune || 'N.D.'),
    via: found.Indirizzo ? `${found.Indirizzo.via || ''} ${found.Indirizzo.civico || ''}`.trim() : '',
    metri_quadri: found.Mq || found.SuperficieCommerciale || '0',
    camere: camereVal,
    camereLabel,
    bagni: found.NumeroBagni || '1',
    prezzo: found.Prezzo,
    img: fotoUrl,
    link: `https://www.gabetti.it/${isVendita ? 'vendita' : 'affitto'}/${found.UrlNomeProvincia}/${found.UrlNomeComune}/${found.UrlNomeTipologia}/${found.IdImmobile}`
  };
}

async function inviaAnnuncio(dati, env) {
  const tipologia = dati.tipologia;
  const isAffitto = dati.isAffitto === true;

  let labelVani;
  const numCamere = parseInt(dati.camere) || 0;
  if (['Capannone', 'Negozio', 'Ufficio'].includes(tipologia)) {
    labelVani = numCamere === 1 ? 'locale' : 'locali';
  } else {
    labelVani = numCamere === 1 ? 'camera' : 'camere';
  }
  const numBagni = parseInt(dati.bagni) || 0;
  const labelBagni = numBagni === 1 ? 'bagno' : 'bagni';

  const priceLabel = parseInt(dati.prezzo) === 0 ? 'Trattativa Riservata' :
    new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(dati.prezzo);

  const prefix = debug ? '⚠ [TEST] ' : '';

  let captionCanale = `${prefix}🏠 *${tipologia} a ${dati.comune}*\n\n📐 ${dati.metri_quadri} m²`;
  if (tipologia !== 'Terreno') {
    captionCanale += `\n🛌 ${numCamere} ${labelVani}\n🛀 ${numBagni} ${labelBagni}`;
  }
  if (dati.occupato) {
    captionCanale += `\n🗝 ${dati.occupato}`;
  }
  captionCanale += `\n💶 ${priceLabel}\n\nScopri di più 👇`;

  const keyboard = { inline_keyboard: [[{ text: "🚀 Vai all'annuncio", url: dati.link }]] };

  if (isAffitto) {
    const r = await sendTelegramPhoto(env, debug ? ID_DEBUG : ID_CANALE_AFFITTO, dati.img, captionCanale, keyboard);
    return esito([['canale affitti', r]]);
  }

  if (debug) {
    const r = await sendTelegramPhoto(env, ID_DEBUG, dati.img, captionCanale, keyboard);
    return esito([['chat di test', r]]);
  }

  let captionGruppo = `${prefix}✅ *Pubblicato nuovo immobile*\n\n🏠 *${tipologia} - ${dati.comune}*\n💰 Prezzo: ${priceLabel}\n📐 Superficie: ${dati.metri_quadri} m²`;
  if (tipologia !== 'Terreno') {
    captionGruppo += `\n✨ ${numCamere} ${labelVani}\n🛀 ${numBagni} ${labelBagni}`;
  }

  const rCanale = await sendTelegramPhoto(env, ID_CANALE_VENDITE, dati.img, captionCanale, keyboard);
  // Il gruppo riceve l'avviso solo se l'annuncio è davvero uscito sul canale.
  if (!rCanale.ok) return esito([['canale vendite', rCanale]]);
  const rGruppo = await sendTelegramPhoto(env, ID_GRUPPO, dati.img, captionGruppo, keyboard);
  return esito([['canale vendite', rCanale], ['gruppo vendite', rGruppo]]);
}

// Il modulo mostra "Errore Telegram: <description>" se ok è false.
function esito(risultati) {
  const errori = risultati.filter(([, r]) => !r.ok).map(([nome, r]) => `${nome}: ${r.description || 'errore sconosciuto'}`);
  if (errori.length === 0) return { ok: true };
  return { ok: false, details: { description: errori.join(' | ') } };
}

async function searchImmobileParallel(codiceOrId, isVendita, env) {
  if (!codiceOrId) return null;
  const pageSize = 30;
  const maxPages = 20;
  const promises = [];
  let foundItem = null;
  for (let i = 0; i < maxPages; i++) {
    const p = fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': env.GABETTI_API_KEY || '' },
      body: JSON.stringify({ pageNumber: i, pageSize, idAgenziaExternal: ID_AGENZIA, vendita: isVendita })
    })
      .then(res => res.json())
      .then(data => {
        if (data.items && !foundItem) {
          const item = data.items.find(it => it.IdImmobile.toString() === codiceOrId ||
            (it.CodiceRiferimento && it.CodiceRiferimento.toLowerCase() === codiceOrId.toLowerCase()));
          if (item) foundItem = item;
        }
      })
      .catch(() => {});
    promises.push(p);
  }
  await Promise.all(promises);
  return foundItem;
}

async function sendTelegramPhoto(env, chatId, photoUrl, caption, keyboard) {
  if (!chatId) return { ok: false, description: 'chat di destinazione non impostata' };
  if (photoUrl && photoUrl.startsWith('data:image')) {
    const base64Data = photoUrl.split(',')[1];
    const byteCharacters = atob(base64Data);
    const byteArray = new Uint8Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) byteArray[i] = byteCharacters.charCodeAt(i);
    const formData = new FormData();
    formData.append('chat_id', chatId);
    formData.append('photo', new Blob([byteArray], { type: 'image/jpeg' }), 'photo.jpg');
    formData.append('caption', caption);
    formData.append('parse_mode', 'Markdown');
    formData.append('reply_markup', JSON.stringify(keyboard));
    return telegram(env, 'sendPhoto', formData);
  }
  return telegram(env, 'sendPhoto', { chat_id: chatId, photo: photoUrl, caption, parse_mode: 'Markdown', reply_markup: keyboard });
}
