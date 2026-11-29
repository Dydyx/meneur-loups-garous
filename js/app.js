import { ROLES, ROLE, CAMPS, STYLES, roleName, roleEmoji } from './roles.js';
import { suggestLocal, suggestWithClaude, extraCards, totalCards, maxFor, balance } from './suggest.js';
import * as G from './game.js';

const { esc } = G;
const $root = document.getElementById('app');

// ---------- Stockage ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};
const DEFAULT_OPTS = { maire: false, election: 'jour1', garde: false, evenements: false, bavarde: true, fratrie: false };
const OPTS_VERSION = 2;
const DEFAULT_SETUP = () => ({ players: Array.from({ length: 8 }, (_, i) => `Joueur ${i + 1}`), counts: {}, opts: { ...DEFAULT_OPTS }, style: 'equilibre', wish: '', explanation: '', assign: [], comedienCards: [] });

const S = {
  screen: 'home',
  settings: store.get('lg_settings', { maxLoups: 4, apiKey: '', model: 'claude-opus-5-5' }),
  setup: Object.assign(DEFAULT_SETUP(), store.get('lg_setup', {})),
  game: store.get('lg_game', null),
  hist: store.get('lg_hist', []),
  tab: 'flow', toast: '', busy: false, open: {}, sheet: null, reveal: null,
};
S.setup.opts = S.setup.optsV === OPTS_VERSION ? { ...DEFAULT_OPTS, ...S.setup.opts } : { ...DEFAULT_OPTS };
S.setup.optsV = OPTS_VERSION;
const save = () => { store.set('lg_setup', S.setup); store.set('lg_settings', S.settings); if (S.game) { store.set('lg_game', S.game); store.set('lg_hist', S.hist.slice(-40)); } };

function toast(msg) { S.toast = msg; render(); clearTimeout(toast.t); toast.t = setTimeout(() => { S.toast = ''; render(); }, 2600); }
function go(screen) { S.screen = screen; window.scrollTo(0, 0); render(); }
function snapshot() { S.hist.push(JSON.stringify(S.game)); if (S.hist.length > 40) S.hist.shift(); }

// ---------- Composition ----------
const N = () => S.setup.players.length;
const required = () => N() + extraCards(S.setup.counts);
function deck() { const d = []; for (const r of ROLES) for (let i = 0; i < (S.setup.counts[r.id] || 0); i++) d.push(r.id); return d; }
function setCount(id, delta) {
  const r = ROLE[id]; const c = S.setup.counts;
  const step = r.step || 1;
  const max = r.filler ? 30 : maxFor(r, S.settings);
  let v = (c[id] || 0) + delta * step;
  v = Math.max(0, Math.min(v, max));
  if (v) c[id] = v; else delete c[id];
  S.setup.assign = []; S.setup.comedienCards = [];
  save(); render();
}

// ---------- Vues ----------
const header = (title, back) => `<header class="top"><button class="icon-btn" data-act="go" data-to="${back}" aria-label="Retour">‹</button><h1>${title}</h1><span></span></header>`;

function vHome() {
  const g = S.game;
  return `<main class="home">
    <div class="moon-wrap"><div class="moon"></div><div class="eyes"><i></i><i></i></div></div>
    <h1 class="title">Le Meneur<br><small>de Thiercelieux</small></h1>
    <p class="tag">L’assistant du maître du jeu des Loups-Garous — édition Le Pacte</p>
    <div class="stack">
      ${g && !g.ended ? `<button class="btn primary big" data-act="resume">▶ Reprendre la partie <small>${G.phaseLabel(g)} • ${G.alive(g).length} survivants</small></button>` : ''}
      <button class="btn ${g && !g.ended ? '' : 'primary'} big" data-act="new">🌕 Nouvelle partie</button>
      <button class="btn" data-act="go" data-to="encyclo">📖 Les personnages</button>
      <button class="btn" data-act="go" data-to="settings">⚙️ Réglages</button>
    </div>
    <p class="foot">Application de fan non officielle. Les Loups-Garous de Thiercelieux est une marque d’Asmodee Group.</p>
  </main>`;
}

function vPlayers() {
  const p = S.setup.players;
  return `${header('Les joueurs', 'home')}<main>
    <section class="card">
      <div class="row between"><b>Nombre de joueurs</b>
        <div class="stepper"><button data-act="pcount" data-d="-1">−</button><span>${p.length}</span><button data-act="pcount" data-d="1">+</button></div>
      </div>
      <p class="hint">Saisissez les joueurs <b>dans l’ordre où ils sont assis</b>, dans le sens des aiguilles d’une montre : l’application s’en sert pour les voisins (Renard, Montreur d’Ours, Chevalier…).</p>
    </section>
    <ol class="plist">${p.map((n, i) => `<li><span class="num">${i + 1}</span><input class="inp" data-act="pname" data-i="${i}" value="${esc(n)}" maxlength="24" aria-label="Nom du joueur ${i + 1}">
      <button class="icon-btn sm" data-act="pmove" data-i="${i}" data-d="-1" aria-label="Monter">↑</button><button class="icon-btn sm" data-act="pmove" data-i="${i}" data-d="1" aria-label="Descendre">↓</button><button class="icon-btn sm" data-act="pdel" data-i="${i}" aria-label="Supprimer">✕</button></li>`).join('')}</ol>
    <div class="sticky-foot"><button class="btn primary big" data-act="toRoles">Choisir les rôles ›</button></div>
  </main>`;
}

