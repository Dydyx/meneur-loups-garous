// Assistant de composition : moteur local (hors ligne) + option Claude (clé API personnelle).
import { ROLES, ROLE, STYLES } from './roles.js';

export function extraCards(counts) {
  let e = 0;
  for (const r of ROLES) if (r.extraCards && counts[r.id]) e += r.extraCards;
  return e;
}
export function totalCards(counts) {
  return Object.values(counts).reduce((a, b) => a + (b || 0), 0);
}
export function maxFor(role, settings) {
  if (role.id === 'loup') return settings?.maxLoups ?? role.box;
  return role.box;
}

// Indicateur d'équilibre (estimation grossière)
export function balance(counts, n) {
  let s = 0;
  for (const [id, c] of Object.entries(counts)) s += (ROLE[id]?.power ?? 0) * c;
  // Les cartes en trop (Voleur / Comédien) ne sont pas toutes en jeu : on pondère.
  const total = totalCards(counts) || 1;
  const v = (s * (n / total)) / Math.max(n, 1);
  let label, tone;
  if (v < 0.25) { label = 'Avantage loups'; tone = 'loups'; }
  else if (v > 1.7) { label = 'Avantage village'; tone = 'village'; }
  else { label = 'Plutôt équilibré'; tone = 'ok'; }
  return { value: v, label, tone };
}

const TARGET = { equilibre: 1.0, agressif: 0.55, strategique: 1.15, original: 0.95, chaotique: 0.8, debutant: 1.05 };

function weightedPick(items, weightFn, rnd) {
  const ws = items.map(weightFn);
  const sum = ws.reduce((a, b) => a + b, 0);
  if (sum <= 0) return null;
  let x = rnd() * sum;
  for (let i = 0; i < items.length; i++) { x -= ws[i]; if (x <= 0) return items[i]; }
  return items[items.length - 1];
}

function wolvesFor(n, style) {
  let w = n <= 6 ? 1 : Math.round(n / 4.3);
  if (style === 'agressif' && n >= 9) w += 1;
  if (style === 'debutant' && n >= 14) w -= 0;
  return Math.max(1, w);
}

