// PokéScan — serveur local sans dépendance (Node 18+)
// Lancer :  node server.js   puis ouvrir http://localhost:4173
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const IMAGES = path.join(DATA, 'images');
const LIB_FILE = path.join(DATA, 'library.json');
fs.mkdirSync(IMAGES, { recursive: true });

// --- Config (.env optionnel à côté de server.js) ---
try {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
} catch {}
const PORT = Number(process.env.PORT || 4173);
const API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const TCGDEX = process.env.TCGDEX_BASE || 'https://api.tcgdex.net/v2';

// --- Librairie (fichier JSON sur disque) ---
const loadLib = () => { try { return JSON.parse(fs.readFileSync(LIB_FILE, 'utf8')); } catch { return []; } };
const saveLib = (lib) => {
  const tmp = LIB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(lib, null, 2));
  fs.renameSync(tmp, LIB_FILE);
};

// --- Prix ---
const num = (v) => (typeof v === 'number' && v > 0 ? v : null);
function pickPrices(card) {
  const cm = card?.pricing?.cardmarket || {};
  const tp = card?.pricing?.tcgplayer || {};
  // Cardmarket : les clés simples = l'annonce principale de la carte ; les clés "-holo" = sa version foil
  // (reverse sur les séries modernes). Une carte qui n'existe qu'en holo prend donc le prix principal.
  const main = num(cm.trend) ?? num(cm.avg);
  const foil = num(cm['trend-holo']) ?? num(cm['avg-holo']);
  const hasNormal = card?.variants?.normal !== false;
  return {
    updated: cm.updated || tp.updated || null,
    normal: { eur: main, usd: num(tp.normal?.marketPrice) },
    holo: { eur: hasNormal ? (foil ?? main) : main, usd: num((tp.holofoil || tp.holo)?.marketPrice) },
    reverse: { eur: foil, usd: num((tp['reverse-holofoil'] || tp.reverse)?.marketPrice) },
    cardmarket: { tendance: num(cm.trend), moyenne30j: num(cm.avg30), bas: num(cm.low), foilTendance: num(cm['trend-holo']), foilMoyenne30j: num(cm['avg30-holo']) },
  };
}
const withPrices = (card) => ({ ...card, _prices: pickPrices(card) });

// --- TCGdex ---
async function tcg(pathname) {
  const r = await fetch(TCGDEX + pathname, { headers: { accept: 'application/json' } });
  if (!r.ok) return null;
  return r.json();
}
const normId = (s) => String(s ?? '').trim().replace(/^0+/, '').toLowerCase();

async function searchCards({ name, localId, total, lang }) {
  const langs = [...new Set([lang, 'fr', 'en'].filter(Boolean))];
  const clean = String(name || '').trim();
  const tries = [...new Set([
    clean,
    clean.replace(/[\s-]+(ex|gx|v|vmax|vstar|v-union|break|lv\.?\s*x)$/i, ''),
    clean.split(/\s+/)[0],
  ].filter((s) => s && s.length > 1))];

  // On garde le premier essai qui contient le bon numéro ; sinon le premier essai non vide.
  let briefs = [], usedLang = langs[0], fallback = null;
  outer: for (const l of langs) {
    for (const t of tries) {
      const res = await tcg(`/${l}/cards?name=${encodeURIComponent(t)}`);
      if (!Array.isArray(res) || !res.length) continue;
      if (!localId || res.some((b) => normId(b.localId) === normId(localId))) { briefs = res; usedLang = l; fallback = null; break outer; }
      if (!fallback) fallback = { res, l };
    }
  }
  if (fallback) { briefs = fallback.res; usedLang = fallback.l; }
  if (!briefs.length && localId) {
    const res = await tcg(`/${usedLang}/cards?localId=${encodeURIComponent('eq:' + localId)}`);
    if (Array.isArray(res)) briefs = res;
  }
  if (localId) {
    const same = briefs.filter((b) => normId(b.localId) === normId(localId));
    if (same.length) briefs = same;
  }
  const details = (await Promise.all(
    briefs.slice(0, 12).map((b) => tcg(`/${usedLang}/cards/${encodeURIComponent(b.id)}`).catch(() => null))
  )).filter(Boolean);

  const score = (c) =>
    (localId && normId(c.localId) === normId(localId) ? 2 : 0) +
    (total && Number(c.set?.cardCount?.official) === Number(total) ? 2 : 0);
  details.sort((a, b) => score(b) - score(a));
  return { lang: usedLang, total: briefs.length, candidates: details.map((c) => ({ ...withPrices(c), _score: score(c) })) };
}

