// Moteur de partie : état, déroulé nuit/jour, résolution des morts et conditions de victoire.
import { ROLE, roleName, roleEmoji } from './roles.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const WOLF_CARDS = ['loup', 'gml', 'infect', 'loup_blanc', 'mere'];
const VILLAGE_POWERS = ['voyante', 'renard', 'corbeau', 'salvateur', 'sorciere', 'gitane', 'montreur', 'juge', 'chasseur', 'idiot', 'chevalier', 'marionnettiste', 'singe', 'colosse'];

// ---------- Création ----------
export function createGame({ players, assign, center, opts, counts }) {
  const g = {
    v: 1, createdAt: Date.now(),
    opts, counts,
    players: players.map((name, i) => ({ id: 'p' + i, name, role: assign[i], origRole: assign[i], alive: true, lives: assign[i] === 'ancien' ? 2 : 1, charmed: false, infected: false, revealed: false, canVote: true })),
    center: { voleur: center.voleur || [], comedien: center.comedien || [], comedienUsed: [] },
    phase: 'prep', turn: 0, stepId: null, ui: {},
    witch: { life: true, death: true },
    lovers: [], wildModel: null, wildTransformed: false, wolfDog: null,
    foxActive: true, infectUsed: false, gmlActive: true, salvLast: null,
    raven: null, captain: null, captainLost: false, garde: null,
    sectGroups: {}, rustyPending: null, villagePowersLost: false,
    angelWindow: players.some((_, i) => assign[i] === 'ange'),
    judgeUsed: false, spirite: null, boucVoters: null,
    night: {}, day: {}, queue: [], log: [], winner: null, ended: false, dismissedWin: null,
  };
  log(g, `Début de la partie avec ${players.length} joueurs.`);
  g.stepId = firstStep(g, PREP);
  if (!g.stepId) startAfterPrep(g);
  return g;
}

// ---------- Utilitaires ----------
export const P = (g, id) => g.players.find(p => p.id === id);
export const alive = g => g.players.filter(p => p.alive);
export const pn = (g, id) => { const p = P(g, id); return p ? esc(p.name) : '—'; };
export const holders = (g, role) => alive(g).filter(p => p.role === role);
export const has = (g, role) => holders(g, role).length > 0;
export function isWolf(g, p) {
  if (!p) return false;
  return WOLF_CARDS.includes(p.role) || p.infected || (p.role === 'chien_loup' && g.wolfDog === 'loup') || (p.role === 'enfant' && g.wildTransformed);
}
export function team(g, p) {
  if (p.role === 'loup_blanc') return 'solitaire';
  if (isWolf(g, p)) return 'loups';
  if (['flute', 'ange', 'sectaire'].includes(p.role)) return 'solitaire';
  return 'village';
}
const powersOk = (g, role) => !(g.villagePowersLost && VILLAGE_POWERS.includes(role));
// joueurs qui exercent un rôle cette nuit (détenteurs + Comédien qui l'emprunte)
export function actors(g, role) {
  const list = holders(g, role);
  if (g.night?.comedienRole === role) list.push(...holders(g, 'comedien'));
  return list;
}
const acts = (g, role) => actors(g, role).length > 0 && powersOk(g, role);
export function effRoles(g, p) {
  const r = [p.role];
  if (p.role === 'comedien' && g.comedienDay) r.push(g.comedienDay);
  return r;
}
// voisins vivants : gauche = suivant dans l'ordre (sens horaire), droite = précédent
export function neighbors(g, id) {
  const al = alive(g);
  const i = al.findIndex(p => p.id === id);
  if (i < 0 || al.length < 2) return [];
  const left = al[(i + 1) % al.length], right = al[(i - 1 + al.length) % al.length];
  return left.id === right.id ? [left] : [left, right];
}
export function log(g, text, icon = '•') { g.log.push({ turn: g.turn, phase: g.phase, text, icon }); }
const phaseLabel = g => g.phase === 'night' ? `Nuit ${g.turn}` : g.phase === 'day' ? (g.turn === 0 ? 'Jour 0' : `Jour ${g.turn}`) : 'Préparation';
export { phaseLabel };

// ---------- Morts et déclencheurs ----------
const CAUSES = { loups: 'dévoré par les loups', gml: 'dévoré par le Grand Méchant Loup', lgb: 'tué par le Loup-Garou Blanc', poison: 'empoisonné par la Sorcière', vote: 'éliminé par le vote du village', chasseur: 'abattu par le Chasseur', chagrin: 'mort de chagrin (amoureux)', bouc: 'Bouc Émissaire (égalité)', epee: 'mort du tétanos (Épée Rouillée)', mj: 'éliminé par le meneur', singe: 'a découvert un loup (Singe Savant)', colosse: 'emporté par le Colosse' };
export const causeLabel = c => CAUSES[c] || c;

export function kill(g, id, cause) {
  const p = P(g, id);
  if (!p || !p.alive) return;
  p.alive = false; p.deathCause = cause; p.deathTurn = phaseLabel(g);
  log(g, `${p.name} (${roleName(p.role)}) — ${causeLabel(cause)}.`, '💀');
  if (p.role === 'ange' && g.angelWindow) {
    g.winner = { camp: 'ange', title: 'L’Ange gagne !', text: `${p.name} était l’Ange et a été éliminé au premier tour. La partie s’arrête.` };
  }
  if (g.lovers.includes(id)) {
    const other = g.lovers.find(x => x !== id);
    if (P(g, other)?.alive) { g.queue.push({ type: 'info', text: `💔 ${P(g, other).name} était amoureux de ${p.name} et meurt de chagrin.` }); kill(g, other, 'chagrin'); }
  }
  if (effRoles(g, p).includes('chasseur') && powersOk(g, 'chasseur')) g.queue.push({ type: 'chasseur', id });
  if (g.captain === id) { g.captain = null; g.queue.push({ type: 'successeur', id }); }
  if (g.garde === id) { g.garde = null; if (g.opts.garde) g.queue.push({ type: 'info', text: 'Le Garde Champêtre est mort : le Capitaine en nommera un nouveau.' }); }
  if (g.wildModel === id && !g.wildTransformed && has(g, 'enfant')) {
    g.wildTransformed = true;
    g.queue.push({ type: 'info', text: `🧒 Le modèle de l’Enfant Sauvage est mort : ${holders(g, 'enfant').map(x => x.name).join(', ')} devient Loup-Garou (sans l’annoncer). Réveillez-le avec les loups dès la prochaine nuit.` });
    log(g, 'L’Enfant Sauvage devient Loup-Garou.', '🧒');
  }
  if (['loup', 'gml', 'infect', 'loup_blanc', 'mere', 'enfant', 'chien_loup'].includes(p.role) || p.infected) {
    if (g.gmlActive && g.players.some(x => x.role === 'gml')) log(g, 'Le Grand Méchant Loup perd son second repas.', '🐗');
    g.gmlActive = false;
  }
  if (p.role === 'ancien' && ['vote', 'poison', 'chasseur'].includes(cause) && !g.villagePowersLost) {
    g.villagePowersLost = true;
    g.queue.push({ type: 'info', text: '👴 L’Ancien a été tué par le village : les villageois perdent leurs pouvoirs jusqu’à la fin de la partie.' });
    log(g, 'Les villageois perdent leurs pouvoirs (Ancien).', '👴');
  }
  if (effRoles(g, p).includes('colosse') && powersOk(g, 'colosse') && ['loups', 'gml'].includes(cause)) g.queue.push({ type: 'colosse', id, cause });
  if (p.role === 'chevalier' && ['loups', 'gml'].includes(cause)) {
    const order = g.players; // ordre complet ; on cherche le 1er loup vivant à gauche
    const i = order.findIndex(x => x.id === id);
    for (let k = 1; k < order.length; k++) {
      const q = order[(i + k) % order.length];
      if (q.alive && isWolf(g, q)) { g.rustyPending = q.id; break; }
    }
    if (g.rustyPending) g.queue.push({ type: 'info', text: `🗡️ L’Épée Rouillée a blessé ${P(g, g.rustyPending).name} : il mourra au début de la nuit prochaine.` });
  }
}

