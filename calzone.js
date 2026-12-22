'use strict';
// Calzone mania : petit jeu indépendant, sauvegardé sur l'appareil et, via classement.js, dans Supabase
// pour que chaque personne retrouve sa partie sur n'importe quel appareil.

const MAKERS = [
  ['rouleau', '🪵', 'Rouleau à pâtisserie', 'Il roule tout seul. Ne pose pas de questions.', 15, 0.1],
  ['nonna', '👵', 'Nonna', 'Elle plie vite et trouve que tu ne manges pas assez.', 100, 1],
  ['four', '🔥', 'Four à bois', '450 degrés, zéro patience.', 1100, 8],
  ['camion', '🚚', 'Calzone-truck', 'Garé en double file depuis 2019.', 12000, 47],
  ['pizzeria', '🍕', 'Pizzeria repentie', 'Elle a enfin compris qu’il fallait plier.', 130000, 260],
  ['usine', '🏭', 'Usine à plis', 'Le bruit est celui d’une pâte qu’on rabat.', 1.4e6, 1400],
  ['vesuve', '🌋', 'Vésuve apprivoisé', 'Cuisson uniforme, voisinage inquiet.', 2e7, 7800],
  ['station', '🛰️', 'Station orbitale', 'En apesanteur, la garniture est partout.', 3.3e8, 44000],
  ['trou', '🕳️', 'Trou noir fourré', 'Il replie l’espace-temps, avec des olives.', 5.1e9, 260000],
  ['multivers', '🌌', 'Multivers plié en deux', 'Quelque part, la pizza a gagné. Pas ici.', 7.5e10, 1.6e6],
].map(([id, icon, name, joke, cost, rate]) => ({ id, icon, name, joke, cost, rate }));

// Doublent la production d'un membre de l'équipe, à partir de 10, 25, 50 et 100 exemplaires.
const TIERS = [[10, 10, 'bien huilé'], [25, 100, 'de compétition'], [50, 5000, 'légendaire'], [100, 5e6, 'mythologique']];
const UPGRADES = [
  ...[[100, 'Doigts farinés'], [5000, 'Pliage à deux mains'], [2e5, 'Poignet napolitain'], [2e7, 'Origami comestible'], [5e9, 'Main invisible du calzone']]
    .map(([cost, name], i) => ({ id: `clic${i}`, icon: '👆', name, text: 'Chaque pli rapporte deux fois plus', cost, open: (g) => g.clicks >= [20, 100, 300, 800, 1500][i] })),
  ...[[50000, 'Pâte connectée'], [5e7, 'Télépathie levurière']]
    .map(([cost, name], i) => ({ id: `lien${i}`, icon: '🔗', name, text: 'Chaque pli rapporte en plus 1 % de la production par seconde', cost, open: (g) => g.total >= cost / 4 })),
  ...MAKERS.flatMap((m) => TIERS.map(([need, factor, suffix]) => ({
    id: `${m.id}${need}`, maker: m.id, icon: m.icon, name: `${m.name} : niveau ${suffix}`, text: 'Production doublée',
    cost: m.cost * factor, open: (g) => (g.owned[m.id] ?? 0) >= need,
  }))),
];

const TROPHIES = [
  ['premier', 'Premier pli', 'Plier un calzone', (g) => g.clicks >= 1],
  ['42', '42', 'Le calzone, c’est la vie', (g) => g.ever >= 42],
  ['clic500', 'Tendinite', 'Plier 500 fois à la main', (g) => g.clicks >= 500],
  ['mille', 'Table de seize', '1 000 calzones', (g) => g.ever >= 1000],
  ['million', 'Traiteur', '1 million de calzones', (g) => g.ever >= 1e6],
  ['milliard', 'Un chacun', '8 milliards de calzones', (g) => g.ever >= 8e9],
  ['billion', 'Trop, c’est trop', '1 billion de calzones', (g) => g.ever >= 1e12],
  ['nonnas', 'Conseil des nonnas', 'Réunir 20 nonnas', (g) => g.owned.nonna >= 20],
  ['complet', 'Équipe au complet', 'Recruter un membre de chaque sorte', (g) => MAKERS.every((m) => g.owned[m.id] > 0)],
  ['dore', 'Doigts d’or', 'Attraper un calzone doré', (g) => g.golden >= 1],
  ['dore10', 'Chasse au trésor', 'Attraper 10 calzones dorés', (g) => g.golden >= 10],
  ['pli', 'Big Bang inversé', 'Replier l’univers', (g) => g.folds >= 1],
  ['dodo', 'Pâte qui dort', 'Revenir après une heure d’absence', (g) => g.slept],
  // Donné à la main par l'admin dans Supabase (table calzone_awards), lu par classement.js.
  ['prince', 'Fait du Prince', 'Corrompre l’admin avec succès', () => awards.has('prince')],
];