function vRoles() {
  const c = S.setup.counts, o = S.setup.opts;
  const tot = totalCards(c), req = required();
  const ok = tot === req && tot > 0 && Object.keys(c).some(id => ROLE[id].wolf);
  const bal = tot ? balance(c, N()) : null;
  const ex = extraCards(c);
  const camps = Object.keys(CAMPS);
  return `${header('Les rôles', 'players')}<main>
    <section class="card assistant">
      <h2>✨ Assistant de composition</h2>
      <div class="styles">${STYLES.map(s => `<button class="style ${S.setup.style === s.id ? 'on' : ''}" data-act="style" data-id="${s.id}"><span>${s.emoji}</span>${s.label}</button>`).join('')}</div>
      <p class="hint">${STYLES.find(s => s.id === S.setup.style).desc}</p>
      ${S.settings.apiKey ? `<textarea class="inp" data-act="wish" rows="2" placeholder="Souhaits pour Claude (facultatif) : « beaucoup de bluff », « pas de solitaire »…">${esc(S.setup.wish)}</textarea>` : ''}
      <div class="row gap">
        <button class="btn primary" data-act="suggest">🎲 Proposer pour ${N()} joueurs</button>
        ${S.settings.apiKey ? `<button class="btn" data-act="suggestAI" ${S.busy ? 'disabled' : ''}>${S.busy ? '⏳ Claude réfléchit…' : '🤖 Demander à Claude'}</button>` : ''}
      </div>
      ${!S.settings.apiKey ? '<p class="hint small">Astuce : ajoutez votre clé API Claude dans les Réglages pour des propositions rédigées par l’IA.</p>' : ''}
      ${S.setup.explanation ? `<p class="expl">${esc(S.setup.explanation)}</p>` : ''}
    </section>

    <section class="card">
      <h2>⚙️ Options de la partie</h2>
      <label class="tog"><input type="checkbox" data-act="opt" data-key="maire" ${o.maire ? 'checked' : ''}> 👑 Capitaine (Maire) : voix double</label>
      ${o.maire ? `<div class="choices sm"><button class="choice ${o.election === 'debut' ? 'on' : ''}" data-act="optv" data-key="election" data-val="debut">Élu avant la 1re nuit</button><button class="choice ${o.election !== 'debut' ? 'on' : ''}" data-act="optv" data-key="election" data-val="jour1">Élu le premier jour</button></div>` : ''}
      <label class="tog"><input type="checkbox" data-act="opt" data-key="evenements" ${o.evenements ? 'checked' : ''}> 🌑 Cartes Événement Nouvelle Lune (débloque la Gitane)</label>
      ${o.maire ? `<label class="tog"><input type="checkbox" data-act="opt" data-key="garde" ${o.garde ? 'checked' : ''}> 🥁 Garde Champêtre (nommé par le Capitaine, avec cartes Événement)</label>` : ''}
      <label class="tog"><input type="checkbox" data-act="opt" data-key="bavarde" ${o.bavarde ? 'checked' : ''}> 🗣️ Voyante bavarde (le rôle vu est annoncé)</label>
      <label class="tog"><input type="checkbox" data-act="opt" data-key="fratrie" ${o.fratrie ? 'checked' : ''}> 👭 Sœurs et Frères se concertent une nuit sur deux</label>
    </section>

    ${camps.map(camp => `<section class="card camp camp-${camp}"><h2>${CAMPS[camp].label}</h2>
      ${ROLES.filter(r => r.camp === camp).map(r => {
        const v = c[r.id] || 0; const max = r.filler ? 30 : maxFor(r, S.settings);
        const off = r.needsEvents && !o.evenements;
        return `<div class="role-row ${v ? 'has' : ''} ${off ? 'off' : ''}">
          <button class="role-main" data-act="ropen" data-id="${r.id}"><span class="r-emo">${r.emoji}</span><span class="r-txt"><b>${r.name}</b>${r.ed ? `<em class="pill ed">${r.ed}</em>` : ''}${r.extraCards ? `<em class="pill">+${r.extraCards} cartes</em>` : ''}${off ? '<em class="pill">Événements requis</em>' : ''}<small>${S.open[r.id] ? r.long : r.short}</small></span></button>
          <div class="stepper sm"><button data-act="rc" data-id="${r.id}" data-d="-1" ${v ? '' : 'disabled'}>−</button><span>${v}</span><button data-act="rc" data-id="${r.id}" data-d="1" ${v >= max || off ? 'disabled' : ''}>+</button></div>
        </div>`;
      }).join('')}</section>`).join('')}
    <div class="sticky-foot">
      <div class="count ${ok ? 'ok' : tot > req ? 'over' : ''}">
        <b>${tot} / ${req} cartes</b><small>${N()} joueurs${ex ? ` + ${ex} au centre` : ''}</small>
        ${bal ? `<span class="bal bal-${bal.tone}">${bal.label}</span>` : ''}
      </div>
      <button class="btn primary" data-act="toDistrib" ${ok ? '' : 'disabled'}>Distribuer ›</button>
    </div>
  </main>`;
}

function remaining() {
  const pool = {}; deck().forEach(id => pool[id] = (pool[id] || 0) + 1);
  S.setup.comedienCards.forEach(id => pool[id]--);
  S.setup.assign.forEach(id => { if (id) pool[id]--; });
  return pool;
}
const comedienEligible = id => !ROLE[id].wolf && !['voleur', 'comedien', 'villageois', 'vv'].includes(id);