export function revive(g, id) {
  const p = P(g, id); if (!p) return;
  p.alive = true; p.deathCause = null; log(g, `${p.name} est ramené en jeu par le meneur.`, '✨');
}

// ---------- Victoire ----------
export function computeWin(g) {
  if (g.winner) return g.winner;
  const al = alive(g);
  if (!al.length) return { camp: 'aucun', title: 'Personne ne gagne', text: 'Il n’y a plus aucun survivant.' };
  const [a, b] = g.lovers;
  if (al.length === 2 && al.every(p => g.lovers.includes(p.id))) {
    const pa = P(g, a), pb = P(g, b);
    if (team(g, pa) !== team(g, pb)) return { camp: 'amoureux', title: 'Les Amoureux gagnent !', text: `${pa.name} et ${pb.name} sont les derniers survivants.` };
  }
  const flute = al.find(p => p.role === 'flute' && !p.infected);
  if (flute && al.length > 1 && al.filter(p => p.id !== flute.id).every(p => p.charmed)) return { camp: 'flute', title: 'Le Joueur de Flûte gagne !', text: `Tous les survivants sont charmés par ${flute.name}.` };
  if (al.length === 1 && al[0].role === 'loup_blanc') return { camp: 'loup_blanc', title: 'Le Loup-Garou Blanc gagne !', text: `${al[0].name} est le seul survivant.` };
  const sect = al.find(p => p.role === 'sectaire' && !p.infected);
  if (sect && g.sectGroups[sect.id]) {
    const mine = g.sectGroups[sect.id];
    if (!al.some(p => g.sectGroups[p.id] && g.sectGroups[p.id] !== mine)) return { camp: 'sectaire', title: 'L’Abominable Sectaire gagne !', text: `Tout le groupe ennemi de ${sect.name} a été éliminé.` };
  }
  const wolves = al.filter(p => isWolf(g, p));
  const others = al.filter(p => !isWolf(g, p));
  if (!wolves.length) {
    if (flute) return null;
    return { camp: 'village', title: 'Le Village gagne !', text: 'Tous les loups-garous ont été éliminés.' };
  }
  if (!others.length) {
    if (wolves.some(p => p.role === 'loup_blanc') && wolves.length > 1) return null;
    return { camp: 'loups', title: 'Les Loups-Garous gagnent !', text: 'Il ne reste plus que des loups dans le village.' };
  }
  return null;
}

// ---------- Composants d'affichage ----------
const say = t => `<blockquote class="say"><span class="say-ico">🗣️</span><span>${t}</span></blockquote>`;
const hint = t => `<p class="hint">${t}</p>`;
const warn = t => `<p class="warn">${t}</p>`;
const sel = (g, key) => g.ui[key] || [];
const val = (g, key) => g.ui[key];
function chipsFor(g, key, cands, max = 1, { showRole = true, disabled = [] } = {}) {
  if (!cands.length) return hint('Aucun joueur disponible.');
  const s = sel(g, key);
  return `<div class="chips">${cands.map(p => {
    const dis = disabled.includes(p.id);
    return `<button class="chip ${s.includes(p.id) ? 'on' : ''}" ${dis ? 'disabled' : ''} data-act="pick" data-key="${key}" data-id="${p.id}" data-max="${max}">${showRole ? `<span class="chip-role">${roleEmoji(p.role)}</span>` : ''}${esc(p.name)}</button>`;
  }).join('')}</div>`;
}
function choice(g, key, opts) {
  const v = val(g, key);
  return `<div class="choices">${opts.map(o => `<button class="choice ${v === o.v ? 'on' : ''}" ${o.disabled ? 'disabled' : ''} data-act="choose" data-key="${key}" data-val="${o.v}">${o.label}</button>`).join('')}</div>`;
}
const card = (id, extra = '') => `<span class="mini-card">${roleEmoji(id)} ${esc(roleName(id))}${extra}</span>`;
const names = (g, list) => list.map(p => `<b>${esc(p.name)}</b>`).join(', ');

// ---------- Étapes ----------
const S = {};
const def = (id, o) => { S[id] = { id, ...o }; };

// --- Préparation ---
def('prep_intro', {
  emoji: '📜', title: () => 'Préparation de la partie',
  applies: () => true,
  view: g => {
    let h = say('Bienvenue à Thiercelieux ! Chacun regarde discrètement sa carte et la garde face cachée.');
    if (g.center.voleur.length) h += hint(`Posez <b>face cachée</b> au centre les 2 cartes du Voleur : ${g.center.voleur.map(id => card(id)).join(' ')}`);
    if (g.center.comedien.length) h += hint(`Posez <b>face visible</b> au centre les 3 cartes du Comédien : ${g.center.comedien.map(id => card(id)).join(' ')}`);
    if (g.angelWindow) h += warn('👼 L’Ange est en jeu : la partie commence par un débat et un vote du village, avant la première nuit.');
    if (g.opts.evenements) h += hint('🌑 Cartes Événement Nouvelle Lune : mélangez-les et posez la pioche face cachée.');
    if (has(g, 'gitane')) h += hint('🧿 Gardez en main les 5 cartes Spiritisme pour la Gitane.');
    return h;
  },
});
def('prep_sectaire', {
  emoji: '🕯️', title: () => 'Groupes de l’Abominable Sectaire',
  applies: g => g.players.some(p => p.role === 'sectaire'),
  view: g => {
    let h = say('Annoncez à voix haute un critère visible qui coupe le village en deux (ex. : lunettes, couleur du haut, côté de la table…).');
    h += hint('Touchez chaque joueur pour l’affecter au groupe A ou B.');
    h += `<div class="groups">${g.players.map(p => {
      const gr = g.sectGroups[p.id];
      return `<button class="grp grp-${gr || 'none'}" data-act="sectgroup" data-id="${p.id}">${esc(p.name)} <b>${gr || '?'}</b>${p.role === 'sectaire' ? ' 🕯️' : ''}</button>`;
    }).join('')}</div>`;
    return h;
  },
  commit: g => {
    const vals = g.players.map(p => g.sectGroups[p.id]);
    if (vals.some(v => !v)) return 'Affectez chaque joueur à un groupe.';
    if (!vals.includes('A') || !vals.includes('B')) return 'Il faut deux groupes non vides.';
    log(g, 'Le village est divisé en deux groupes pour l’Abominable Sectaire.', '🕯️');
  },
});
def('prep_capitaine', {
  emoji: '👑', title: () => 'Élection du Capitaine',
  applies: g => g.opts.maire && g.opts.election === 'debut' && !g.captain,
  view: g => say('Le village vote pour élire son Capitaine. Sa voix comptera double et il tranchera les égalités.') + chipsFor(g, 'cap', alive(g), 1, { showRole: false }),
  commit: g => { const [c] = sel(g, 'cap'); if (!c) return 'Choisissez le Capitaine élu.'; g.captain = c; g.hadCaptain = true; log(g, `${P(g, c).name} est élu Capitaine.`, '👑'); },
});