const NEWS = [
  'Un calzone, c’est une pizza qui a appris à garder un secret.',
  'Flash info : un village entier se réveille plié en deux.',
  'Sondage : 100 % des calzones interrogés sont restés fermés.',
  'La pizza hawaïenne demande l’asile dans un calzone.',
  'Météo : averses de farine, puis éclaircies de sauce tomate.',
  'Des scientifiques confirment que l’intérieur est plus chaud que le Soleil.',
  'Réveillon : la dinde, soulagée, recommande le calzone.',
  'Le chausson aux pommes nie tout lien de parenté.',
  'Bourse : le pli atteint un sommet historique.',
  'Une nonna menace de révéler la vraie recette. Les marchés tremblent.',
  'Philosophie : si personne ne le coupe, est-il vraiment fourré ?',
  'Dernière minute : quelqu’un a encore mangé le calzone du frigo.',
];

const $ = (id) => document.getElementById(id);

// Pause de Noël : à partir de « from », le jeu est remplacé par la page « Calzoneria fermée ».
// Rien n'est produit ni envoyé, et le temps de la pause ne compte pas comme absence.
// Pour rouvrir, mettre dans « to » l'heure de réouverture (to: null = fermé jusqu'à nouvel ordre).
const PAUSE = { from: Date.parse('2026-12-22T23:00:00+01:00'), to: null };
const isPaused = (t = Date.now()) => t >= PAUSE.from && (PAUSE.to === null || t < PAUSE.to);
// Une partie sauvegardée pendant la pause vient d'un ancien onglet resté ouvert : elle ne compte pas.
const playedDuringPause = (g) => g.at > PAUSE.from && (PAUSE.to === null || g.at < PAUSE.to);
// Secondes de pause comprises entre deux instants (en millisecondes).
const pausedSeconds = (a, b) => Math.max(0, Math.min(b, PAUSE.to ?? Infinity) - Math.max(a, PAUSE.from)) / 1000;
// Une sauvegarde par personne : sur un appareil partagé, changer de prénom ne donne pas la partie de l'autre.
const me = (() => { try { return JSON.parse(localStorage.getItem('personId')); } catch { return null; } })();
const KEY = me ? `calzone:${me}` : 'calzone';
// restartedAt : date du dernier « Tout recommencer » (0 si jamais), pour que la remise à zéro l'emporte
// sur les parties plus avancées restées sur d'autres appareils.
// rev : numéro de la version en ligne dont cette partie est issue (voir classement.js).
const fresh = () => ({ calzones: 0, total: 0, ever: 0, clicks: 0, golden: 0, folds: 0, stars: 0, slept: false, owned: {}, upgrades: [], trophies: [], restartedAt: 0, rev: 0, at: Date.now() });

function read() {
  try {
    let raw = localStorage.getItem(KEY);
    // Ancienne sauvegarde commune à tout l'appareil : reprise une seule fois par la personne choisie.
    if (raw === null && KEY !== 'calzone') { raw = localStorage.getItem('calzone'); localStorage.removeItem('calzone'); }
    const saved = JSON.parse(raw);
    if (saved && Number.isFinite(saved.calzones)) return { ...fresh(), ...saved };
  } catch { /* sauvegarde absente ou illisible */ }
  return fresh();
}
let game = read();
let awards = new Set(); // trophées donnés par l'admin, remplis par classement.js
let bulk = 1;
let boostUntil = 0;
function save() {
  if (playedDuringPause(game) && isPaused()) return;
  try { localStorage.setItem(KEY, JSON.stringify(game)); } catch { /* stockage indisponible */ }
}
// Appelé par classement.js quand la partie enregistrée en ligne est plus avancée que celle de l'appareil.
// La production pendant l'absence est ensuite comptée par tick(), à partir de l'heure de cette sauvegarde.
function adopt(saved) {
  game = { ...fresh(), ...saved };
  boostUntil = 0;
  if (isPaused()) { save(); return; }
  tick();
  save();
  toast('Partie reprise là où tu l’avais laissée sur un autre appareil !');
}