function vDistrib() {
  const c = S.setup.counts;
  const hasCom = !!c.comedien, hasVol = !!c.voleur;
  const pool = remaining();
  const left = Object.entries(pool).flatMap(([id, k]) => Array(Math.max(0, k)).fill(id));
  const assigned = S.setup.players.every((_, i) => S.setup.assign[i]);
  const comOk = !hasCom || S.setup.comedienCards.length === 3;
  const ok = assigned && comOk && left.length === (hasVol ? 2 : 0);
  const comCands = Object.entries(pool).filter(([id, k]) => k > 0 && comedienEligible(id)).map(([id]) => id);
  return `${header('Distribution', 'roles')}<main>
    <section class="card">
      <p class="hint">Distribuez les cartes physiques puis notez le rôle de chacun (demandez à chaque joueur de vous montrer discrètement sa carte), ou laissez l’application tirer au sort et faire passer le téléphone.</p>
      <div class="row gap"><button class="btn" data-act="dealRandom">🎲 Tirage au sort</button><button class="btn ghost" data-act="dealClear">Effacer</button></div>
    </section>
    ${hasCom ? `<section class="card"><h2>🎭 Cartes du Comédien (${S.setup.comedienCards.length}/3)</h2>
      <p class="hint">3 cartes à pouvoir (pas de loup), posées face visible au centre.</p>
      <div class="chips">${S.setup.comedienCards.map((id, i) => `<button class="chip on" data-act="comDel" data-i="${i}">${roleEmoji(id)} ${esc(roleName(id))} ✕</button>`).join('')}</div>
      ${S.setup.comedienCards.length < 3 ? `<div class="chips">${comCands.map(id => `<button class="chip" data-act="comAdd" data-id="${id}">${roleEmoji(id)} ${esc(roleName(id))}</button>`).join('') || '<p class="warn">Aucune carte éligible restante : ajoutez des rôles à pouvoir.</p>'}</div>` : ''}
    </section>` : ''}
    <section class="card"><h2>🃏 Rôle de chaque joueur</h2>
      <ul class="assign">${S.setup.players.map((n, i) => {
        const cur = S.setup.assign[i];
        const opts = Object.entries(pool).filter(([id, k]) => k > 0 || id === cur).map(([id]) => id);
        if (cur && !opts.includes(cur)) opts.push(cur);
        return `<li><span class="num">${i + 1}</span><b>${esc(n)}</b><select class="inp" data-act="assign" data-i="${i}"><option value="">— rôle —</option>${[...new Set(opts)].map(id => `<option value="${id}" ${cur === id ? 'selected' : ''}>${roleEmoji(id)} ${roleName(id)}</option>`).join('')}</select></li>`;
      }).join('')}</ul>
    </section>
    ${hasVol ? `<section class="card"><h2>🦹 Cartes du Voleur (${left.length}/2)</h2><p class="hint">Les cartes non distribuées restent face cachée au centre.</p><div class="chips">${left.map(id => `<span class="chip on">${roleEmoji(id)} ${esc(roleName(id))}</span>`).join('')}</div></section>`
      : left.length ? `<p class="warn">Cartes non attribuées : ${left.map(roleName).join(', ')}</p>` : ''}
    <div class="sticky-foot stack">
      <button class="btn" data-act="revealStart" ${assigned ? '' : 'disabled'}>📱 Montrer les rôles (passer le téléphone)</button>
      <button class="btn primary big" data-act="start" ${ok ? '' : 'disabled'}>🌙 Lancer la partie</button>
    </div>
  </main>`;
}

function vReveal() {
  const r = S.reveal; const i = r.i; const name = S.setup.players[i];
  if (i >= S.setup.players.length) return `<main class="reveal-screen"><h1>Tout le monde a vu son rôle</h1><button class="btn primary big" data-act="revealEnd">Retour au meneur</button></main>`;
  if (!r.show) return `<main class="reveal-screen"><p class="hint">Passez le téléphone à</p><h1>${esc(name)}</h1><button class="btn primary big" data-act="revealShow">👁️ Voir mon rôle</button><button class="btn ghost" data-act="revealEnd">Annuler</button></main>`;
  const role = ROLE[S.setup.assign[i]];
  return `<main class="reveal-screen"><p class="hint">${esc(name)}, tu es…</p>${roleCard(role)}<button class="btn primary big" data-act="revealNext">🙈 Cacher et passer</button></main>`;
}
const roleCard = r => `<div class="rcard camp-${r.camp}"><div class="rcard-emo">${r.emoji}</div><h2>${r.name}</h2><p class="pill">${CAMPS[r.camp].label}</p><p>${r.long}</p></div>`;

// ---------- Partie ----------
function vGame() {
  const g = S.game;
  const tabs = [['flow', '🌓', 'Déroulé'], ['dash', '📊', 'Tableau'], ['players', '👥', 'Joueurs'], ['log', '📜', 'Journal']];
  let body = '';
  if (S.tab === 'flow') body = vFlow(g);
  if (S.tab === 'dash') body = vDash(g);
  if (S.tab === 'players') body = vGPlayers(g);
  if (S.tab === 'log') body = `<section class="card"><ul class="log">${g.log.slice().reverse().map(l => `<li><span>${l.icon}</span><span>${esc(l.text)}</span></li>`).join('')}</ul></section>`;
  const win = !g.queue.length && !g.ended ? G.computeWin(g) : null;
  const showWin = win && g.dismissedWin !== win.title;
  return `<header class="top game-top ${g.phase}"><button class="icon-btn" data-act="go" data-to="home" aria-label="Accueil">⌂</button><h1>${G.phaseLabel(g)}</h1><span class="alive-count">${G.alive(g).length}/${g.players.length} 🧍</span></header>
    <main class="game ${g.phase}">${body}</main>
    <nav class="tabs">${tabs.map(([id, ic, l]) => `<button class="${S.tab === id ? 'on' : ''}" data-act="tab" data-id="${id}"><span>${ic}</span>${l}</button>`).join('')}</nav>
    ${g.queue.length ? vPrompt(g) : ''}
    ${!g.queue.length && showWin ? `<div class="overlay"><div class="modal win"><div class="win-emo">🏆</div><h2>${esc(win.title)}</h2><p>${esc(win.text)}</p><div class="stack"><button class="btn primary" data-act="endGame">Terminer la partie</button><button class="btn ghost" data-act="ignoreWin">Continuer quand même</button></div></div></div>` : ''}
    ${g.ended ? '' : ''}
    ${S.sheet ? vSheet(g, S.sheet) : ''}`;
}