// --- Nuit ---
def('n_start', {
  emoji: '🌙', title: g => `Nuit ${g.turn}`,
  applies: () => true,
  view: g => {
    let h = say('C’est la nuit, tout le village s’endort. Les joueurs ferment les yeux.');
    if (g.night.rusty) h += warn(`🗡️ ${pn(g, g.night.rusty)} meurt du tétanos cette nuit (Épée Rouillée) : ce sera annoncé au matin.`);
    if (g.villagePowersLost) h += warn('👴 Les villageois ont perdu leurs pouvoirs : leurs étapes sont sautées.');
    return h;
  },
});
def('n_voleur', {
  emoji: '🦹', title: () => 'Le Voleur',
  applies: g => g.turn === 1 && has(g, 'voleur') && g.center.voleur.length === 2,
  view: g => {
    const [a, b] = g.center.voleur;
    const W = ['loup', 'gml', 'infect', 'mere']; const forced = W.includes(a) && W.includes(b);
    let h = say('Voleur, réveille-toi. Voici les deux cartes du centre : tu peux échanger ta carte contre l’une d’elles.');
    h += hint(`Cartes au centre : ${card(a)} et ${card(b)}`);
    if (forced) h += warn('Ce sont deux loups : le Voleur est obligé d’en prendre un.');
    h += choice(g, 'vol', [
      { v: 'keep', label: '🦹 Garde sa carte', disabled: forced },
      { v: '0', label: `Prend ${roleEmoji(a)} ${esc(roleName(a))}` },
      { v: '1', label: `Prend ${roleEmoji(b)} ${esc(roleName(b))}` },
    ]);
    return h + say('Voleur, rendors-toi.');
  },
  commit: g => {
    const v = val(g, 'vol'); if (!v) return 'Indiquez le choix du Voleur.';
    if (v === 'keep') { log(g, 'Le Voleur garde sa carte.', '🦹'); return; }
    const p = holders(g, 'voleur')[0]; const idx = +v; const newRole = g.center.voleur[idx];
    g.center.voleur[idx] = 'voleur'; p.role = newRole; if (newRole === 'ancien') p.lives = 2;
    log(g, `${p.name} (Voleur) devient ${roleName(newRole)}.`, '🦹');
  },
});
def('n_comedien', {
  emoji: '🎭', title: () => 'Le Comédien',
  applies: g => has(g, 'comedien') && g.center.comedien.length > 0,
  view: g => {
    let h = say('Comédien, réveille-toi. Choisis, si tu le souhaites, l’une des cartes posées au centre : tu en utiliseras le pouvoir jusqu’à la prochaine nuit.');
    h += choice(g, 'com', [{ v: 'none', label: '🚫 Aucune' }, ...g.center.comedien.map(id => ({ v: id, label: `${roleEmoji(id)} ${esc(roleName(id))}` }))]);
    return h + hint('Retirez la carte choisie de la table. Le Comédien sera réveillé avec ce rôle cette nuit.') + say('Comédien, rendors-toi.');
  },
  commit: g => {
    const v = val(g, 'com'); if (!v) return 'Indiquez le choix du Comédien.';
    if (v === 'none') return;
    g.night.comedienRole = v; g.comedienDay = v;
    g.center.comedien = g.center.comedien.filter((x, i, arr) => i !== arr.indexOf(v));
    g.center.comedienUsed.push(v);
    log(g, `Le Comédien joue le rôle de ${roleName(v)}.`, '🎭');
  },
});
def('n_cupidon', {
  emoji: '💘', title: () => 'Cupidon',
  applies: g => g.turn === 1 && has(g, 'cupidon'),
  view: g => say('Cupidon, réveille-toi. Désigne les deux joueurs qui seront amoureux pour toujours.') + chipsFor(g, 'love', alive(g), 2) + hint('Touchez discrètement l’épaule des deux amoureux.') + say('Cupidon, rendors-toi.'),
  commit: g => { const s = sel(g, 'love'); if (s.length !== 2) return 'Choisissez deux amoureux.'; g.lovers = [...s]; log(g, `${P(g, s[0]).name} et ${P(g, s[1]).name} sont amoureux.`, '💘'); },
});
def('n_voyante', {
  emoji: '🔮', title: g => 'La Voyante' + (g.night.comedienRole === 'voyante' ? ' (et le Comédien)' : ''),
  applies: g => acts(g, 'voyante'),
  view: g => {
    let h = say('Voyante, réveille-toi. Désigne le joueur dont tu veux connaître la véritable identité.');
    h += chipsFor(g, 'vo', alive(g).filter(p => !actors(g, 'voyante').includes(p)), 1);
    const [t] = sel(g, 'vo');
    if (t) {
      const p = P(g, t);
      h += `<div class="reveal">Montrez-lui la carte : ${card(p.role)}${p.infected ? ' <small>(infecté : la carte ne change pas)</small>' : ''}</div>`;
      if (g.opts.bavarde) h += say(`(Voyante bavarde) La Voyante a vu… ${esc(roleName(p.role))} !`);
    }
    return h + say('Voyante, rendors-toi.');
  },
  commit: g => { const [t] = sel(g, 'vo'); if (t) log(g, `La Voyante sonde ${P(g, t).name} : ${roleName(P(g, t).role)}.`, '🔮'); },
});
def('n_singe', {
  emoji: '🐒', title: () => 'Le Singe Savant',
  applies: g => acts(g, 'singe') && (!g.monkeyUsed || g.night.comedienRole === 'singe'),
  view: g => {
    const actor = actors(g, 'singe');
    let h = say('Singe Savant, réveille-toi. Veux-tu utiliser ton pouvoir cette nuit ? Tu ne pourras le faire qu’une seule nuit dans la partie.');
    h += choice(g, 'su', [{ v: 'no', label: 'Pas cette nuit' }, { v: 'yes', label: '🐒 Oui' }]);
    if (val(g, 'su') !== 'yes') return h + say('Singe Savant, rendors-toi.');
    const looks = sel(g, 'sg').map(id => P(g, id));
    const caught = looks.some(p => isWolf(g, p));
    if (looks.length) h += `<ol class="sum">${looks.map(p => `<li>${esc(p.name)} : ${card(p.role)}${isWolf(g, p) ? ' 🐺' : ''}</li>`).join('')}</ol>`;
    if (caught) h += `<div class="reveal bad">🐺 Le Singe est tombé sur un loup : il sera éliminé à l’aube.</div>`;
    else {
      h += say(looks.length ? 'C’est un villageois. Veux-tu découvrir un autre joueur ?' : 'Désigne le joueur dont tu veux découvrir le rôle.');
      h += chipsFor(g, 'sg', alive(g).filter(p => !actor.includes(p) && !looks.includes(p)), 99);
      h += hint('Montrez-lui la carte de chaque joueur choisi. Il peut s’arrêter quand il veut (passez à la suite).');
    }
    return h + say('Singe Savant, rendors-toi.');
  },
  commit: g => {
    if (val(g, 'su') !== 'yes') return;
    const looks = sel(g, 'sg').map(id => P(g, id));
    if (!looks.length) return 'Choisissez au moins un joueur, ou « Pas cette nuit ».';
    if (g.night.comedienRole !== 'singe' || !has(g, 'singe')) g.monkeyUsed = true;
    log(g, `Le Singe Savant découvre : ${looks.map(p => p.name + ' (' + roleName(p.role) + ')').join(', ')}.`, '🐒');
    if (looks.some(p => isWolf(g, p))) g.night.monkeyDeath = actors(g, 'singe')[0]?.id;
  },
});
def('n_renard', {
  emoji: '🦊', title: () => 'Le Renard',
  applies: g => acts(g, 'renard') && (g.foxActive || g.night.comedienRole === 'renard'),
  view: g => {
    let h = say('Renard, réveille-toi. Si tu le souhaites, désigne un joueur : je te dirai s’il y a un loup parmi lui et ses deux voisins.');
    h += chipsFor(g, 'fx', alive(g), 1);
    const [t] = sel(g, 'fx');
    if (t) {
      const grp = [P(g, t), ...neighbors(g, t)];
      const found = grp.some(p => isWolf(g, p));
      h += `<div class="reveal ${found ? 'bad' : 'good'}">Groupe : ${names(g, grp)}<br>${found ? '👍 Oui, il y a au moins un loup (faites un signe affirmatif).' : '👎 Aucun loup : le Renard perd son pouvoir.'}</div>`;
    }
    return h + say('Renard, rendors-toi.');
  },
  commit: g => {
    const [t] = sel(g, 'fx'); if (!t) return;
    const grp = [P(g, t), ...neighbors(g, t)];
    const found = grp.some(p => isWolf(g, p));
    log(g, `Le Renard flaire ${grp.map(p => p.name).join(', ')} : ${found ? 'loup détecté' : 'aucun loup'}.`, '🦊');
    if (!found && g.night.comedienRole !== 'renard') { g.foxActive = false; log(g, 'Le Renard perd son pouvoir.', '🦊'); }
  },
});
def('n_amoureux', {
  emoji: '💞', title: () => 'Les Amoureux',
  applies: g => g.turn === 1 && g.lovers.length === 2,
  view: g => say('Je touche l’épaule des deux amoureux. Amoureux, réveillez-vous et reconnaissez-vous… puis rendormez-vous.') + hint(`Amoureux : ${names(g, g.lovers.map(id => P(g, id)))}`) +
    (team(g, P(g, g.lovers[0])) !== team(g, P(g, g.lovers[1])) ? warn('Couple de camps différents : ils devront éliminer tous les autres joueurs pour gagner.') : ''),
});
def('n_juge', {
  emoji: '⚖️', title: () => 'Le Juge Bègue',
  applies: g => g.turn === 1 && has(g, 'juge') && powersOk(g, 'juge'),
  view: g => say('Juge Bègue, réveille-toi et montre-moi le signe que tu feras pendant un vote pour en déclencher un second.') + hint(`Juge : ${names(g, holders(g, 'juge'))}. Mémorisez son signe !`) + say('Juge, rendors-toi.'),
});
def('n_soeurs', {
  emoji: '👭', title: () => 'Les Deux Sœurs',
  applies: g => has(g, 'soeurs') && (g.turn === 1 || (g.opts.fratrie && g.turn % 2 === 1)),
  view: g => say(g.turn === 1 ? 'Les Deux Sœurs, réveillez-vous et reconnaissez-vous.' : 'Les Deux Sœurs, réveillez-vous et concertez-vous en silence.') + hint(`Sœurs en vie : ${names(g, holders(g, 'soeurs'))}`) + say('Les Sœurs, rendormez-vous.'),
});
def('n_freres', {
  emoji: '👨‍👦‍👦', title: () => 'Les Trois Frères',
  applies: g => has(g, 'freres') && (g.turn === 1 || (g.opts.fratrie && g.turn % 2 === 1)),
  view: g => say(g.turn === 1 ? 'Les Trois Frères, réveillez-vous et reconnaissez-vous.' : 'Les Trois Frères, réveillez-vous et concertez-vous en silence.') + hint(`Frères en vie : ${names(g, holders(g, 'freres'))}`) + say('Les Frères, rendormez-vous.'),
});
def('n_enfant', {
  emoji: '🧒', title: () => 'L’Enfant Sauvage',
  applies: g => g.turn === 1 && has(g, 'enfant'),
  view: g => say('Enfant Sauvage, réveille-toi. Désigne ton modèle : s’il meurt, tu deviendras Loup-Garou.') + chipsFor(g, 'mdl', alive(g).filter(p => p.role !== 'enfant'), 1) + say('Enfant Sauvage, rendors-toi.'),
  commit: g => { const [m] = sel(g, 'mdl'); if (!m) return 'Choisissez le modèle.'; g.wildModel = m; log(g, `L’Enfant Sauvage choisit ${P(g, m).name} comme modèle.`, '🧒'); },
});
def('n_montreur', {
  emoji: '🐻', title: () => 'Le Montreur d’Ours',
  applies: g => g.turn === 1 && has(g, 'montreur'),
  view: g => say('Montreur d’Ours, réveille-toi que je te repère… Rendors-toi.') + hint(`Montreur : ${names(g, holders(g, 'montreur'))}. L’application calculera chaque matin si l’ours doit grogner.`),
});
def('n_corbeau', {
  emoji: '🐦‍⬛', title: () => 'Le Corbeau',
  applies: g => acts(g, 'corbeau'),
  view: g => say('Corbeau, réveille-toi. Désigne, si tu le souhaites, le joueur qui aura deux voix de plus contre lui au prochain vote.') + chipsFor(g, 'rav', alive(g), 1) + say('Corbeau, rendors-toi.'),
  commit: g => { const [t] = sel(g, 'rav'); g.raven = t || null; if (t) log(g, `Le Corbeau accuse ${P(g, t).name} (+2 voix).`, '🐦‍⬛'); },
});
def('n_salvateur', {
  emoji: '🛡️', title: () => 'Le Salvateur',
  applies: g => acts(g, 'salvateur'),
  view: g => {
    let h = say('Salvateur, réveille-toi. Désigne le joueur que tu protèges cette nuit.');
    h += chipsFor(g, 'sav', alive(g), 1, { disabled: g.salvLast ? [g.salvLast] : [] });
    if (g.salvLast) h += hint(`Interdit cette nuit : ${pn(g, g.salvLast)} (protégé la nuit dernière).`);
    return h + say('Salvateur, rendors-toi.');
  },
  commit: g => { const [t] = sel(g, 'sav'); g.night.protected = t || null; if (g.night.comedienRole !== 'salvateur' || !has(g, 'salvateur')) g.salvLast = t || null; if (t) log(g, `Le Salvateur protège ${P(g, t).name}.`, '🛡️'); },
});
def('n_chienloup', {
  emoji: '🐕', title: () => 'Le Chien-Loup',
  applies: g => g.turn === 1 && has(g, 'chien_loup'),
  view: g => say('Chien-Loup, réveille-toi. Veux-tu être un Simple Villageois ou un Loup-Garou ? Ce choix est définitif.') + choice(g, 'cl', [{ v: 'village', label: '🧑‍🌾 Villageois' }, { v: 'loup', label: '🐺 Loup-Garou' }]) + say('Chien-Loup, rendors-toi.'),
  commit: g => { const v = val(g, 'cl'); if (!v) return 'Indiquez le choix du Chien-Loup.'; g.wolfDog = v; log(g, `Le Chien-Loup choisit le camp ${v === 'loup' ? 'des loups' : 'du village'}.`, '🐕'); },
});
def('n_loups', {
  emoji: '🐺', title: () => 'Les Loups-Garous',
  applies: g => alive(g).some(p => isWolf(g, p)),
  view: g => {
    const wolves = alive(g).filter(p => isWolf(g, p));
    let h = say('Loups-Garous, réveillez-vous. Mettez-vous d’accord en silence sur la victime de cette nuit.');
    h += hint(`Loups éveillés : ${names(g, wolves)}`);
    if (has(g, 'petite_fille')) h += hint('👧 La Petite Fille peut espionner en entrouvrant les yeux. Si un loup la surprend, ils peuvent la désigner à la place.');
    h += chipsFor(g, 'wv', alive(g).filter(p => !isWolf(g, p)), 1);
    h += `<label class="tog"><input type="checkbox" data-act="flag" data-key="wvNone" ${g.ui.wvNone ? 'checked' : ''}> Pas de victime cette nuit (événement, Petiot…)</label>`;
    return h + say('Les Loups-Garous se rendorment.');
  },
  commit: g => { const [t] = sel(g, 'wv'); if (!t && !g.ui.wvNone && alive(g).some(p => !isWolf(g, p))) return 'Choisissez la victime des loups (ou « Pas de victime »).'; if (!t) { log(g, 'Les loups ne font pas de victime.', '🐺'); return; } g.night.wolfVictim = t; log(g, `Les loups désignent ${P(g, t).name}.`, '🐺'); },
});
def('n_loup_blanc', {
  emoji: '🤍', title: () => 'Le Loup-Garou Blanc',
  applies: g => has(g, 'loup_blanc') && g.turn % 2 === 0,
  view: g => say('Loup-Garou Blanc, réveille-toi. Tu peux, si tu le souhaites, dévorer un loup.') + chipsFor(g, 'lgb', alive(g).filter(p => isWolf(g, p) && p.role !== 'loup_blanc'), 1) + say('Loup-Garou Blanc, rendors-toi.'),
  commit: g => { const [t] = sel(g, 'lgb'); g.night.lgbVictim = t || null; if (t) log(g, `Le Loup-Garou Blanc s’attaque à ${P(g, t).name}.`, '🤍'); },
});
def('n_infect', {
  emoji: '🧛', title: () => 'L’Infect Père des Loups',
  applies: g => has(g, 'infect') && !g.infectUsed && !!g.night.wolfVictim,
  view: g => {
    const v = P(g, g.night.wolfVictim);
    const immune = v.role === 'ancien' && v.lives > 1;
    let h = say('Infect Père des Loups, lève la main si tu veux infecter la victime plutôt que la dévorer.');
    h += hint(`Victime désignée : <b>${esc(v.name)}</b> ${card(v.role)}`);
    if (immune) h += warn('L’Ancien n’est pas affecté par l’infection lors de sa première morsure.');
    h += choice(g, 'inf', [{ v: 'no', label: '🍖 Dévorer' }, { v: 'yes', label: '🧛 Infecter', disabled: immune }]);
    h += hint('Si infection : touchez la tête de la victime pour qu’elle sache qu’elle est devenue Loup-Garou.');
    return h;
  },
  commit: g => {
    if (val(g, 'inf') !== 'yes') return;
    const v = P(g, g.night.wolfVictim);
    g.night.infect = true; g.infectUsed = true; v.infected = true;
    log(g, `${v.name} est infecté et devient Loup-Garou.`, '🧛');
  },
});
def('n_mere', {
  emoji: '🐾', title: () => 'La Puissante Mère des Loups',
  applies: g => has(g, 'mere') && g.turn <= 2,
  view: g => {
    let h = say('Puissante Mère des Loups, réveille-toi seule. Désigne le joueur dont tu veux retirer le pouvoir.');
    h += chipsFor(g, 'mr', alive(g).filter(p => p.role !== 'mere'), 1);
    const [t] = sel(g, 'mr');
    if (t) {
      const p = P(g, t);
      if (isWolf(g, p)) h += `<div class="reveal">Sans effet : c’est un loup.</div>`;
      else if (team(g, p) === 'village' && !['villageois', 'vv'].includes(p.role)) h += `<div class="reveal bad">${esc(p.name)} perd son pouvoir (${esc(roleName(p.role))}) et devient Simple Villageois.</div>` + hint('Touchez discrètement son épaule et montrez-lui une carte Simple Villageois. S’il est amoureux, il le reste.');
      else h += `<div class="reveal">Aucun pouvoir de villageois à retirer.</div>`;
    }
    return h + say('Puissante Mère des Loups, rendors-toi.');
  },
  commit: g => {
    const [t] = sel(g, 'mr'); if (!t) return;
    const p = P(g, t);
    if (!isWolf(g, p) && team(g, p) === 'village' && !['villageois', 'vv'].includes(p.role)) {
      p.lostPower = p.role; log(g, `La Mère des Loups retire son pouvoir à ${p.name} (${roleName(p.role)}).`, '🐾');
      if (p.role === 'ancien') p.lives = 1;
      p.role = 'villageois';
    } else log(g, `La Mère des Loups désigne ${p.name} : sans effet.`, '🐾');
  },
});
def('n_gml', {
  emoji: '🐗', title: () => 'Le Grand Méchant Loup',
  applies: g => has(g, 'gml') && g.gmlActive,
  view: g => say('Grand Méchant Loup, réveille-toi. Désigne une seconde victime.') + chipsFor(g, 'gv', alive(g).filter(p => !isWolf(g, p) && p.id !== g.night.wolfVictim), 1) + say('Grand Méchant Loup, rendors-toi.'),
  commit: g => { const [t] = sel(g, 'gv'); g.night.gmlVictim = t || null; if (t) log(g, `Le Grand Méchant Loup désigne ${P(g, t).name}.`, '🐗'); },
});
function devoured(g) {
  const ids = [];
  if (g.night.wolfVictim && !g.night.infect) ids.push(g.night.wolfVictim);
  if (g.night.gmlVictim) ids.push(g.night.gmlVictim);
  if (g.night.lgbVictim) ids.push(g.night.lgbVictim);
  return [...new Set(ids)];
}
def('n_sorciere', {
  emoji: '🧪', title: () => 'La Sorcière',
  applies: g => acts(g, 'sorciere') && (g.night.comedienRole === 'sorciere' || g.witch.life || g.witch.death),
  view: g => {
    const borrowed = g.night.comedienRole === 'sorciere' && !has(g, 'sorciere');
    const life = borrowed || g.witch.life, death = borrowed || g.witch.death;
    const vic = devoured(g).map(id => P(g, id));
    let h = say('Sorcière, réveille-toi. Voici la victime de cette nuit…');
    h += hint(vic.length ? `Victime${vic.length > 1 ? 's' : ''} : ${names(g, vic)}` : 'Personne n’a été dévoré cette nuit.');
    h += `<h4>🧪 Potion de vie ${life ? '' : '<small>(déjà utilisée)</small>'}</h4>`;
    if (life && vic.length) h += say('Veux-tu utiliser ta potion de vie ?') + chipsFor(g, 'heal', vic, 1);
    h += `<h4>☠️ Potion de mort ${death ? '' : '<small>(déjà utilisée)</small>'}</h4>`;
    if (death) h += say('Veux-tu utiliser ta potion de mort ? Sur qui ?') + chipsFor(g, 'pois', alive(g), 1);
    return h + say('Sorcière, rendors-toi.');
  },
  commit: g => {
    const borrowed = g.night.comedienRole === 'sorciere' && !has(g, 'sorciere');
    const [hl] = sel(g, 'heal'), [po] = sel(g, 'pois');
    if (hl) { g.night.saved = hl; if (!borrowed) g.witch.life = false; log(g, `La Sorcière sauve ${P(g, hl).name}.`, '🧪'); }
    if (po) { g.night.poisoned = po; if (!borrowed) g.witch.death = false; log(g, `La Sorcière empoisonne ${P(g, po).name}.`, '☠️'); }
  },
});
def('n_gitane', {
  emoji: '🧿', title: () => 'La Gitane',
  applies: g => acts(g, 'gitane'),
  view: g => {
    let h = say('Gitane, réveille-toi. Veux-tu utiliser ton pouvoir cette nuit ?');
    h += choice(g, 'gu', [{ v: 'no', label: 'Non' }, { v: 'yes', label: 'Oui' }]);
    if (val(g, 'gu') === 'yes') h += hint('Lisez à voix basse les 4 questions d’une carte Spiritisme ; la Gitane en valide une, puis désigne le joueur qui la posera demain.') + chipsFor(g, 'spi', alive(g), 1);
    return h + say('Gitane, rendors-toi.');
  },
  commit: g => { if (val(g, 'gu') !== 'yes') return; const [t] = sel(g, 'spi'); if (!t) return 'Désignez le Spirite.'; g.spirite = t; log(g, `La Gitane désigne ${P(g, t).name} comme Spirite.`, '🧿'); },
});
def('n_flute', {
  emoji: '🪈', title: () => 'Le Joueur de Flûte',
  applies: g => alive(g).some(p => p.role === 'flute' && !p.infected) && alive(g).some(p => !p.charmed && p.role !== 'flute'),
  view: g => {
    const c = alive(g).filter(p => !p.charmed && p.role !== 'flute');
    const max = Math.min(2, c.length);
    return say(`Joueur de Flûte, réveille-toi. Désigne ${max > 1 ? 'deux joueurs' : 'un joueur'} que tu veux charmer.`) + chipsFor(g, 'ch', c, max) + hint('Touchez l’épaule des joueurs charmés.') + say('Joueur de Flûte, rendors-toi.');
  },
  commit: g => {
    const s = sel(g, 'ch');
    const c = alive(g).filter(p => !p.charmed && p.role !== 'flute');
    if (s.length !== Math.min(2, c.length)) return 'Choisissez les joueurs charmés.';
    s.forEach(id => P(g, id).charmed = true);
    log(g, `Le Joueur de Flûte charme ${s.map(id => P(g, id).name).join(' et ')}.`, '🪈');
  },
});
def('n_charmes', {
  emoji: '🎶', title: () => 'Les joueurs charmés',
  applies: g => alive(g).some(p => p.charmed) && alive(g).some(p => p.role === 'flute' && !p.infected),
  view: g => say('Les joueurs charmés, réveillez-vous et reconnaissez-vous… Rendormez-vous.') + hint(`Charmés en vie : ${names(g, alive(g).filter(p => p.charmed))}`),
});
def('n_end', {
  emoji: '🌅', title: () => 'Fin de la nuit',
  applies: () => true,
  view: g => {
    const r = resolveNight(g);
    let h = hint('Résumé pour le meneur (à ne pas lire) :');
    h += `<ul class="sum">${r.deaths.map(d => `<li>💀 ${pn(g, d.id)} — ${causeLabel(d.cause)}</li>`).join('') || '<li>Aucune mort cette nuit.</li>'}${r.notes.map(n => `<li>ℹ️ ${n}</li>`).join('')}</ul>`;
    return h;
  },
});