// ---------- Calculs ----------
const has = (id) => game.upgrades.includes(id);
// Bonus permanents donnés par l'admin (table calzone_awards), en plus des plis d'or.
const BONUSES = [['antitaxe', '✊', 'Anti-taxe rose', 'Le codeur est déconstruit', 1.2]];
const starBonus = () => (1 + game.stars * 0.05) * BONUSES.reduce((x, [id, , , , f]) => (awards.has(id) ? x * f : x), 1);
const makerRate = (m) => m.rate * 2 ** TIERS.filter(([need]) => has(`${m.id}${need}`)).length * starBonus();
const baseRate = () => MAKERS.reduce((sum, m) => sum + (game.owned[m.id] ?? 0) * makerRate(m), 0);
const boost = () => (Date.now() < boostUntil ? 7 : 1);
const clickPower = () => 2 ** game.upgrades.filter((u) => u.startsWith('clic')).length * starBonus()
  + baseRate() * 0.01 * game.upgrades.filter((u) => u.startsWith('lien')).length;
const price = (m, n = bulk) => Math.ceil(m.cost * 1.15 ** (game.owned[m.id] ?? 0) * (1.15 ** n - 1) / 0.15 - 1e-6);
// Les plis d'or dépendent de tout ce qui a été produit, toutes parties confondues.
const starsToWin = () => Math.max(0, Math.floor(Math.sqrt(game.ever / 1e8)) - game.stars);

const NAMES = ['million', 'milliard', 'billion', 'billiard', 'trillion', 'trilliard', 'quadrillion'];
function fmt(n) {
  if (n < 10 && n % 1 > 0.05) return n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  if (n < 1e6) return Math.floor(n).toLocaleString('fr-FR');
  const i = Math.min(Math.floor(Math.log10(n) / 3) - 2, NAMES.length - 1);
  const v = Math.floor(n / 10 ** (6 + 3 * i) * 100) / 100;
  return `${v.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${NAMES[i]}${v >= 2 ? 's' : ''}`;
}

function earn(n) { game.calzones += n; game.total += n; game.ever += n; }

// ---------- Actions ----------
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
}

// Un pli dès que le doigt touche le calzone (plus réactif, et sans zoom ni sélection sur iPhone).
// Le clic reste pour le clavier.
$('big').addEventListener('pointerdown', (e) => { if (e.button === 0) { e.preventDefault(); fold(e); } });
$('big').addEventListener('click', (e) => { if (e.detail === 0) fold(e); });
function fold(e) {
  const n = clickPower() * boost();
  earn(n);
  game.clicks += 1;
  const box = document.querySelector('.oven').getBoundingClientRect();
  const plus = document.createElement('span');
  plus.className = 'plus';
  plus.textContent = `+${fmt(n)}`;
  plus.style.left = `${(e.clientX || box.left + box.width / 2) - box.left}px`;
  plus.style.top = `${(e.clientY || box.top + box.height / 2) - box.top - 20}px`;
  document.querySelector('.oven').append(plus);
  setTimeout(() => plus.remove(), 800);
  draw();
}

function buyMaker(m) {
  const cost = price(m);
  if (game.calzones < cost) return;
  game.calzones -= cost;
  game.owned[m.id] = (game.owned[m.id] ?? 0) + bulk;
  save();
  draw();
}
function buyUpgrade(u) {
  if (has(u.id) || game.calzones < u.cost) return;
  game.calzones -= u.cost;
  game.upgrades.push(u.id);
  save();
  draw();
}

let goldenAt = Date.now() + 45000;
let goldenEnd = 0;
function goldenTick(now) {
  if (goldenEnd && now > goldenEnd) hideGolden(now);
  if (!goldenEnd && now > goldenAt && !document.hidden) {
    $('golden').style.left = `${5 + Math.random() * 75}%`;
    $('golden').style.top = `${Math.random() * 65}%`;
    $('golden').hidden = false;
    goldenEnd = now + 13000;
  }
}
function hideGolden(now) {
  $('golden').hidden = true;
  goldenEnd = 0;
  goldenAt = now + 60000 + Math.random() * 90000;
}
$('golden').addEventListener('click', () => {
  hideGolden(Date.now());
  game.golden += 1;
  if (Math.random() < 0.5 && baseRate() > 0) {
    boostUntil = Date.now() + 30000;
    toast('Coup de feu ! Tout rapporte 7 fois plus pendant 30 secondes.');
  } else {
    const gift = Math.max(50, baseRate() * 300);
    earn(gift);
    toast(`Commande surprise : + ${fmt(gift)} calzones !`);
  }
  draw();
});