function vFlow(g) {
  if (g.ended) {
    const w = G.computeWin(g);
    return `<section class="card center"><div class="win-emo">🏆</div><h2>${esc(w?.title || 'Partie terminée')}</h2><p>${esc(w?.text || '')}</p>
      <h3>Rôles</h3><ul class="final">${g.players.map(p => `<li class="${p.alive ? '' : 'dead'}">${roleEmoji(p.role)} <b>${esc(p.name)}</b> — ${roleName(p.role)}${p.origRole !== p.role ? ` <small>(au départ ${roleName(p.origRole)})</small>` : ''}${p.infected ? ' 🧛' : ''}</li>`).join('')}</ul>
      <div class="stack"><button class="btn primary" data-act="replay">🔁 Rejouer avec les mêmes joueurs</button><button class="btn" data-act="go" data-to="home">Accueil</button></div></section>`;
  }
  const st = G.currentStep(g);
  return `<section class="card step">
      <div class="step-head"><span class="step-emo">${st.emoji}</span><h2>${st.title(g)}</h2></div>
      <div class="step-body">${st.view(g)}</div>
    </section>
    <div class="flow-foot"><button class="btn ghost" data-act="undo" ${S.hist.length ? '' : 'disabled'}>↶ Annuler</button><button class="btn primary big" data-act="next">Suivant ›</button></div>`;
}

function vPrompt(g) {
  const v = G.promptView(g, g.queue[0]);
  return `<div class="overlay"><div class="modal"><h2>${v.title}</h2>${v.body}<div class="row gap end">${v.skip ? `<button class="btn ghost" data-act="pskip">${v.skip}</button>` : ''}<button class="btn primary" data-act="pok">${v.ok}</button></div></div></div>`;
}