// --- Jour ---
def('d_reveil', {
  emoji: '☀️', title: g => `Jour ${g.turn} — Le réveil`,
  applies: g => g.turn >= 1,
  view: g => {
    const d = g.day.deaths;
    let h = say('C’est le matin, le village se réveille, tout le monde ouvre les yeux…');
    if (!d.length) h += say('Miracle ! Personne n’est mort cette nuit.');
    else h += say(`Cette nuit, ${d.map(x => `<b>${pn(g, x.id)}</b> (${esc(roleName(P(g, x.id).role))})`).join(' et ')} ${d.length > 1 ? 'ont' : 'a'} été retrouvé${d.length > 1 ? 's' : ''} sans vie.`);
    if (g.day.puppet) h += say(`Les loups ont attaqué <b>${pn(g, g.day.puppet)}</b>… mais c’est sa marionnette qui a été dévorée ! Il révèle sa carte de Marionnettiste et reste en jeu, mais ne peut plus parler (gestes autorisés, il vote toujours).`);
    if (g.opts.cacherRoles && d.length) h += hint('Option « ne pas révéler les rôles » : annoncez seulement les noms.');
    return h;
  },
  commit: g => {
    g.day.deaths.forEach(x => kill(g, x.id, x.cause));
    if (g.turn === 1) g.angelWindow = false;
  },
});
def('d_ours', {
  emoji: '🐻', title: () => 'L’ours du Montreur',
  applies: g => g.turn >= 1 && has(g, 'montreur') && powersOk(g, 'montreur'),
  view: g => {
    const m = holders(g, 'montreur')[0];
    const growl = m.infected || neighbors(g, m.id).some(p => isWolf(g, p));
    return growl ? `<div class="reveal bad big">🐻 GRRRRR !</div>` + say('Grognez : l’ours a senti un loup tout près de son maître !') : `<div class="reveal good big">🐻 … silence</div>` + say('L’ours reste calme ce matin.');
  },
});
def('d_event', {
  emoji: '🌑', title: () => 'Événement Nouvelle Lune',
  applies: g => g.opts.evenements && g.turn >= 2,
  view: g => say('Le dernier joueur éliminé pioche et lit à voix haute la carte Événement du dessus.') + hint('Appliquez son effet (immédiat, différé ou permanent). Vous pouvez noter l’événement ci-dessous.') + `<input class="inp" data-act="note" data-key="event" placeholder="Événement tiré (facultatif)" value="${esc(g.ui.event || '')}">`,
  commit: g => { if (g.ui.event) log(g, `Événement : ${g.ui.event}`, '🌑'); },
});
def('d_spirite', {
  emoji: '🧿', title: () => 'Le Spirite',
  applies: g => g.spirite && P(g, g.spirite)?.alive,
  view: g => say(`${pn(g, g.spirite)}, tu es le Spirite : pose à voix haute la question choisie par la Gitane.`) + hint(`Le premier joueur éliminé (${esc(g.players.filter(p => !p.alive)[0]?.name || '—')}) répond « Ouiii » ou « Nooon » d’une voix sépulcrale, sans mentir.`),
  commit: g => { g.spirite = null; },
});
def('d_capitaine', {
  emoji: '👑', title: () => 'Élection du Capitaine',
  applies: g => g.opts.maire && !g.captain && !g.captainLost && (g.opts.election !== 'debut' || g.hadCaptain),
  view: g => say('Le village vote pour élire son Capitaine. Sa voix comptera double et il tranchera les égalités. On ne peut pas refuser cet honneur !') + chipsFor(g, 'cap', alive(g), 1, { showRole: false }),
  commit: g => { const [c] = sel(g, 'cap'); if (!c) return 'Choisissez le Capitaine élu.'; g.captain = c; g.hadCaptain = true; log(g, `${P(g, c).name} est élu Capitaine.`, '👑'); },
});
def('d_garde', {
  emoji: '🥁', title: () => 'Le Garde Champêtre',
  applies: g => g.opts.garde && g.captain && (!g.garde || !P(g, g.garde)?.alive || g.gardeAnnounce),
  view: g => {
    if (!g.garde || !P(g, g.garde)?.alive) return say(`Capitaine ${pn(g, g.captain)}, nomme le Garde Champêtre (pas toi-même).`) + chipsFor(g, 'gc', alive(g).filter(p => p.id !== g.captain), 1, { showRole: false }) + hint('Confiez-lui les cartes Événement préparées.');
    return say(`Garde Champêtre ${pn(g, g.garde)}, as-tu quelque chose à annoncer au village ?`) + hint('S’il le souhaite, il lit une carte Événement de sa main, appliquée immédiatement.');
  },
  commit: g => {
    if (!g.garde || !P(g, g.garde)?.alive) { const [c] = sel(g, 'gc'); if (!c) return 'Choisissez le Garde Champêtre.'; g.garde = c; g.gardeAnnounce = false; log(g, `${P(g, c).name} est nommé Garde Champêtre.`, '🥁'); }
  },
});
def('d_debat', {
  emoji: '🗣️', title: () => 'Le débat',
  applies: () => true,
  view: g => {
    let h = say('Le village débat : qui sont les loups-garous ?');
    const tips = [];
    if (g.turn === 0 && g.angelWindow) tips.push('👼 Rappelez que l’Ange est en jeu : s’il est éliminé maintenant, il gagne !');
    if (g.raven && P(g, g.raven)?.alive) tips.push(`🐦‍⬛ Une affiche du Corbeau accuse <b>${pn(g, g.raven)}</b> : +2 voix contre lui au vote.`);
    if (g.boucVoters) tips.push(`🐐 Seuls votent aujourd’hui : ${names(g, g.boucVoters.map(id => P(g, id)).filter(p => p?.alive)) || 'personne'}.`);
    const mu = alive(g).filter(p => p.muted); if (mu.length) tips.push(`🪆 Muet (gestes uniquement, vote autorisé) : ${names(g, mu)}. Une nouvelle désignation l’élimine.`);
    const nv = alive(g).filter(p => !p.canVote); if (nv.length) tips.push(`🤪 Sans droit de vote : ${names(g, nv)}.`);
    if (g.captain) tips.push(`👑 Capitaine : <b>${pn(g, g.captain)}</b> (voix double).`);
    if (has(g, 'servante')) tips.push('🙇‍♀️ Pensez à laisser un instant à la Servante Dévouée avant de révéler la carte de l’éliminé.');
    if (tips.length) h += `<ul class="sum">${tips.map(t => `<li>${t}</li>`).join('')}</ul>`;
    h += `<div class="timer" data-timer><button class="btn sm" data-act="timer" data-sec="120">2 min</button><button class="btn sm" data-act="timer" data-sec="180">3 min</button><button class="btn sm" data-act="timer" data-sec="300">5 min</button><span class="timer-out" id="timer-out"></span></div>`;
    return h;
  },
});
function voteView(g, second) {
  let h = second ? say('Le Juge Bègue a parlé : second vote immédiat, sans débat !') : say('Au signal, chacun pointe du doigt le joueur qu’il souhaite éliminer. 3, 2, 1… votez !');
  const voters = alive(g).filter(p => p.canVote && (!g.boucVoters || g.boucVoters.includes(p.id)));
  h += hint(`Votants : ${voters.length}${g.captain ? ` • Capitaine (×2) : ${pn(g, g.captain)}` : ''}${g.raven && P(g, g.raven)?.alive && !second ? ` • 🐦‍⬛ +2 contre ${pn(g, g.raven)}` : ''}`);
  const k = second ? 'v2' : 'v';
  const opts = [{ v: 'target', label: '🎯 Un joueur est désigné' }];
  if (has(g, 'bouc')) opts.push({ v: 'tie', label: '🐐 Égalité' });
  opts.push({ v: 'none', label: '🚫 Personne' });
  h += choice(g, k + 'mode', opts);
  const mode = val(g, k + 'mode');
  if (mode === 'target') {
    h += chipsFor(g, k, alive(g), 1);
    const [t] = sel(g, k);
    const sv = holders(g, 'servante')[0];
    if (t && sv && sv.id !== t && !g.lovers.includes(sv.id) && !(P(g, t).role === 'idiot' && !P(g, t).revealed && powersOk(g, 'idiot'))) {
      h += say('Avant de révéler la carte… la Servante Dévouée veut-elle se manifester ?');
      h += choice(g, k + 'serv', [{ v: 'no', label: 'Non' }, { v: 'yes', label: `🙇‍♀️ Oui (${esc(sv.name)})` }]);
    }
    if (t && P(g, t).role === 'idiot' && !P(g, t).revealed && powersOk(g, 'idiot')) h += warn('🤪 C’est l’Idiot du Village : il révèle sa carte, est gracié et perd son droit de vote. Pas de nouveau vote.');
    if (t && P(g, t).role === 'ange' && g.angelWindow) h += warn('👼 C’est l’Ange : s’il est éliminé, il gagne la partie !');
  } else if (mode === 'tie') {
    h += warn(`🐐 Le Bouc Émissaire (${names(g, holders(g, 'bouc'))}) est éliminé à la place des ex aequo.`);
  } else if (!has(g, 'bouc')) {
    h += hint(g.captain ? 'En cas d’égalité, c’est le vote du Capitaine qui désigne la victime.' : 'En cas d’égalité sans Capitaine ni Bouc Émissaire, personne n’est éliminé.');
  }
  if (!second && has(g, 'juge') && !g.judgeUsed && powersOk(g, 'juge')) {
    h += `<label class="tog"><input type="checkbox" data-act="flag" data-key="juge" ${g.ui.juge ? 'checked' : ''}> ⚖️ Le Juge Bègue a fait son signe (second vote)</label>`;
  }
  return h;
}
function voteCommit(g, second) {
  const k = second ? 'v2' : 'v';
  const mode = val(g, k + 'mode');
  if (!mode) return 'Indiquez le résultat du vote.';
  if (!second) { g.raven = null; g.boucVoters = null; }
  if (mode === 'none') { log(g, 'Le vote n’élimine personne.', '🗳️'); }
  else if (mode === 'tie') {
    const b = holders(g, 'bouc')[0];
    log(g, 'Égalité au vote : le Bouc Émissaire est sacrifié.', '🐐');
    kill(g, b.id, 'bouc');
    g.queue.push({ type: 'bouc', id: b.id });
  } else {
    const [t] = sel(g, k); if (!t) return 'Choisissez le joueur éliminé.';
    const p = P(g, t);
    if (p.role === 'idiot' && !p.revealed && powersOk(g, 'idiot')) {
      p.revealed = true; p.canVote = false;
      log(g, `${p.name} est l’Idiot du Village : gracié, il perd son droit de vote.`, '🤪');
      if (g.captain === t) { g.captain = null; g.captainLost = true; log(g, 'La charge de Capitaine est définitivement perdue.', '👑'); }
    } else {
      if (val(g, k + 'serv') === 'yes') servanteSwap(g, holders(g, 'servante')[0], p);
      kill(g, t, 'vote');
    }
  }
  if (!second && g.ui.juge) { g.judgeUsed = true; g.day.secondVote = true; log(g, 'Le Juge Bègue déclenche un second vote.', '⚖️'); }
}
function servanteSwap(g, sv, target) {
  const newRole = target.role;
  target.role = 'servante';
  sv.role = newRole;
  sv.charmed = false;
  if (g.captain === sv.id) g.captain = null;
  if (g.garde === sv.id) g.garde = null;
  // le nouveau rôle repart à neuf
  if (newRole === 'sorciere') g.witch = { life: true, death: true };
  if (newRole === 'ancien') sv.lives = 2;
  if (newRole === 'renard') g.foxActive = true;
  if (newRole === 'infect') g.infectUsed = false;
  if (newRole === 'juge') g.judgeUsed = false;
  if (newRole === 'enfant') { g.wildModel = null; g.wildTransformed = false; g.queue.push({ type: 'info', text: '🧒 La Servante devient Enfant Sauvage : réveillez-la la nuit prochaine pour choisir un modèle.' }); g.needWildModel = true; }
  if (newRole === 'chien_loup') { g.wolfDog = null; g.needWolfDog = true; }
  if (newRole === 'cupidon') g.queue.push({ type: 'info', text: '💘 La Servante devient Cupidon, mais les amoureux restent ceux de la première nuit.' });
  log(g, `🙇‍♀️ ${sv.name} (Servante Dévouée) prend le rôle de ${target.name} : ${roleName(newRole)}.`, '🙇‍♀️');
  g.queue.push({ type: 'info', text: `🙇‍♀️ ${sv.name} devient secrètement ${roleName(newRole)}. Révélez la carte de ${target.name} : Servante Dévouée.` });
}
def('d_vote', { emoji: '🗳️', title: () => 'Le vote du village', applies: () => true, view: g => voteView(g, false), commit: g => voteCommit(g, false) });
def('d_vote2', { emoji: '⚖️', title: () => 'Second vote (Juge Bègue)', applies: g => g.day.secondVote, view: g => voteView(g, true), commit: g => voteCommit(g, true) });
def('d_end', {
  emoji: '🌆', title: () => 'Fin de la journée',
  applies: () => true,
  view: g => say('Le soleil se couche sur Thiercelieux…') + hint('Passez à la nuit suivante quand vous êtes prêt.'),
});