// --- Claude vision ---
const PROMPT = `Tu regardes une photo prise à la webcam. Si elle montre une carte Pokémon (JCC), lis ce qui est imprimé dessus.
Réponds UNIQUEMENT avec un objet JSON, sans texte autour :
{"is_card": true|false,
 "name": "nom exactement comme imprimé en haut de la carte",
 "language": "code de la langue de la carte: fr, en, de, es, it, pt, ja, ko, zh-tw...",
 "number": "numéro de collection avant la barre oblique, tel qu'imprimé (ex: 136, 045, TG12, SWSH123)",
 "set_total": "nombre après la barre oblique, ou null",
 "hp": nombre de PV ou null,
 "confidence": nombre entre 0 et 1}
Si un champ est illisible, mets null. N'invente rien.`;

async function identify(dataUrl) {
  if (!API_KEY) throw Object.assign(new Error('Clé API absente : mets ANTHROPIC_API_KEY dans le fichier .env puis relance le serveur.'), { status: 400 });
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/s.exec(dataUrl || '');
  if (!m) throw Object.assign(new Error('Image invalide'), { status: 400 });
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 400,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } },
        { type: 'text', text: PROMPT },
      ] }],
    }),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error('API Claude : ' + (body?.error?.message || r.status)), { status: 502 });
  const text = (body.content || []).map((c) => c.text || '').join('');
  const j = /\{[\s\S]*\}/.exec(text);
  if (!j) throw Object.assign(new Error('Réponse illisible du modèle'), { status: 502 });
  return JSON.parse(j[0]);
}

// --- Entrées de librairie ---
function makeEntry({ card, variant, condition, qty, photo, lang }) {
  const v = ['normal', 'holo', 'reverse'].includes(variant) ? variant : 'normal';
  const entryId = crypto.randomUUID();
  let photoFile = null;
  const m = /^data:image\/jpeg;base64,(.+)$/s.exec(photo || '');
  if (m) { photoFile = entryId + '.jpg'; fs.writeFileSync(path.join(IMAGES, photoFile), Buffer.from(m[1], 'base64')); }
  const prices = pickPrices(card);
  const { _prices, _score, ...clean } = card;
  return {
    entryId, addedAt: new Date().toISOString(), lang: lang || 'fr',
    variant: v, condition: String(condition || 'NM').slice(0, 20), qty: Math.max(1, parseInt(qty, 10) || 1),
    photo: photoFile, prices, card: clean,
  };
}

function toCsv(lib) {
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['Nom', 'Extension', 'Numéro', 'Rareté', 'Catégorie', 'Types', 'PV', 'Illustrateur', 'Variante', 'État', 'Quantité', 'Prix unitaire EUR', 'Prix unitaire USD', 'Total EUR', 'Ajoutée le', 'ID TCGdex'];
  const fr = (n) => (n == null ? '' : String(n.toFixed(2)).replace('.', ','));
  const rows = lib.map((e) => {
    const p = e.prices?.[e.variant] || {};
    return [e.card.name, e.card.set?.name, e.card.localId, e.card.rarity, e.card.category, (e.card.types || []).join(', '), e.card.hp,
      e.card.illustrator, e.variant, e.condition, e.qty, fr(p.eur), fr(p.usd), fr(p.eur != null ? p.eur * e.qty : null), e.addedAt.slice(0, 10), e.card.id].map(q).join(';');
  });
  return '﻿' + [head.map(q).join(';'), ...rows].join('\r\n');
}