function vDash(g) {
  const items = [];
  const add = (ic, label, val, cls = '') => items.push(`<div class="kv ${cls}"><span class="kv-ic">${ic}</span><span class="kv-l">${label}</span><span class="kv-v">${val}</span></div>`);
  const nm = id => id ? G.pn(g, id) : '—';
  const list = arr => arr.length ? arr.map(p => esc(p.name)).join(', ') : '—';
  const alive = G.alive(g);
  // La nuit en cours
  if (g.phase === 'night') {
    const r = G.resolveNight(g);
    add('🌙', 'Morts prévues cette nuit', r.deaths.length ? r.deaths.map(d => `${G.pn(g, d.id)} <small>(${G.causeLabel(d.cause)})</small>`).join('<br>') : 'Aucune pour l’instant', r.deaths.length ? 'bad' : '');
    if (r.notes.length) add('ℹ️', 'Sauvés / épargnés', r.notes.map(esc).join('<br>'));
    if (g.night.protected) add('🛡️', 'Protégé cette nuit', nm(g.night.protected));
  } else if (g.phase === 'day' && g.day.deaths?.length && G.currentStep(g)?.id === 'd_reveil') {
    add('☀️', 'À annoncer ce matin', g.day.deaths.map(d => G.pn(g, d.id)).join(', '), 'bad');
  }
  const counts = { loups: 0, village: 0, solitaire: 0 };
  alive.forEach(p => counts[G.team(g, p)]++);
  add('⚔️', 'Forces en présence', `🐺 ${counts.loups} • 🧑‍🌾 ${counts.village}${counts.solitaire ? ` • 🎯 ${counts.solitaire}` : ''}`);
  if (g.players.some(p => p.role === 'sorciere') || g.center.comedien.includes('sorciere')) add('🧪', 'Potions de la Sorcière', `${g.witch.life ? '💚 Vie' : '<s>Vie</s>'} • ${g.witch.death ? '💀 Mort' : '<s>Mort</s>'}`);
  if (g.opts.maire) add('👑', 'Capitaine', g.captainLost ? 'Charge perdue (Idiot)' : nm(g.captain));
  if (g.opts.garde) add('🥁', 'Garde Champêtre', nm(g.garde));
  if (g.lovers.length) add('💘', 'Amoureux', g.lovers.map(id => `${G.pn(g, id)}${G.P(g, id).alive ? '' : ' 💀'}`).join(' ❤ '));
  if (g.players.some(p => p.role === 'flute')) {
    const ch = alive.filter(p => p.charmed); const fl = alive.find(p => p.role === 'flute');
    add('🪈', `Charmés (${ch.length}/${Math.max(0, alive.length - (fl ? 1 : 0))})`, list(ch));
  }
  if (g.players.some(p => p.role === 'infect')) add('🧛', 'Infect Père des Loups', g.infectUsed ? `Utilisé — infecté : ${list(g.players.filter(p => p.infected))}` : 'Pouvoir disponible');
  if (g.players.some(p => p.role === 'gml')) add('🐗', 'Grand Méchant Loup', g.gmlActive ? 'Dévore 2 victimes' : 'A perdu son second repas');
  if (g.players.some(p => p.role === 'loup_blanc')) {
    const nx = g.phase === 'night' ? (g.turn % 2 === 0 ? g.turn : g.turn + 1) : ((g.turn + 1) % 2 === 0 ? g.turn + 1 : g.turn + 2);
    add('🤍', 'Loup-Garou Blanc', `Agit une nuit sur deux (nuits paires) — prochaine : nuit ${nx}`);
  }
  if (g.players.some(p => p.role === 'enfant')) add('🧒', 'Enfant Sauvage', g.wildTransformed ? 'Devenu Loup-Garou' : `Modèle : ${nm(g.wildModel)}`);
  if (g.players.some(p => p.role === 'chien_loup')) add('🐕', 'Chien-Loup', g.wolfDog ? (g.wolfDog === 'loup' ? 'Camp des loups' : 'Camp du village') : 'Pas encore choisi');
  if (g.players.some(p => p.role === 'renard')) add('🦊', 'Renard', g.foxActive ? 'Flair actif' : 'Pouvoir perdu');
  if (g.players.some(p => p.role === 'salvateur')) add('🛡️', 'Salvateur — dernier protégé', nm(g.salvLast));
  if (g.raven) add('🐦‍⬛', 'Corbeau (+2 voix)', nm(g.raven));
  if (g.players.some(p => p.role === 'juge')) add('⚖️', 'Juge Bègue', g.judgeUsed ? 'Second vote utilisé' : 'Second vote disponible');
  g.players.filter(p => p.role === 'ancien').forEach(p => add('👴', `Ancien (${esc(p.name)})`, p.alive ? `${p.lives} vie${p.lives > 1 ? 's' : ''}` : 'Mort'));
  g.players.filter(p => p.role === 'marionnettiste').forEach(p => add('🪆', `Marionnettiste (${esc(p.name)})`, !p.alive ? 'Mort' : g.puppetUsed ? 'Marionnette détruite — muet, prochaine désignation fatale' : 'Marionnette intacte'));
  if (g.players.some(p => p.role === 'singe')) add('🐒', 'Singe Savant', g.monkeyUsed ? 'Pouvoir utilisé' : 'Pouvoir disponible (une nuit)');
  if (g.players.some(p => p.role === 'mere')) add('🐾', 'Puissante Mère des Loups', `${g.turn <= 2 && g.phase !== 'day' || g.turn < 2 ? 'Retire un pouvoir les nuits 1 et 2' : 'Pouvoir terminé'}${g.players.some(p => p.lostPower) ? '<br><small>Pouvoirs retirés : ' + g.players.filter(p => p.lostPower).map(p => esc(p.name) + ' (' + roleName(p.lostPower) + ')').join(', ') + '</small>' : ''}`);
  if (g.villagePowersLost) add('⚠️', 'Villageois', 'Ont perdu leurs pouvoirs', 'bad');
  if (g.rustyPending) add('🗡️', 'Blessé par l’Épée Rouillée', `${nm(g.rustyPending)} (meurt la nuit prochaine)`, 'bad');
  if (g.center.comedien.length || g.center.comedienUsed.length) add('🎭', 'Cartes du Comédien', `${g.center.comedien.map(id => roleEmoji(id) + ' ' + roleName(id)).join(', ') || 'aucune'}${g.comedienDay ? `<br><small>Joue actuellement : ${roleName(g.comedienDay)}</small>` : ''}`);
  if (g.center.voleur.length) add('🦹', 'Centre (Voleur)', g.center.voleur.map(id => roleEmoji(id) + ' ' + roleName(id)).join(', '));
  if (Object.keys(g.sectGroups).length) add('🕯️', 'Groupes du Sectaire', `A : ${list(g.players.filter(p => g.sectGroups[p.id] === 'A' && p.alive))}<br>B : ${list(g.players.filter(p => g.sectGroups[p.id] === 'B' && p.alive))}`);
  if (g.boucVoters) add('🐐', 'Votants désignés par le Bouc', list(g.boucVoters.map(id => G.P(g, id))));
  if (g.spirite) add('🧿', 'Spirite désigné', nm(g.spirite));
  const dead = g.players.filter(p => !p.alive);
  return `<section class="card dash">${items.join('')}</section>
    ${dead.length ? `<section class="card"><h3>💀 Cimetière</h3><ul class="final">${dead.map(p => `<li class="dead">${roleEmoji(p.role)} <b>${esc(p.name)}</b> — ${roleName(p.role)} <small>${esc(p.deathTurn)} • ${G.causeLabel(p.deathCause)}</small></li>`).join('')}</ul></section>` : ''}`;
}