// Nuits suivantes : rattrapage Enfant Sauvage / Chien-Loup devenus via la Servante
def('n_enfant2', {
  emoji: '🧒', title: () => 'L’Enfant Sauvage (nouveau)',
  applies: g => g.needWildModel && has(g, 'enfant'),
  view: g => say('Enfant Sauvage, réveille-toi. Désigne ton modèle.') + chipsFor(g, 'mdl', alive(g).filter(p => p.role !== 'enfant'), 1) + say('Rendors-toi.'),
  commit: g => { const [m] = sel(g, 'mdl'); if (!m) return 'Choisissez le modèle.'; g.wildModel = m; g.needWildModel = false; log(g, `L’Enfant Sauvage choisit ${P(g, m).name} comme modèle.`, '🧒'); },
});
def('n_chienloup2', {
  emoji: '🐕', title: () => 'Le Chien-Loup (nouveau)',
  applies: g => g.needWolfDog && has(g, 'chien_loup'),
  view: g => say('Chien-Loup, réveille-toi. Villageois ou Loup-Garou ?') + choice(g, 'cl', [{ v: 'village', label: '🧑‍🌾 Villageois' }, { v: 'loup', label: '🐺 Loup-Garou' }]),
  commit: g => { const v = val(g, 'cl'); if (!v) return 'Indiquez le choix.'; g.wolfDog = v; g.needWolfDog = false; },
});