// --- HTTP ---
const send = (res, status, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
};
const readJson = (req) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', (c) => { size += c.length; if (size > 12e6) { reject(Object.assign(new Error('Trop gros'), { status: 413 })); req.destroy(); } else chunks.push(c); });
  req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('JSON invalide'), { status: 400 })); } });
  req.on('error', reject);
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html'))
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'index.html')), 'text/html; charset=utf-8');

    if (req.method === 'GET' && p === '/api/status')
      return send(res, 200, { hasKey: !!API_KEY, model: MODEL });

    if (req.method === 'POST' && p === '/api/identify') {
      const { image } = await readJson(req);
      return send(res, 200, await identify(image));
    }

    if (req.method === 'GET' && p === '/api/search') {
      const q = Object.fromEntries(url.searchParams);
      if (!q.name && !q.localId) return send(res, 400, { error: 'Nom ou numéro requis' });
      return send(res, 200, await searchCards(q));
    }

    if (req.method === 'GET' && p.startsWith('/api/card/')) {
      const id = decodeURIComponent(p.slice('/api/card/'.length));
      const lang = (url.searchParams.get('lang') || 'fr').replace(/[^a-z-]/gi, '');
      const card = await tcg(`/${lang}/cards/${encodeURIComponent(id)}`);
      return card ? send(res, 200, withPrices(card)) : send(res, 404, { error: 'Carte introuvable' });
    }

    if (p === '/api/library') {
      if (req.method === 'GET') return send(res, 200, loadLib());
      if (req.method === 'POST') {
        const body = await readJson(req);
        if (!body.card?.id) return send(res, 400, { error: 'Carte manquante' });
        const lib = loadLib(); const entry = makeEntry(body);
        lib.unshift(entry); saveLib(lib);
        return send(res, 200, entry);
      }
    }

    if (p.startsWith('/api/library/') && p !== '/api/library/refresh') {
      const id = p.slice('/api/library/'.length);
      const lib = loadLib(); const i = lib.findIndex((e) => e.entryId === id);
      if (i < 0) return send(res, 404, { error: 'Entrée introuvable' });
      if (req.method === 'DELETE') {
        const [gone] = lib.splice(i, 1); saveLib(lib);
        if (gone.photo) fs.rm(path.join(IMAGES, path.basename(gone.photo)), { force: true }, () => {});
        return send(res, 200, { ok: true });
      }
      if (req.method === 'PATCH') {
        const b = await readJson(req);
        if (b.qty != null) lib[i].qty = Math.max(1, parseInt(b.qty, 10) || 1);
        if (['normal', 'holo', 'reverse'].includes(b.variant)) lib[i].variant = b.variant;
        if (b.condition != null) lib[i].condition = String(b.condition).slice(0, 20);
        saveLib(lib);
        return send(res, 200, lib[i]);
      }
    }

    if (req.method === 'POST' && p === '/api/library/refresh') {
      const lib = loadLib(); let updated = 0;
      for (const e of lib) {
        const card = await tcg(`/${e.lang || 'fr'}/cards/${encodeURIComponent(e.card.id)}`).catch(() => null);
        if (card?.pricing) { e.prices = pickPrices(card); e.card.pricing = card.pricing; updated++; }
      }
      saveLib(lib);
      return send(res, 200, { updated, total: lib.length });
    }

    if (req.method === 'GET' && p === '/api/library.csv')
      return send(res, 200, toCsv(loadLib()), 'text/csv; charset=utf-8', { 'content-disposition': 'attachment; filename="pokescan-librairie.csv"' });

    if (req.method === 'GET' && p.startsWith('/images/')) {
      const name = path.basename(p);
      if (!/^[a-f0-9-]+\.jpg$/.test(name)) return send(res, 404, { error: 'Introuvable' });
      const file = path.join(IMAGES, name);
      if (!fs.existsSync(file)) return send(res, 404, { error: 'Introuvable' });
      return send(res, 200, fs.readFileSync(file), 'image/jpeg');
    }

    send(res, 404, { error: 'Introuvable' });
  } catch (e) {
    send(res, e.status || 500, { error: e.message || 'Erreur serveur' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`PokéScan prêt : http://localhost:${PORT}`);
  console.log(API_KEY ? `Modèle : ${MODEL}` : 'Attention : pas de clé ANTHROPIC_API_KEY, seul le mode manuel fonctionnera.');
});