function badges(g, p) {
  const b = [];
  if (g.captain === p.id) b.push('👑');
  if (g.garde === p.id) b.push('🥁');
  if (g.lovers.includes(p.id)) b.push('💘');
  if (p.charmed) b.push('🎶');
  if (p.infected) b.push('🧛');
  if (G.isWolf(g, p) && !['loup', 'gml', 'infect', 'loup_blanc', 'mere'].includes(p.role)) b.push('🐺');
  if (p.muted) b.push('🤐');
  if (p.lostPower) b.push(`<small class="grp-tag">ex-${roleEmoji(p.lostPower)}</small>`);
  if (g.raven === p.id) b.push('🐦‍⬛');
  if (g.wildModel === p.id) b.push('🧒');
  if (p.revealed) b.push('🤪');
  if (g.night?.protected === p.id && g.phase === 'night') b.push('🛡️');
  if (g.sectGroups[p.id]) b.push(`<small class="grp-tag">${g.sectGroups[p.id]}</small>`);
  return b.join(' ');
}
function vGPlayers(g) {
  return `<section class="card"><p class="hint">Ordre de la table (sens horaire). Touchez un joueur pour corriger la partie à la main.</p>
    <ul class="gplayers">${g.players.map((p, i) => `<li class="${p.alive ? '' : 'dead'} team-${G.team(g, p)}"><button data-act="sheet" data-id="${p.id}"><span class="num">${i + 1}</span><span class="gp-emo">${roleEmoji(p.role)}</span><span class="gp-txt"><b>${esc(p.name)}</b><small>${roleName(p.role)}${p.alive ? '' : ' • 💀 ' + esc(p.deathTurn)}</small></span><span class="gp-b">${badges(g, p)}</span></button></li>`).join('')}</ul></section>`;
}
function vSheet(g, id) {
  const p = G.P(g, id);
  return `<div class="overlay" data-act="sheetClose"><div class="modal" data-stop>
    <h2>${roleEmoji(p.role)} ${esc(p.name)}</h2>
    <label class="lbl">Rôle actuel<select class="inp" data-act="gRole" data-id="${p.id}">${ROLES.map(r => `<option value="${r.id}" ${p.role === r.id ? 'selected' : ''}>${r.emoji} ${r.name}</option>`).join('')}</select></label>
    <div class="stack">
      ${p.alive ? `<button class="btn danger" data-act="gKill" data-id="${p.id}">💀 Éliminer (le meneur)</button>` : `<button class="btn" data-act="gRevive" data-id="${p.id}">✨ Ramener en jeu</button>`}
      <label class="tog"><input type="checkbox" data-act="gFlag" data-key="charmed" data-id="${p.id}" ${p.charmed ? 'checked' : ''}> 🎶 Charmé</label>
      <label class="tog"><input type="checkbox" data-act="gFlag" data-key="infected" data-id="${p.id}" ${p.infected ? 'checked' : ''}> 🧛 Infecté (devient loup)</label>
      ${g.opts.maire ? `<button class="btn" data-act="gCaptain" data-id="${p.id}">👑 Nommer Capitaine</button>` : ''}
    </div>
    <p class="hint small">Chaque modification peut être annulée avec « ↶ Annuler ».</p>
    <button class="btn primary" data-act="sheetClose">Fermer</button>
  </div></div>`;
}

function vEncyclo() {
  const order = ['Voleur', 'Comédien', 'Cupidon', 'Voyante', 'Singe Savant (une nuit)', 'Renard', 'Amoureux', 'Juge Bègue (signe)', 'Deux Sœurs', 'Trois Frères', 'Enfant Sauvage', 'Montreur d’Ours', 'Corbeau', 'Salvateur', 'Chien-Loup (choix)', 'Loups-Garous (+ Petite Fille)', 'Loup-Garou Blanc (nuits paires)', 'Infect Père des Loups', 'Puissante Mère des Loups (nuits 1 et 2)', 'Grand Méchant Loup', 'Sorcière', 'Gitane', 'Joueur de Flûte', 'Charmés'];
  return `${header('Les personnages', 'home')}<main>
    ${Object.keys(CAMPS).map(camp => `<section class="card camp camp-${camp}"><h2>${CAMPS[camp].label}</h2>${ROLES.filter(r => r.camp === camp).map(r => `<details class="ency"><summary><span class="r-emo">${r.emoji}</span><b>${r.name}</b>${r.box > 1 ? ` <small>×${r.box}</small>` : ''}${r.ed ? ` <em class="pill ed">${r.ed}</em>` : ''}</summary><p>${r.long}</p></details>`).join('')}</section>`).join('')}
    <section class="card"><h2>🌙 Ordre d’appel de la nuit</h2><ol class="order">${order.map(o => `<li>${o}</li>`).join('')}</ol><p class="hint">Voleur, Cupidon, Amoureux, Juge, Sœurs, Frères, Enfant Sauvage, Montreur et Chien-Loup ne sont appelés que la première nuit. Marionnettiste et Colosse n’ont pas d’appel : leur pouvoir se déclenche quand les loups les attaquent. L’ordre de l’édition 25 ans n’étant pas publié, le Singe Savant est placé après la Voyante et la Mère des Loups juste après le repas des loups. L’application n’appelle que les rôles en jeu.</p></section>
    <section class="card"><h2>☀️ Chaque journée</h2><ol class="order"><li>Révélation des victimes</li><li>Grognement de l’ours</li><li>Événement / Spirite / Garde Champêtre</li><li>Élection du Capitaine si besoin</li><li>Débat</li><li>Vote (Servante Dévouée, Ange, Idiot, Bouc)</li><li>Second vote si le Juge Bègue le décide</li></ol></section>
  </main>`;
}