$('bulk').addEventListener('click', () => { bulk = bulk === 1 ? 10 : 1; draw(); });
$('fold').addEventListener('click', () => {
  const won = starsToWin();
  if (!won || !confirm(`Replier l’univers ? Tu repars de zéro calzone et sans équipe, mais tu gagnes ${won} pli${won > 1 ? 's' : ''} d’or pour toujours.`)) return;
  game = { ...game, calzones: 0, total: 0, owned: {}, upgrades: [], stars: game.stars + won, folds: game.folds + 1, at: Date.now() };
  boostUntil = 0;
  save();
  draw();
  toast('Pouf. Tout est plié.');
  scrollTo(0, 0);
});
$('reset').addEventListener('click', () => {
  if (!confirm('Effacer toute ta partie, trophées compris, et ton score du classement ? C’est définitif.')) return;
  game = { ...fresh(), restartedAt: Date.now() };
  boostUntil = 0;
  save();
  draw();
  window.restartRanking?.();
  scrollTo(0, 0);
});

// ---------- Affichage ----------
// Les boutons sont créés une seule fois, puis seuls leurs textes changent.
function setText(el, text) { if (el.textContent !== text) el.textContent = text; }
function button(icon, name, text, onclick) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'maker';
  const part = (cls, content) => { const s = document.createElement('span'); s.className = cls; s.textContent = content; return s; };
  const body = document.createElement('span');
  const info = part('info small muted', text);
  const cost = part('info small cost', '');
  body.append(part('info name', name), info, cost);
  const owned = part('owned', '');
  el.append(part('icon', icon), body, owned);
  el.addEventListener('click', onclick);
  return { el, info, cost, owned };
}
const setReady = (el, ready) => { const v = String(!ready); if (el.getAttribute('aria-disabled') !== v) el.setAttribute('aria-disabled', v); };

const bonusCards = BONUSES.map(([id, icon, name, text, f]) => {
  const el = document.createElement('div');
  el.className = 'maker';
  el.dataset.id = id;
  const part = (cls, content) => { const s = document.createElement('span'); s.className = cls; s.textContent = content; return s; };
  const body = document.createElement('span');
  body.append(part('info name', name), part('info small muted', text));
  el.append(part('icon', icon), body, part('owned', `+${Math.round((f - 1) * 100)} %`));
  $('bonus').append(el);
  return el;
});
const makerButtons = MAKERS.map((m) => {
  const b = button(m.icon, m.name, m.joke, () => buyMaker(m));
  $('makers').append(b.el);
  return b;
});
const upgradeButtons = new Map();
const trophyCards = TROPHIES.map(([, name, how]) => {
  const el = document.createElement('div');
  const star = document.createElement('span');
  star.className = 'star';
  star.setAttribute('aria-hidden', 'true');
  star.textContent = '☆';
  const title = document.createElement('strong');
  title.textContent = name;
  el.append(star, title, document.createElement('br'), how);
  $('trophies').append(el);
  return el;
});