function generateOnce(n, style, settings, opts, rnd) {
  const counts = {};
  const add = (id, k = 1) => { counts[id] = (counts[id] || 0) + k; };
  const used = id => counts[id] || 0;
  const avail = r => {
    if (r.filler) return false;
    if ((r.w[style] ?? 0) <= 0) return false;
    if (r.minPlayers && n < r.minPlayers) return false;
    if (r.needsEvents && !opts.evenements) return false;
    if (opts.exclude?.includes(r.id)) return false;
    return used(r.id) + (r.step || 1) <= maxFor(r, settings);
  };

  // 1) Loups
  const W = wolvesFor(n, style);
  let wolvesLeft = W;
  const specials = ROLES.filter(r => r.camp === 'loups' && r.id !== 'loup');
  const nbSpecials = style === 'agressif' ? 2 : style === 'debutant' ? 0 : (rnd() < 0.55 ? 1 : 0) + (n >= 16 && rnd() < 0.35 ? 1 : 0);
  for (let i = 0; i < nbSpecials && wolvesLeft > 1; i++) {
    const p = weightedPick(specials.filter(avail), r => r.w[style], rnd);
    if (!p) break;
    add(p.id); wolvesLeft--;
  }
  const maxL = maxFor(ROLE.loup, settings);
  add('loup', Math.min(wolvesLeft, maxL));
  wolvesLeft -= Math.min(wolvesLeft, maxL);
  // plus de loups que de cartes Simple Loup-Garou : on complète avec les loups spéciaux restants
  for (const r of specials) if (wolvesLeft > 0 && !used(r.id) && !(r.minPlayers && n < r.minPlayers)) { add(r.id); wolvesLeft--; }

  // 2) Solitaires
  let nbSolo = n >= 16 ? 2 : n >= 10 ? 1 : 0;
  if ((style === 'chaotique' || style === 'original') && n >= 8) nbSolo += 1;
  if (style === 'debutant') nbSolo = 0;
  const solos = ROLES.filter(r => r.camp === 'solitaire');
  for (let i = 0; i < nbSolo; i++) {
    const p = weightedPick(solos.filter(avail), r => r.w[style], rnd);
    if (!p) break;
    add(p.id);
  }

  // 3) Rôles du village et ambigus
  let slots = n - totalCards(counts);
  let extra = 0;
  const pool = () => ROLES.filter(r => (r.camp === 'village' || r.camp === 'ambigu') && avail(r));
  // rôles « cœur » prioritaires
  for (const id of ['voyante', 'sorciere']) {
    const r = ROLE[id];
    if (slots > 0 && avail(r) && rnd() < Math.min(0.97, r.w[style] / 5)) { add(id); slots--; }
  }
  let guard = 0;
  while (slots > 0 && guard++ < 200) {
    const p = weightedPick(pool().filter(r => (r.step || 1) <= slots && !(r.extraCards && (opts.noExtras))), r => r.w[style], rnd);
    if (!p) break;
    add(p.id, p.step || 1);
    slots -= p.step || 1;
    if (p.extraCards) extra += p.extraCards;
  }
  // 4) Cartes en plus (Voleur : 2, Comédien : 3) — jamais de loup pour le Comédien
  guard = 0;
  while (extra > 0 && guard++ < 200) {
    const p = weightedPick(pool().filter(r => !r.extraCards && (r.step || 1) <= extra), r => r.w[style] + 0.3, rnd);
    if (!p) break;
    add(p.id, p.step || 1); extra -= p.step || 1;
  }
  // 5) Simple Villageois uniquement si tous les rôles sont épuisés
  const missing = slots + extra;
  if (missing > 0) {
    // d'abord épuiser tous les autres rôles (villageois/ambigus, puis solitaires, puis loups)
    let m = missing;
    const rank = r => (r.camp === 'loups' ? 2 : r.camp === 'solitaire' ? 1 : 0);
    const anyRole = ROLES.filter(r => !r.filler && !r.extraCards && !(r.needsEvents && !opts.evenements)).sort((a, b) => rank(a) - rank(b));
    for (const r of anyRole) {
      while (m >= (r.step || 1) && used(r.id) + (r.step || 1) <= maxFor(r, settings)) { add(r.id, r.step || 1); m -= r.step || 1; }
    }
    if (m > 0) add('villageois', m);
  }
  for (const k of Object.keys(counts)) if (!counts[k]) delete counts[k];
  return counts;
}

export function suggestLocal({ n, style = 'equilibre', settings = {}, opts = {} }) {
  let seed = Date.now() % 100000;
  const rnd = Math.random;
  let best = null;
  for (let i = 0; i < 40; i++) {
    const c = generateOnce(n, style, settings, opts, rnd);
    const b = balance(c, n).value;
    const score = Math.abs(b - TARGET[style]) + rnd() * 0.25;
    if (!best || score < best.score) best = { counts: c, score };
  }
  const st = STYLES.find(s => s.id === style);
  const wolves = Object.entries(best.counts).filter(([id]) => ROLE[id].camp === 'loups').reduce((a, [, c]) => a + c, 0);
  return {
    counts: best.counts,
    explanation: `Style ${st.label.toLowerCase()} : ${wolves} loup${wolves > 1 ? 's' : ''} pour ${n} joueurs. ${st.desc}`,
    source: 'local',
  };
}