export const STEPS = S;
const PREP = ['prep_intro', 'prep_sectaire', 'prep_capitaine'];
const NIGHT = ['n_start', 'n_voleur', 'n_comedien', 'n_cupidon', 'n_voyante', 'n_singe', 'n_renard', 'n_amoureux', 'n_juge', 'n_soeurs', 'n_freres', 'n_enfant', 'n_enfant2', 'n_montreur', 'n_corbeau', 'n_salvateur', 'n_chienloup', 'n_chienloup2', 'n_loups', 'n_loup_blanc', 'n_infect', 'n_mere', 'n_gml', 'n_sorciere', 'n_gitane', 'n_flute', 'n_charmes', 'n_end'];
const DAY = ['d_reveil', 'd_ours', 'd_event', 'd_spirite', 'd_capitaine', 'd_garde', 'd_debat', 'd_vote', 'd_vote2', 'd_end'];
const SEQ = { prep: PREP, night: NIGHT, day: DAY };

function firstStep(g, seq, from = -1) {
  for (let i = from + 1; i < seq.length; i++) if (S[seq[i]].applies(g)) return seq[i];
  return null;
}

export function resolveNight(g) {
  const deaths = [], notes = [];
  const n = g.night;
  let puppet = null;
  const devour = (id, cause) => {
    if (!id) return; const p = P(g, id); if (!p?.alive) return;
    if (n.protected === id && p.role !== 'petite_fille') { notes.push(`${p.name} était protégé par le Salvateur.`); return; }
    if (n.saved === id) { notes.push(`${p.name} a été sauvé par la Sorcière.`); return; }
    if (p.role === 'marionnettiste' && !g.puppetUsed && !puppet && powersOk(g, 'marionnettiste')) { puppet = id; notes.push(`${p.name} (Marionnettiste) : sa marionnette prend le coup.`); return; }
    if (p.role === 'ancien' && p.lives > 1) { notes.push(`${p.name} (Ancien) survit à sa première attaque.`); return; }
    if (!deaths.some(d => d.id === id)) deaths.push({ id, cause });
  };
  if (n.wolfVictim && n.infect) notes.push(`${P(g, n.wolfVictim).name} a été infecté (pas de mort).`);
  else devour(n.wolfVictim, 'loups');
  devour(n.gmlVictim, 'gml');
  devour(n.lgbVictim, 'lgb');
  if (n.poisoned && !deaths.some(d => d.id === n.poisoned)) deaths.push({ id: n.poisoned, cause: 'poison' });
  if (n.rusty && P(g, n.rusty)?.alive && !deaths.some(d => d.id === n.rusty)) deaths.push({ id: n.rusty, cause: 'epee' });
  if (n.monkeyDeath && P(g, n.monkeyDeath)?.alive && !deaths.some(d => d.id === n.monkeyDeath)) deaths.push({ id: n.monkeyDeath, cause: 'singe' });
  return { deaths, notes, puppet };
}