function draw() {
  const rate = baseRate();
  setText($('count'), fmt(game.calzones));
  setText($('unit'), game.calzones >= 1e6 ? 'de calzones' : game.calzones >= 2 ? 'calzones' : 'calzone');
  setText($('rate'), `${fmt(rate * boost())} par seconde · ${fmt(clickPower() * boost())} par pli${game.stars ? ` · ${game.stars} pli${game.stars > 1 ? 's' : ''} d’or` : ''}`);
  setText($('boost'), boost() > 1 ? `Coup de feu × 7 : encore ${Math.ceil((boostUntil - Date.now()) / 1000)} s` : '');
  setText($('bulk'), bulk === 1 ? 'Acheter par 1' : 'Acheter par 10');

  bonusCards.forEach((el) => { el.hidden = !awards.has(el.dataset.id); });
  $('bonus-box').hidden = bonusCards.every((el) => el.hidden);

  MAKERS.forEach((m, i) => {
    const b = makerButtons[i];
    const n = game.owned[m.id] ?? 0;
    // On découvre l'équipe petit à petit.
    b.el.hidden = !(n || i === 0 || game.owned[MAKERS[i - 1].id] || game.total >= m.cost / 2);
    setText(b.info, n ? `${fmt(makerRate(m))} par seconde chacun` : m.joke);
    setText(b.cost, `${fmt(price(m))} calzones${bulk > 1 ? ` les ${bulk}` : ''}`);
    setText(b.owned, n ? String(n) : '');
    setReady(b.el, game.calzones >= price(m));
  });

  const open = UPGRADES.filter((u) => !has(u.id) && u.open(game)).sort((a, b) => a.cost - b.cost).slice(0, 4);
  $('upgrades-box').hidden = !open.length;
  for (const [id, b] of upgradeButtons) if (!open.some((u) => u.id === id)) { b.el.remove(); upgradeButtons.delete(id); }
  open.forEach((u, i) => {
    if (!upgradeButtons.has(u.id)) upgradeButtons.set(u.id, button(u.icon, u.name, u.text, () => buyUpgrade(u)));
    const b = upgradeButtons.get(u.id);
    setText(b.cost, `${fmt(u.cost)} calzones`);
    setReady(b.el, game.calzones >= u.cost);
    if ($('upgrades').children[i] !== b.el) $('upgrades').insertBefore(b.el, $('upgrades').children[i] ?? null);
  });

  const won = starsToWin();
  const next = (game.stars + won + 1) ** 2 * 1e8;
  setText($('fold-text'), `Recommence tout en échange de plis d’or : chacun ajoute 5 % à toute la production, pour toujours. ${
    won ? `Tu en gagnerais ${won} maintenant.` : ''} Prochain pli d’or à ${fmt(next)} de calzones produits (tu en es à ${fmt(game.ever)}).`);
  $('fold').disabled = !won;

  TROPHIES.forEach(([id, name, , test], i) => {
    if (!game.trophies.includes(id) && test(game)) { game.trophies.push(id); toast(`🏆 Trophée : ${name}`); }
    const cls = game.trophies.includes(id) ? 'trophy won' : 'trophy';
    if (trophyCards[i].className !== cls) {
      trophyCards[i].className = cls;
      trophyCards[i].firstChild.textContent = cls === 'trophy won' ? '⭐' : '☆';
    }
  });
  setText($('trophies-title'), `Trophées (${game.trophies.length} sur ${TROPHIES.length})`);
}

// ---------- Temps qui passe ----------
const AWAY = 30; // au-delà, on considère que le joueur était absent
function tick() {
  const now = Date.now();
  if (isPaused(now)) {
    if (!document.body.classList.contains('paused')) {
      document.body.classList.add('paused');
      $('closed').hidden = false;
      $('golden').hidden = true;
      save();
      window.updateRanking?.(); // dernier envoi de la partie telle qu'à la fermeture
    }
    return;
  }
  document.body.classList.remove('paused');
  $('closed').hidden = true;
  const seconds = Math.max(0, (now - game.at) / 1000 - pausedSeconds(game.at, now));
  game.at = now;
  if (seconds > AWAY) {
    const gain = baseRate() * Math.min(seconds, 8 * 3600) * 0.5;
    earn(gain);
    if (seconds >= 3600) game.slept = true;
    if (gain >= 1) toast(`Pendant ton absence, l’équipe a plié ${fmt(gain)} calzones.`);
  } else earn(baseRate() * boost() * seconds);
  goldenTick(now);
  draw();
}
let newsIndex = Math.floor(Math.random() * NEWS.length);
function news() { $('news').textContent = NEWS[newsIndex]; newsIndex = (newsIndex + 1) % NEWS.length; }

// Ouvert seul, hors des onglets du site, le jeu propose un lien de retour.
$('back').hidden = window.top !== window;
// Bulle d'aide, affichée une seule fois (même mémoire que celles du site).
const readTips = () => { try { return JSON.parse(localStorage.getItem('tips')) ?? []; } catch { return []; } };
$('tip').hidden = readTips().includes('calzone');
$('tip-ok').addEventListener('click', () => {
  $('tip').hidden = true;
  try { localStorage.setItem('tips', JSON.stringify([...readTips(), 'calzone'])); } catch { /* stockage indisponible */ }
});
news();
tick();
setInterval(tick, 200);
setInterval(news, 12000);
setInterval(save, 10000);
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