function vSettings() {
  const s = S.settings;
  return `${header('Réglages', 'home')}<main>
    <section class="card"><h2>🃏 Cartes</h2>
      <div class="row between"><span>Nombre max. de Simples Loups-Garous <small class="hint">(4 dans la boîte)</small></span><div class="stepper"><button data-act="maxL" data-d="-1">−</button><span>${s.maxLoups}</span><button data-act="maxL" data-d="1">+</button></div></div>
    </section>
    <section class="card"><h2>🤖 Assistant Claude (facultatif)</h2>
      <p class="hint">Avec votre propre clé API Anthropic, l’assistant peut demander à Claude une composition sur mesure. La clé reste uniquement sur ce téléphone et n’est envoyée qu’à l’API d’Anthropic. Sans clé, l’assistant intégré fonctionne hors ligne.</p>
      <label class="lbl">Clé API<input class="inp" type="password" autocomplete="off" data-act="setKey" value="${esc(s.apiKey)}" placeholder="sk-ant-…"></label>
      <label class="lbl">Modèle<select class="inp" data-act="setModel">${[['claude-opus-5-5', 'Claude Opus 5.5 (recommandé)'], ['claude-sonnet-5-5', 'Claude Sonnet 5.5'], ['claude-haiku-5-5', 'Claude Haiku 5.5 (économique)']].map(([v, l]) => `<option value="${v}" ${s.model === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </section>
    <section class="card"><h2>📲 Installer l’application</h2>
      <p><b>Android (Chrome)</b> : menu ⋮ → « Ajouter à l’écran d’accueil » / « Installer l’application ».</p>
      <p><b>iPhone (Safari)</b> : bouton Partager → « Sur l’écran d’accueil ».</p>
      <p class="hint">Une fois installée, l’application fonctionne même sans connexion.</p>
    </section>
    <section class="card"><h2>🧹 Données</h2><button class="btn danger" data-act="wipe">Effacer la partie et les réglages</button></section>
  </main>`;
}

// ---------- Rendu ----------
function render() {
  let html = '';
  switch (S.screen) {
    case 'players': html = vPlayers(); break;
    case 'roles': html = vRoles(); break;
    case 'distrib': html = vDistrib(); break;
    case 'reveal': html = vReveal(); break;
    case 'game': html = S.game ? vGame() : vHome(); break;
    case 'encyclo': html = vEncyclo(); break;
    case 'settings': html = vSettings(); break;
    default: html = vHome();
  }
  if (S.toast) html += `<div class="toast">${esc(S.toast)}</div>`;
  $root.innerHTML = html;
  document.body.dataset.screen = S.screen;
  document.body.dataset.phase = S.screen === 'game' && S.game ? S.game.phase : '';
}

// ---------- Actions ----------
function gameMut(fn) { snapshot(); fn(S.game); save(); render(); }

const ACTIONS = {
  go: el => go(el.dataset.to),
  new: () => { S.setup.assign = []; S.setup.comedienCards = []; S.setup.opts = { ...DEFAULT_OPTS }; delete S.setup.counts.gitane; save(); go('players'); },
  resume: () => { S.tab = 'flow'; go('game'); },
  pcount: el => { const p = S.setup.players; if (+el.dataset.d > 0 && p.length < 40) p.push(`Joueur ${p.length + 1}`); if (+el.dataset.d < 0 && p.length > 4) p.pop(); S.setup.assign = []; save(); render(); },
  pmove: el => { const p = S.setup.players, i = +el.dataset.i, j = i + +el.dataset.d; if (j < 0 || j >= p.length) return; [p[i], p[j]] = [p[j], p[i]]; S.setup.assign = []; save(); render(); },
  pdel: el => { if (S.setup.players.length <= 4) return toast('Il faut au moins 4 joueurs.'); S.setup.players.splice(+el.dataset.i, 1); S.setup.assign = []; save(); render(); },
  toRoles: () => {
    const names = S.setup.players.map(n => n.trim());
    if (names.some(n => !n)) return toast('Chaque joueur doit avoir un nom.');
    if (new Set(names.map(n => n.toLowerCase())).size !== names.length) return toast('Deux joueurs portent le même nom.');
    S.setup.players = names; save(); go('roles');
  },
  style: el => { S.setup.style = el.dataset.id; save(); render(); },
  suggest: () => {
    const r = suggestLocal({ n: N(), style: S.setup.style, settings: S.settings, opts: S.setup.opts });
    S.setup.counts = r.counts; S.setup.explanation = r.explanation; S.setup.assign = []; S.setup.comedienCards = []; save(); render();
  },
  suggestAI: async () => {
    S.busy = true; render();
    try {
      const r = await suggestWithClaude({ apiKey: S.settings.apiKey, model: S.settings.model, n: N(), style: S.setup.style, settings: S.settings, opts: S.setup.opts, wish: S.setup.wish });
      S.setup.counts = r.counts; S.setup.explanation = '🤖 ' + r.explanation; S.setup.assign = []; S.setup.comedienCards = [];
    } catch (e) {
      console.error(e);
      toast('Claude indisponible (' + (e.status || e.message || 'erreur') + ') : proposition locale à la place.');
      ACTIONS.suggest();
    } finally { S.busy = false; save(); render(); }
  },
  ropen: el => { S.open[el.dataset.id] = !S.open[el.dataset.id]; render(); },
  rc: el => setCount(el.dataset.id, +el.dataset.d),
  optv: el => { S.setup.opts[el.dataset.key] = el.dataset.val; save(); render(); },
  toDistrib: () => go('distrib'),
  comAdd: el => { if (S.setup.comedienCards.length < 3) S.setup.comedienCards.push(el.dataset.id); save(); render(); },
  comDel: el => { S.setup.comedienCards.splice(+el.dataset.i, 1); save(); render(); },
  dealClear: () => { S.setup.assign = []; S.setup.comedienCards = []; save(); render(); },
  dealRandom: () => {
    const d = deck(); const c = S.setup.counts;
    const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    let com = [];
    if (c.comedien) {
      const elig = shuffle(d.filter(comedienEligible));
      if (elig.length < 3) return toast('Pas assez de cartes à pouvoir pour le Comédien.');
      com = elig.slice(0, 3);
    }
    const rest = [...d]; com.forEach(id => rest.splice(rest.indexOf(id), 1));
    // le Voleur et le Comédien doivent être distribués à des joueurs
    let tries = 0, hand;
    do { hand = shuffle([...rest]).slice(0, N()); tries++; } while (tries < 200 && ((c.voleur && !hand.includes('voleur')) || (c.comedien && !hand.includes('comedien'))));
    S.setup.comedienCards = com; S.setup.assign = hand; save(); render();
    toast('Rôles tirés au sort. Faites passer le téléphone ou notez-les.');
  },
  revealStart: () => { S.reveal = { i: 0, show: false }; go('reveal'); },
  revealShow: () => { S.reveal.show = true; render(); },
  revealNext: () => { S.reveal = { i: S.reveal.i + 1, show: false }; render(); },
  revealEnd: () => { S.reveal = null; go('distrib'); },
  start: () => {
    const left = Object.entries(remaining()).flatMap(([id, k]) => Array(Math.max(0, k)).fill(id));
    S.game = G.createGame({ players: S.setup.players, assign: S.setup.assign, center: { voleur: S.setup.counts.voleur ? left : [], comedien: [...S.setup.comedienCards] }, opts: { ...S.setup.opts }, counts: { ...S.setup.counts } });
    S.hist = []; S.tab = 'flow'; save(); go('game');
  },
  tab: el => { S.tab = el.dataset.id; window.scrollTo(0, 0); render(); },
  pick: el => {
    const g = S.game, k = el.dataset.key, id = el.dataset.id, max = +el.dataset.max;
    const cur = g.ui[k] || [];
    if (cur.includes(id)) g.ui[k] = cur.filter(x => x !== id);
    else g.ui[k] = max === 1 ? [id] : (cur.length < max ? [...cur, id] : cur);
    save(); render();
  },
  choose: el => { S.game.ui[el.dataset.key] = el.dataset.val; save(); render(); },
  sectgroup: el => { const g = S.game, id = el.dataset.id; g.sectGroups[id] = g.sectGroups[id] === 'A' ? 'B' : 'A'; save(); render(); },
  next: () => {
    const g = S.game;
    snapshot();
    const err = G.advance(g);
    if (err) { S.hist.pop(); return toast(err); }
    save(); window.scrollTo(0, 0); render();
  },
  undo: () => { const s = S.hist.pop(); if (!s) return; S.game = JSON.parse(s); save(); render(); toast('Action annulée.'); },
  pok: () => { snapshot(); const err = G.resolvePrompt(S.game, false); if (err) { S.hist.pop(); return toast(err); } save(); render(); },
  pskip: () => { snapshot(); G.resolvePrompt(S.game, true); save(); render(); },
  endGame: () => gameMut(g => { g.ended = true; G.log(g, 'Fin de la partie.', '🏆'); }),
  ignoreWin: () => gameMut(g => { g.dismissedWin = G.computeWin(g)?.title; }),
  replay: () => { S.setup.assign = []; S.setup.comedienCards = []; S.game = null; store.del('lg_game'); go('roles'); },
  timer: el => startTimer(+el.dataset.sec),
  sheet: el => { S.sheet = el.dataset.id; render(); },
  sheetClose: (el, e) => { if (e && e.target.closest('[data-stop]') && el.classList.contains('overlay')) return; S.sheet = null; render(); },
  gKill: el => gameMut(g => { G.kill(g, el.dataset.id, 'mj'); S.sheet = null; }),
  gRevive: el => gameMut(g => { G.revive(g, el.dataset.id); }),
  gCaptain: el => gameMut(g => { g.captain = el.dataset.id; g.hadCaptain = true; g.captainLost = false; G.log(g, `${G.P(g, el.dataset.id).name} est nommé Capitaine par le meneur.`, '👑'); S.sheet = null; }),
  maxL: el => { S.settings.maxLoups = Math.max(1, Math.min(12, S.settings.maxLoups + +el.dataset.d)); save(); render(); },
  wipe: () => { if (!confirm('Effacer la partie en cours, la composition et les réglages ?')) return; ['lg_game', 'lg_hist', 'lg_setup', 'lg_settings'].forEach(store.del); location.reload(); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('input', e => {
  const el = e.target; const a = el.dataset.act;
  if (a === 'pname') { S.setup.players[+el.dataset.i] = el.value; save(); }
  if (a === 'wish') { S.setup.wish = el.value; save(); }
  if (a === 'note') { S.game.ui[el.dataset.key] = el.value; save(); }
  if (a === 'setKey') { S.settings.apiKey = el.value.trim(); save(); }
});
document.addEventListener('change', e => {
  const el = e.target; const a = el.dataset.act;
  if (a === 'opt') { S.setup.opts[el.dataset.key] = el.checked; if (el.dataset.key === 'evenements' && !el.checked) { delete S.setup.counts.gitane; S.setup.opts.garde = false; } if (el.dataset.key === 'maire' && !el.checked) S.setup.opts.garde = false; save(); render(); }
  if (a === 'assign') { S.setup.assign[+el.dataset.i] = el.value || undefined; save(); render(); }
  if (a === 'flag') { S.game.ui[el.dataset.key] = el.checked; save(); }
  if (a === 'setModel') { S.settings.model = el.value; save(); }
  if (a === 'gRole') gameMut(g => { const p = G.P(g, el.dataset.id); G.log(g, `Le meneur change le rôle de ${p.name} : ${roleName(p.role)} → ${roleName(el.value)}.`, '✏️'); p.role = el.value; if (el.value === 'ancien') p.lives = 2; });
  if (a === 'gFlag') gameMut(g => { G.P(g, el.dataset.id)[el.dataset.key] = el.checked; });
});

// ---------- Minuteur ----------
let timerInt = null;
function startTimer(sec) {
  clearInterval(timerInt);
  const end = Date.now() + sec * 1000;
  const tick = () => {
    const out = document.getElementById('timer-out');
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    if (out) out.textContent = left ? `⏳ ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : '⏰ Temps écoulé !';
    if (!left) { clearInterval(timerInt); try { navigator.vibrate?.([300, 100, 300]); } catch { /* */ } }
  };
  tick(); timerInt = setInterval(tick, 500);
}

// ---------- Démarrage ----------
if (S.game && !S.game.ended) S.screen = 'home';
render();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