function beginNight(g) {
  g.phase = 'night'; g.turn += 1; g.night = { turn: g.turn }; g.comedienDay = null;
  if (g.rustyPending) { g.night.rusty = g.rustyPending; g.rustyPending = null; }
  if (g.garde) g.gardeAnnounce = true;
  log(g, `— Nuit ${g.turn} —`, '🌙');
  g.stepId = firstStep(g, NIGHT);
}
function beginDay(g) {
  const r = g.turn >= 1 ? resolveNight(g) : { deaths: [], notes: [] };
  // on garde l'infection de la nuit : la résolution est appliquée au réveil
  r.notes.forEach(t => log(g, t, 'ℹ️'));
  // Ancien : consomme sa vie supplémentaire
  const n = g.night;
  [n.wolfVictim, n.gmlVictim, n.lgbVictim].forEach(id => {
    const p = id && P(g, id);
    if (p && p.alive && p.role === 'ancien' && p.lives > 1 && !(n.infect && id === n.wolfVictim) && n.protected !== id && n.saved !== id) p.lives -= 1;
  });
  if (r.puppet) { g.puppetUsed = true; P(g, r.puppet).muted = true; log(g, `La marionnette de ${P(g, r.puppet).name} est détruite : il révèle sa carte et devient muet.`, '🪆'); }
  g.phase = 'day'; g.day = { deaths: r.deaths, notes: r.notes, secondVote: false, puppet: r.puppet || null };
  log(g, g.turn === 0 ? '— Jour 0 (Ange) —' : `— Jour ${g.turn} —`, '☀️');
  g.stepId = firstStep(g, DAY);
}
function startAfterPrep(g) {
  if (g.players.some(p => p.role === 'ange')) { g.turn = 0; beginDay(g); }
  else beginNight(g);
}