// Corrige une composition pour qu'elle respecte les contraintes (maximums, nombre de cartes, Villageois en dernier recours)
export function normalize(counts, n, style, settings = {}, opts = {}) {
  const c = {};
  for (const [id, k] of Object.entries(counts)) {
    const r = ROLE[id]; if (!r) continue;
    let v = Math.max(0, Math.floor(+k || 0));
    if (r.step) v = v >= r.step ? r.step : 0;
    v = Math.min(v, r.filler ? 30 : maxFor(r, settings));
    if (r.needsEvents && !opts.evenements) v = 0;
    if (v) c[id] = v;
  }
  const need = () => n + extraCards(c) - totalCards(c);
  // trop de cartes : on retire d'abord les villageois, puis des rôles au hasard (hors loups)
  let guard = 0;
  while (need() < 0 && guard++ < 100) {
    if (c.villageois) { c.villageois--; if (!c.villageois) delete c.villageois; continue; }
    const ids = Object.keys(c).filter(id => ROLE[id].camp !== 'loups' && !ROLE[id].step);
    if (!ids.length) break;
    const id = ids[Math.floor(Math.random() * ids.length)];
    c[id]--; if (!c[id]) delete c[id];
  }
  // pas assez : on complète avec des rôles disponibles du style, puis Villageois en dernier recours
  guard = 0;
  while (need() > 0 && guard++ < 100) {
    const cand = ROLES.filter(r => !r.filler && !r.extraCards && r.camp !== 'loups' && r.camp !== 'solitaire' && !(r.needsEvents && !opts.evenements) && (c[r.id] || 0) + (r.step || 1) <= maxFor(r, settings) && (r.step || 1) <= need());
    if (!cand.length) { c.villageois = (c.villageois || 0) + need(); break; }
    const p = weightedPick(cand, r => (r.w[style] ?? 0.5) + 0.2, Math.random);
    c[p.id] = (c[p.id] || 0) + (p.step || 1);
  }
  return c;
}

// --------- Claude (optionnel) ---------
const SDK_URL = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.8.0/+esm';

export async function suggestWithClaude({ apiKey, model, n, style, settings, opts, wish }) {
  const { default: Anthropic } = await import(SDK_URL);
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
  const catalog = ROLES.filter(r => !(r.needsEvents && !opts.evenements)).map(r => ({
    id: r.id, nom: r.name, camp: r.camp, max: r.filler ? 30 : maxFor(r, settings),
    cartes_par_ajout: r.step || 1, cartes_supplementaires: r.extraCards || 0,
    joueurs_min_conseille: r.minPlayers || 0, pouvoir: r.short,
  }));
  const st = STYLES.find(s => s.id === style);
  const system = `Tu es un meneur expert des Loups-Garous de Thiercelieux (édition Le Pacte). Tu proposes des compositions de rôles équilibrées et amusantes.
Règles strictes :
- Utilise uniquement les identifiants du catalogue fourni, sans dépasser leur "max".
- Le nombre total de cartes doit être exactement : nombre de joueurs + 2 si "voleur" est inclus + 3 si "comedien" est inclus.
- "soeurs" vaut exactement 2 cartes et "freres" exactement 3 cartes, ou 0.
- N'utilise JAMAIS "villageois" (Simple Villageois), sauf si tous les autres rôles non-loups sont déjà à leur maximum.
- Au moins un loup. Les cartes du Comédien ne peuvent pas être des loups.
- Réponds en français.`;
  const user = `Nombre de joueurs : ${n}
Style souhaité : ${st.label} — ${st.desc}
${wish ? 'Souhaits du meneur : ' + wish + '\n' : ''}Catalogue :
${JSON.stringify(catalog)}`;
  const schema = {
    type: 'object',
    properties: {
      roles: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, count: { type: 'integer' } }, required: ['id', 'count'], additionalProperties: false } },
      explication: { type: 'string' },
    },
    required: ['roles', 'explication'],
    additionalProperties: false,
  };
  const msg = await client.beta.messages.create({
    model: model || 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content: user }],
  });
  if (msg.stop_reason === 'refusal') throw new Error('Claude a refusé la demande.');
  const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
  const data = JSON.parse(text);
  const raw = {};
  for (const { id, count } of data.roles || []) raw[id] = (raw[id] || 0) + count;
  const counts = normalize(raw, n, style, settings, opts);
  return { counts, explanation: data.explication || '', source: 'claude' };
}