export function currentStep(g) {
  // une étape peut devenir caduque (ex. joueur mort entre-temps) : on passe à la suivante sans valider
  let guard = 0;
  while (!g.ended && !g.winner && S[g.stepId] && !S[g.stepId].applies(g) && guard++ < 80) skipTo(g);
  return S[g.stepId];
}
function skipTo(g) {
  g.ui = {};
  const seq = SEQ[g.phase];
  const next = firstStep(g, seq, seq.indexOf(g.stepId));
  if (next) { g.stepId = next; return; }
  if (g.phase === 'prep') startAfterPrep(g);
  else if (g.phase === 'night') beginDay(g);
  else beginNight(g);
}

// Valide l'étape courante et passe à la suivante. Renvoie un message d'erreur éventuel.
export function advance(g) {
  const st = S[g.stepId];
  if (st?.commit) { const err = st.commit(g); if (err) return err; }
  g.ui = {};
  if (g.winner) return;
  const seq = SEQ[g.phase];
  const i = seq.indexOf(g.stepId);
  const next = firstStep(g, seq, i);
  if (next) { g.stepId = next; return; }
  if (g.phase === 'prep') startAfterPrep(g);
  else if (g.phase === 'night') beginDay(g);
  else beginNight(g);
}

// ---------- File de décisions (Chasseur, succession…) ----------
export function promptView(g, q) {
  if (q.type === 'info') return { title: 'À savoir', body: `<p>${esc(q.text)}</p>`, ok: 'Compris' };
  if (q.type === 'chasseur') return { title: '🏹 Le Chasseur tire !', body: say(`${pn(g, q.id)} était Chasseur : avant de mourir, il abat un joueur de son choix.`) + chipsFor(g, 'q', alive(g), 1), ok: 'Valider le tir', skip: 'Ne tire pas' };
  if (q.type === 'colosse') { const w = alive(g).filter(p => isWolf(g, p) && (q.cause !== 'gml' || p.role === 'gml')); return { title: '🗿 Le Colosse se défend', body: say(`${pn(g, q.id)} était le Colosse ! Je te désigne les loups-garous : choisis celui que tu emportes avec toi.`) + chipsFor(g, 'q', w, 1), ok: 'Emporter ce loup', skip: 'Personne' }; }
  if (q.type === 'successeur') return { title: '👑 Succession du Capitaine', body: say(`${pn(g, q.id)}, dans ton dernier souffle, désigne ton successeur.`) + chipsFor(g, 'q', alive(g), 1, { showRole: false }), ok: 'Nommer', skip: 'Personne' };
  if (q.type === 'bouc') return { title: '🐐 Dernière volonté du Bouc', body: say('Bouc Émissaire, désigne qui aura le droit de voter demain.') + chipsFor(g, 'q', alive(g), 99, { showRole: false }), ok: 'Valider', skip: 'Tout le monde votera' };
  return { title: '?', body: '', ok: 'OK' };
}
export function resolvePrompt(g, skip) {
  const q = g.queue[0]; if (!q) return;
  const [t] = sel(g, 'q');
  if (q.type === 'chasseur' && !skip) { if (!t) return 'Choisissez la cible.'; g.queue.shift(); g.ui.q = []; log(g, `Le Chasseur abat ${P(g, t).name}.`, '🏹'); kill(g, t, 'chasseur'); return; }
  if (q.type === 'colosse' && !skip) { if (!t) return 'Choisissez le loup emporté.'; g.queue.shift(); g.ui.q = []; log(g, `Le Colosse emporte ${P(g, t).name}.`, '🗿'); kill(g, t, 'colosse'); return; }
  if (q.type === 'successeur' && !skip) { if (!t) return 'Choisissez le successeur.'; g.captain = t; g.hadCaptain = true; log(g, `${P(g, t).name} devient Capitaine.`, '👑'); }
  if (q.type === 'successeur' && skip) g.hadCaptain = true;
  if (q.type === 'bouc' && !skip) { g.boucVoters = [...sel(g, 'q')]; log(g, `Le Bouc Émissaire désigne les votants de demain : ${g.boucVoters.map(id => P(g, id).name).join(', ') || 'personne'}.`, '🐐'); }
  g.queue.shift(); g.ui.q = [];
}
