'use strict';

const AISLES = ['Fruits et légumes', 'Boulangerie', 'Frais', 'Épicerie salée', 'Épicerie sucrée',
  'Surgelés', 'Boissons', 'Hygiène et maison', 'Autre'];
const UNITS = ['g', 'kg', 'ml', 'cl', 'l', 'pièce', 'paquet', 'boîte', 'bouteille', 'sachet', 'botte', 'gousse', 'cube', 'tranche'];
const NO_PLURAL = ['g', 'kg', 'ml', 'cl', 'l'];
const TABS = [['courses', '🛒', 'Courses'], ['plats', '🍲', 'Plats'], ['menus', '📅', 'Menus'], ['groupe', '👥', 'Équipes'], ['jeu', '🥟', 'Calzone'], ['aide', '🛟', 'Assistance']];
// Titre de page, précédé de l'emoji de son onglet.
const pageTitle = (tab, text) => h('h1', {}, `${TABS.find(([id]) => id === tab)[1]} ${text}`);
const FILTERS = [['all', 'Tout'], ['family', 'Mon équipe'], ['me', 'Moi'], ['none', 'Non attribué'], ['todo', 'Reste à acheter']];

const TOTEMS = [['renard', '🦊', 'Renard'], ['ours', '🐻', 'Ours'], ['hibou', '🦉', 'Chouette'], ['loup', '🐺', 'Loup'],
  ['loutre', '🦦', 'Loutre'], ['herisson', '🦔', 'Hérisson'], ['poulpe', '🐙', 'Poulpe'], ['tardigrade', '', 'Tardigrade'],
  ['tortue', '🐢', 'Tortue'], ['manchot', '🐧', 'Manchot'], ['cerf', '🦌', 'Cerf'], ['lama', '🦙', 'Lama']];

const $ = (id) => document.getElementById(id);

// Un ancien lien avec le code après le # marche encore : le code n'est jamais envoyé au serveur.
const linkCode = new URLSearchParams(location.hash.slice(1)).get('code');
if (linkCode) history.replaceState(null, '', location.pathname + location.search);

// Installation sur l'écran d'accueil
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(navigator.userAgent);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (welcomeShown === 'install') { welcomeShown = null; render(); } });
addEventListener('appinstalled', () => { store.set('installSeen', true); if (welcomeShown === 'install') { welcomeShown = null; render(); } });
const db = supabase.createClient(CONFIG.url, CONFIG.key);
const state = { families: [], people: [], allFamilies: [], allPeople: [], items: [], meals: [], dishes: [], ingredients: [], links: [], settings: null, recipes: [], tab: 'courses', filter: 'all', facts: [], fact: null };
let channel = null;

// ---------- Petits outils ----------
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* stockage indisponible */ }
  },
};

// Crée un élément ; les textes ne sont jamais interprétés comme du HTML.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && !k.startsWith('aria')) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

let toastTimer;
function toast(text, action) {
  const hide = () => $('toast').replaceChildren();
  $('toast').replaceChildren(text, ...(action ? [h('button', { onclick() { hide(); action[1](); } }, action[0])] : []));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hide, action ? 7000 : 2500);
}

const byName = (a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
const person = (id) => state.allPeople.find((p) => p.id === id);
const family = (id) => state.allFamilies.find((f) => f.id === id);
// « paresseux » a été remplacé par le tardigrade : une équipe qui l'avait choisi le garde sous ce nouveau nom.
const totemId = (id) => (id === 'paresseux' ? 'tardigrade' : id);
const totemOf = (f) => TOTEMS.find(([id]) => id === totemId(f?.totem));
// Le tardigrade n'a pas d'emoji : il est dessiné. Dans un texte simple (menus déroulants, liste copiée), il n'apparaît pas.
const TOTEM_IMAGES = { tardigrade: 'images/tardigrade.svg' };
const teamName = (f) => (f ? `${totemOf(f)?.[1] ? `${totemOf(f)[1]} ` : ''}${f.name}` : '');
const picture = (src) => h('img', { className: 'icon-img', src, alt: '' });
const totemIcon = ([id, icon]) => (TOTEM_IMAGES[id] ? picture(TOTEM_IMAGES[id]) : icon);
const teamLabel = (f) => (totemOf(f) ? [totemIcon(totemOf(f)), ' ', f.name] : f.name);
const totemsReady = () => state.families.some((f) => 'totem' in f);
const me = () => state.allPeople.find((p) => p.id === store.get('personId') && !p.is_child);
// Équipes « jeu seulement » (colonne game_only) : elles jouent à Calzone mania, sans courses, plats ni menus.
const gameOnly = () => Boolean(family(me()?.family_id)?.game_only);
const GAME_ONLY_TABS = ['jeu', 'groupe'];

async function ask(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
function failed(error) {
  console.error(error);
  toast('Ça n’a pas marché. Vérifie ta connexion et réessaie.');
}

// ---------- Démarrage et accès ----------
async function start() {
  try {
    const { data: { session } } = await db.auth.getSession();
    if (!session) return showGate(linkCode);
    const { data: member, error, status } = await db.rpc('is_member');
    if (status === 401 || status === 403) {
      await db.auth.signOut({ scope: 'local' });
      return showGate(linkCode);
    }
    if (error) throw error;
    if (!member) return showGate(linkCode);
    if (linkCode) store.set('code', linkCode);
    await enter();
  } catch (error) {
    console.error(error);
    $('app').replaceChildren(h('div', { className: 'card center' },
      h('h1', {}, 'Connexion impossible'),
      h('p', {}, 'Vérifie ton réseau, puis réessaie.'),
      h('button', { className: 'btn primary', onclick: start }, 'Réessayer')));
  }
}

const feature = (icon, title, text) => h('li', {}, h('span', { className: 'tour-icon', 'aria-hidden': 'true' }, icon), h('div', {}, h('strong', {}, title), h('br'), text));

// Nombre de jours avant le 31 décembre, à l'heure du téléphone.
function countdown(now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((new Date(2026, 11, 31) - today) / 86400000);
  if (days > 1) return `J-${days} avant le réveillon`;
  if (days === 1) return 'C’est demain ! 🥂';
  if (days === 0) return 'C’est ce soir ! 🥂';
  if (days >= -3) return 'Bonnes vacances ! 🎆';
  return 'Merci pour ces vacances ! 🎆';
}

function showGate(code) {
  const input = h('input', { id: 'code', required: true, autocomplete: 'off', autocapitalize: 'none', spellcheck: false, value: code ?? '' });
  const error = h('p', { className: 'error', role: 'alert' });
  const button = h('button', { className: 'btn primary' }, 'Entrer');
  const form = h('form', {
    className: 'card',
    async onsubmit(e) {
      e.preventDefault();
      button.disabled = true;
      error.textContent = '';
      try {
        const { data: { session } } = await db.auth.getSession();
        if (!session) await ask(db.auth.signInAnonymously());
        if (await ask(db.rpc('join_group', { p_code: input.value }))) {
          store.set('code', input.value.trim());
          return await enter();
        }
        error.textContent = 'Ce code n’est pas le bon. Vérifie le message reçu.';
      } catch (err) {
        console.error(err);
        error.textContent = err.status === 429
          ? 'Trop de nouvelles connexions depuis ce réseau. Réessaie dans une heure ou en 4G.'
          : 'Connexion impossible. Vérifie ton réseau et réessaie.';
      }
      button.disabled = false;
    },
  }, h('label', { htmlFor: 'code' }, 'Code d’accès du groupe'), input, error, button);
  $('tabs').hidden = true;
  $('app').replaceChildren(h('div', { className: 'welcome' },
    h('div', { className: 'hero', 'aria-hidden': 'true' }, '🎉'), h('h1', {}, 'Bienvenue !'),
    h('p', { className: 'countdown' }, countdown()),
    h('p', {}, 'Seize personnes, douze repas, un seul frigo. Ici, on s’organise pour que personne n’arrive avec la troisième bûche, du réveillon jusqu’au déjeuner du 3 janvier.'),
    h('ul', { className: 'card features' },
      feature('🛒', 'Les courses, en direct', 'Une seule liste pour tout le monde. Tu ajoutes, quelqu’un coche au supermarché, et tu le vois aussitôt.'),
      feature('🍲', 'Des plats et des recettes', '51 recettes prêtes à cuisiner. Un geste, et leurs ingrédients atterrissent dans les courses.'),
      feature('📅', 'Les menus', 'Qui mange quoi et quand, du réveillon au déjeuner du 3.'),
      feature(picture('images/calzone.svg'), 'Calzone mania', 'Plie des calzones pour ton équipe et écrase les autres au classement. Aucune pitié.')),
    progress(1) || '',
    h('p', { className: 'muted' }, code ? 'On vérifie le code…' : 'Entre le code du groupe, celui que tu as reçu par message.'), form));
  if (code) form.requestSubmit();
}

async function enter() {
  await load();
  subscribe();
  if (!state.recipes.length) {
    try { state.recipes = await (await fetch('recettes.json?v=12')).json(); } catch (error) { console.error(error); }
  }
  if (!state.facts.length) {
    try {
      state.facts = await (await fetch('funfacts.json?v=2')).json();
      nextFact();
    } catch (error) { console.error(error); }
  }
  render();
}

// ---------- Données et temps réel ----------
async function load() {
  const [families, people, items, meals, dishes, ingredients, links, settings] = await Promise.all([
    ask(db.from('families').select('*').order('sort_order')),
    ask(db.from('people').select('*')),
    ask(db.from('shopping_items').select('*')),
    ask(db.from('meals').select('*')),
    ask(db.from('dishes').select('*')),
    ask(db.from('dish_ingredients').select('*')),
    ask(db.from('shopping_item_dishes').select('*')),
    ask(db.from('settings').select('*').maybeSingle()),
  ]);
  // Les équipes « jeu seulement » ne comptent ni dans les portions, ni dans les courses, ni dans les équipes du site.
  const playing = new Set(families.filter((f) => f.game_only).map((f) => f.id));
  Object.assign(state, {
    allFamilies: families, allPeople: people,
    families: families.filter((f) => !playing.has(f.id)), people: people.filter((p) => !playing.has(p.family_id)),
    items, meals, dishes, ingredients, links, settings,
  });
  applyPending();
}
async function refresh() {
  try { await flush(); await load(); render(); } catch (error) { console.error(error); }
}

// ---------- Hors ligne ----------
// Sans réseau, les changements de la liste de courses attendent sur le téléphone, puis partent au retour du réseau.
let pending = store.get('pending', []);
let connected = false; // temps réel branché
const networkError = (error) => !navigator.onLine || /fetch|network|load failed/i.test(error?.message ?? '');
function queue(op) {
  const before = pending.find((p) => p.id === op.id);
  if (op.kind === 'update' && before && before.kind !== 'delete') Object.assign(before.kind === 'insert' ? before.row : before.change, op.change);
  else if (op.kind === 'delete' && before?.kind === 'insert') pending = pending.filter((p) => p.id !== op.id);
  else {
    if (op.kind === 'delete') pending = pending.filter((p) => p.id !== op.id);
    pending.push(op);
  }
  store.set('pending', pending);
  banner();
}
const waiting = (id) => pending.some((p) => p.id === id);
function applyPending() {
  for (const p of pending) {
    const now = state.items.find((i) => i.id === p.id);
    if (p.kind === 'delete') dropItem(p.id);
    else if (p.kind === 'insert' && !now) state.items.push(localItem(p.row));
    else if (now) Object.assign(now, p.kind === 'insert' ? p.row : p.change);
  }
}
function localItem(row) {
  const now = new Date().toISOString();
  return { done: false, done_by: null, created_at: now, updated_at: now, ...row };
}
let flushing = false;
async function flush() {
  if (flushing || !pending.length || !navigator.onLine) return;
  flushing = true;
  let sent = 0;
  try {
    while (pending.length) {
      const p = pending[0];
      try {
        if (p.kind === 'insert') await ask(db.from('shopping_items').upsert(p.row));
        else if (p.kind === 'update') await ask(db.from('shopping_items').update(p.change).eq('id', p.id));
        else await ask(db.from('shopping_items').delete().eq('id', p.id));
        sent += 1;
      } catch (error) {
        if (networkError(error)) break;
        console.error(error); // refusé par la base : on n'insiste pas
      }
      pending = pending.slice(1);
      store.set('pending', pending);
    }
  } finally { flushing = false; banner(); }
  if (sent && !pending.length) toast(`Réseau revenu : ${sent} changement${sent > 1 ? 's' : ''} envoyé${sent > 1 ? 's' : ''}.`);
}
function banner() {
  const n = pending.length;
  $('offline').hidden = connected && navigator.onLine && !n;
  $('offline').textContent = n
    ? `Pas de réseau : ${n} changement${n > 1 ? 's' : ''} en attente, envoi dès son retour.`
    : 'Connexion perdue, nouvelle tentative…';
}

// Garde la version la plus récente d'un article.
function putItem(row) {
  const i = state.items.findIndex((x) => x.id === row.id);
  if (i < 0) state.items.push(row);
  else if (new Date(row.updated_at) >= new Date(state.items[i].updated_at)) state.items[i] = row;
}
function dropItem(id) { state.items = state.items.filter((x) => x.id !== id); }

function subscribe() {
  if (channel) return;
  channel = db.channel('groupe')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items' }, (p) => {
      if (p.eventType === 'DELETE') dropItem(p.old.id); else putItem(p.new);
      render();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dishes' }, (p) => {
      if (p.eventType === 'DELETE') dropDish(p.old.id); else putDish(p.new);
      render();
    })
    // Une recette ajoute une dizaine de lignes d'un coup : un seul affichage suffit.
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dish_ingredients' }, (p) => {
      if (p.eventType === 'DELETE') dropIngredient(p.old.id); else putIngredient(p.new);
      renderSoon();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_item_dishes' }, (p) => {
      if (p.eventType === 'DELETE') dropLink(p.old); else putLink(p.new);
      renderSoon();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'meals' }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'families' }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'people' }, refresh)
    .subscribe((status) => {
      connected = status === 'SUBSCRIBED';
      banner();
      if (status === 'SUBSCRIBED') refresh(); // rattrape ce qui a changé pendant une coupure
    });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  addEventListener('online', refresh);
  addEventListener('offline', banner);
}

// ---------- Affichage ----------
let renderTimer;
function renderSoon() { clearTimeout(renderTimer); renderTimer = setTimeout(render, 60); }

function render() {
  if (!me()) return showWho();
  if (gameOnly() && !GAME_ONLY_TABS.includes(state.tab)) state.tab = 'jeu';
  if (!store.get('welcomeDone', false) && !gameOnly()) return installStep() && !store.get('installSeen', false) ? showInstall() : showTour();
  welcomeShown = null;
  const active = document.activeElement;
  // Ne pas effacer un nom de famille en cours de saisie.
  if (state.tab === 'groupe' && active?.matches('.family-name')) return;
  const focused = active?.dataset?.focus;
  $('tabs').hidden = false;
  // Créés une seule fois : redessiner un bouton pendant qu'on le touche ferait perdre le clic.
  if (!$('tabs').children.length) {
    $('tabs').append(...TABS.map(([id, icon, label]) => h('button', {
      'data-focus': `tab-${id}`, 'aria-label': id === 'jeu' ? 'Calzone mania, le jeu' : null,
      onclick() { closeEditor(); state.tab = id; render(); scrollTo(0, 0); },
    }, h('span', { 'aria-hidden': 'true' }, id === 'jeu' ? picture('images/calzone.svg') : icon), label)));
  }
  TABS.forEach(([id], i) => {
    $('tabs').children[i].hidden = gameOnly() && !GAME_ONLY_TABS.includes(id);
    if (state.tab === id) $('tabs').children[i].setAttribute('aria-current', 'page');
    else $('tabs').children[i].removeAttribute('aria-current');
  });
  showGame(state.tab === 'jeu');
  if (state.tab === 'jeu') return;
  if (state.tab === 'courses') renderShopping();
  else if (state.tab === 'plats') renderDishes();
  else if (state.tab === 'menus') renderMenus();
  else if (state.tab === 'aide') $('app').replaceChildren(...viewHelp().filter((x) => x != null && x !== false));
  else $('app').replaceChildren(...viewGroup().filter((x) => x != null && x !== false));
  if (focused && !document.activeElement?.dataset?.focus) {
    document.querySelector(`[data-focus="${focused}"]`)?.focus({ preventScroll: true });
  }
}

// Le jeu est chargé à la première ouverture, puis continue de tourner en arrière-plan.
let gameFrame = null;
function showGame(open) {
  if (open && !gameFrame) {
    gameFrame = h('iframe', { id: 'game', src: 'calzone.html?v=22', title: 'Calzone mania' });
    document.body.append(gameFrame);
  }
  if (gameFrame) gameFrame.hidden = !open;
  $('app').hidden = open;
  if (open) scrollTo(0, 0);
}

// ---------- Accueil en quatre étapes : code, prénom, équipe, présentation ----------
let chosen = null; // prénom choisi, pas encore confirmé
let welcomeShown = null; // étape affichée : on ne la redessine pas pendant une saisie

const installStep = () => (isIOS || isAndroid) && !installed();
const stepCount = () => (installStep() ? 5 : 4);
const progress = (n) => !store.get('welcomeDone', false) && h('p', { className: 'steps', role: 'img', 'aria-label': `Étape ${n} sur ${stepCount()}` },
  Array.from({ length: stepCount() }, (_, i) => h('span', { className: i < n ? 'on' : '' })));

function welcomeStep(key, ...content) {
  $('tabs').hidden = true;
  $('app').hidden = false;
  const title = content.find((x) => x.tagName === 'H1');
  title.tabIndex = -1;
  $('app').replaceChildren(h('div', { className: 'welcome' }, content));
  if (welcomeShown !== key) { scrollTo(0, 0); title.focus(); }
  welcomeShown = key;
}

function showWho() {
  // Le classement du jeu dépend du prénom : on recharge le jeu si on en change.
  gameFrame?.remove();
  gameFrame = null;
  const person_ = state.allPeople.find((p) => p.id === chosen && !p.is_child);
  if (person_) return showTeam(person_);
  welcomeStep('who',
    h('div', { className: 'hero', 'aria-hidden': 'true' }, '👋'), h('h1', {}, 'Qui es-tu ?'), progress(2) || '',
    h('p', { className: 'muted' }, 'Touche ton prénom, ton téléphone s’en souviendra.'),
    state.allFamilies.filter((f) => state.allPeople.some((p) => p.family_id === f.id && !p.is_child)).map((f) =>
      h('section', { className: 'team-pick' }, h('h2', {}, teamLabel(f)),
        h('div', { className: 'stack' }, state.allPeople.filter((p) => p.family_id === f.id && !p.is_child).sort(byName).map((p) =>
          h('button', { className: 'btn', onclick() { chosen = p.id; render(); } }, p.name))))));
}

// Choix de l'animal : ceux des autres équipes sont grisés.
function totemPicker(teamId, current, onpick) {
  const takenBy = (id) => state.allFamilies.find((f) => totemId(f.totem) === id && f.id !== teamId);
  return h('div', { className: 'totems', role: 'group', 'aria-label': 'Animal-totem' }, TOTEMS.map(([id, icon, label]) => h('button', {
    type: 'button', className: 'totem', 'aria-pressed': String(totemId(current) === id), disabled: Boolean(takenBy(id)),
    title: takenBy(id) ? `Déjà pris par ${takenBy(id).name}` : label, onclick: () => onpick(id),
  }, h('span', { className: 'totem-icon', 'aria-hidden': 'true' }, totemIcon([id, icon])), label)));
}
async function saveTotem(f, totem) {
  if (f.id !== me()?.family_id) return false;
  try {
    await ask(db.from('families').update({ totem }).eq('id', f.id));
    await refresh();
    return true;
  } catch (error) {
    if (error.code === '23505') { toast('Cet animal vient d’être pris par une autre équipe.'); await refresh(); } else failed(error);
    return false;
  }
}

function showTeam(p) {
  if (welcomeShown === `team:${p.id}`) return;
  const team = family(p.family_id);
  const others = state.allPeople.filter((x) => x.family_id === p.family_id && x.id !== p.id && !x.is_child)
    .sort(byName).map((x) => x.name);
  const list = new Intl.ListFormat('fr', { type: 'conjunction' }).format(others);
  const input = h('input', { id: 'team-name', maxLength: 60, autocomplete: 'off', enterKeyHint: 'done', value: team.name });
  const error = h('p', { className: 'error', role: 'alert' });
  const button = h('button', { className: 'btn primary' }, 'Continuer');
  let totem = team.totem ?? null;
  const pickerBox = h('div');
  const drawPicker = () => pickerBox.replaceChildren(totemPicker(team.id, totem, (id) => { totem = id; drawPicker(); }));
  drawPicker();
  const form = h('form', {
    className: 'card', noValidate: true,
    async onsubmit(e) {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) { error.textContent = 'Donne un nom à ton équipe.'; return input.focus(); }
      if (totemsReady() && !totem) { error.textContent = 'Choisis un animal-totem pour ton équipe.'; return; }
      button.disabled = true;
      error.textContent = '';
      try {
        const change = { ...(name !== team.name ? { name } : {}), ...(totemsReady() && totem !== team.totem ? { totem } : {}) };
        if (Object.keys(change).length) {
          await ask(db.from('families').update(change).eq('id', team.id));
          Object.assign(family(team.id) ?? {}, change);
        }
        store.set('personId', p.id);
        chosen = null;
        welcomeShown = null;
        state.tab = 'courses';
        render();
        scrollTo(0, 0);
      } catch (err) {
        console.error(err);
        error.textContent = err.code === '23505'
          ? 'Une autre équipe vient de prendre cet animal. Choisis-en un autre.'
          : 'Le nom n’a pas pu être enregistré. Vérifie ta connexion et réessaie.';
        if (err.code === '23505') { await refresh(); totem = null; drawPicker(); }
        button.disabled = false;
      }
    },
  }, h('label', { htmlFor: 'team-name' }, 'Nom de l’équipe'), input,
  totemsReady() && h('p', { className: 'label' }, 'Animal-totem'), totemsReady() && pickerBox,
  h('p', { className: 'small muted' }, totemsReady()
    ? 'Un nom qui claque, un animal qui impressionne les autres équipes : c’est le moment. Tu pourras changer d’avis dans l’onglet Équipes.'
    : 'Un nom qui claque, c’est le moment. Tu pourras changer d’avis dans l’onglet Équipes.'),
  error, button);
  welcomeStep(`team:${p.id}`,
    h('div', { className: 'hero', 'aria-hidden': 'true' }, '🤝'), h('h1', {}, `Bienvenue, ${p.name} !`), progress(3) || '',
    h('p', {}, 'Tu fais partie de l’équipe ', h('strong', {}, teamLabel(team)), others.length ? `, avec ${list}.` : '. Tu joues en solo : à Calzone mania, tes points comptent une fois et demie.'),
    form,
    h('p', { className: 'center' }, h('button', { className: 'link', onclick() { chosen = null; render(); } }, `Je ne suis pas ${p.name}`)));
}

function showInstall() {
  if (welcomeShown === 'install') return;
  const done = () => { store.set('installSeen', true); welcomeShown = null; render(); };
  const steps = isIOS
    ? ['Touche le bouton Partager : un carré avec une flèche vers le haut, en bas de Safari (en haut à droite dans Chrome).',
      'Fais défiler et choisis « Sur l’écran d’accueil ».', 'Touche « Ajouter ».']
    : ['Touche le menu ⋮ en haut à droite de Chrome.', 'Choisis « Ajouter à l’écran d’accueil » ou « Installer l’application ».', 'Confirme.'];
  welcomeStep('install',
    h('div', { className: 'hero', 'aria-hidden': 'true' }, '📲'), h('h1', {}, 'Garde le site sous la main'), progress(4) || '',
    h('p', {}, 'Ajoute-le à ton écran d’accueil : il s’ouvrira comme une application, sans chercher le lien.'),
    installPrompt
      ? h('button', { className: 'btn primary wide', async onclick() { installPrompt.prompt(); const r = await installPrompt.userChoice; installPrompt = null; if (r.outcome === 'accepted') done(); else { welcomeShown = null; render(); } } }, 'Installer')
      : h('ol', { className: 'card install' }, steps.map((t) => h('li', {}, t))),
    isIOS && h('p', { className: 'small muted' }, 'Depuis l’écran d’accueil, le site te redemandera le code une fois : c’est normal.'),
    h('div', { className: 'stack' }, !installPrompt && h('button', { className: 'btn primary', onclick: done }, 'C’est fait'),
      h('button', { className: 'btn', onclick: done }, 'Plus tard')));
}

const PREVIEWS = [
  ['courses', 'Courses', 'Une seule liste pour tout le monde ! Note ce qui manque, partage les achats entre équipes et coche au rayon : tout le monde le voit aussitôt.'],
  ['plats', 'Plats', 'Propose ton plat préféré ! Si on a la recette, les ingrédients sont calculés pour tout le groupe et filent tout droit dans les courses.'],
  ['menus', 'Menus', 'Tout le programme est ici, du réveillon jusqu’au déjeuner du 3.'],
  ['equipes', 'Équipes', 'Chaque équipe a son nom et son animal-totem. Choisis-les bien, tout le monde va les voir !'],
  ['calzone', 'Calzone mania', 'Plie des calzones, recrute des nonnas et hisse ton équipe en tête du classement. Que la meilleure gagne !'],
];
function showTour() {
  if (welcomeShown === 'tour') return;
  // Le bouton reste bloqué tant que le carrousel n'a pas été parcouru jusqu'à la dernière page.
  const go = h('button', { className: 'btn primary wide', disabled: true, onclick() { store.set('welcomeDone', true); welcomeShown = null; render(); scrollTo(0, 0); } }, 'Fais défiler jusqu’au bout');
  const dots = h('span', { className: 'dots', 'aria-hidden': 'true' }, PREVIEWS.map(() => h('span')));
  const step = (dir) => {
    const width = slides.firstChild.offsetWidth + parseFloat(getComputedStyle(slides).columnGap || 0);
    slides.scrollBy({ left: dir * width, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const prev = h('button', { className: 'arrow', type: 'button', 'aria-label': 'Page précédente', onclick() { step(-1); } }, '‹');
  const next = h('button', { className: 'arrow', type: 'button', 'aria-label': 'Page suivante', onclick() { step(1); } }, '›');
  const slides = h('div', { className: 'previews', tabIndex: 0, 'aria-label': 'Aperçu des onglets' }, PREVIEWS.map(([file, title, text]) =>
    h('figure', { className: 'card preview' },
      h('img', { src: `images/apercu-${file}.webp`, alt: `Aperçu de l’onglet ${title}`, width: 375, height: 330, loading: 'lazy' }),
      h('figcaption', {}, h('strong', {}, title), h('br'), text))));
  function seen() {
    const width = slides.scrollWidth - slides.clientWidth;
    const page = width > 0 ? Math.round(slides.scrollLeft / width * (PREVIEWS.length - 1)) : PREVIEWS.length - 1;
    [...dots.children].forEach((d, i) => d.classList.toggle('on', i === page));
    prev.disabled = slides.scrollLeft <= 8;
    next.disabled = width <= 0 || slides.scrollLeft >= width - 8;
    if (go.disabled && (width <= 0 || slides.scrollLeft >= width - 8)) {
      go.disabled = false;
      go.textContent = 'C’est parti !';
    }
  }
  slides.addEventListener('scroll', seen, { passive: true });
  welcomeStep('tour',
    h('div', { className: 'hero', 'aria-hidden': 'true' }, '🥳'), h('h1', {}, 'Tout est prêt !'), progress(stepCount()) || '',
    h('p', {}, 'Fais glisser pour faire le tour du site !'),
    slides, h('div', { className: 'carousel-nav' }, prev, dots, next),
    h('p', { className: 'small muted' }, 'Un souci ? L’onglet Assistance est là pour toi.'),
    go);
  requestAnimationFrame(seen);
}

// ---------- Bulles d'aide, une fois par onglet ----------
const TIPS = {
  courses: 'Il manque quelque chose ? Écris-le en haut et touche +, c’est aussi simple que ça ! Tu peux préciser la quantité, le rayon ou qui s’en occupe, mais rien n’est obligatoire. Touche un article pour le modifier, et pense à le cocher une fois dans ton panier.',
  plats: 'Écris le nom d’un plat qui te fait envie. Si on a sa recette, tous les ingrédients arrivent avec, déjà calculés pour tout le monde ! Il ne reste plus qu’à les envoyer dans les courses d’un seul bouton.',
  menus: 'Pour chaque repas, la ligne « Ajouter un plat » t’attend. Tu as changé d’avis ? Touche un plat pour le changer de repas ou pour relire sa recette.',
  groupe: 'C’est ici que ton équipe prend vie ! Trouve-lui un joli nom et l’animal qui vous ressemble. Pas d’inquiétude, les autres équipes ne peuvent pas y toucher.',
};
const tipNodes = new Map();
function tip(key) {
  if (store.get('tips', []).includes(key)) return '';
  if (!tipNodes.has(key)) {
    const el = h('aside', { className: 'card tip', role: 'note' }, h('span', { 'aria-hidden': 'true' }, '💡'), h('p', {}, TIPS[key]),
      h('button', {
        className: 'link', onclick() {
          store.set('tips', [...store.get('tips', []), key]);
          el.remove();
        },
      }, 'Compris !'));
    tipNodes.set(key, el);
  }
  return tipNodes.get(key);
}

// ---------- Rayon deviné d'après le nom ----------
// Le premier rayon qui correspond l'emporte : l'ordre compte (« jus d'orange » avant « orange »).
const AISLE_WORDS = [
  ['Surgelés', 'surgele|surgelee|glace|sorbet|glacon'],
  ['Hygiène et maison', 'papier|essuie tout|sopalin|mouchoir|serviette|savon|shampoing|dentifrice|lessive|eponge|liquide vaisselle|javel|sac poubelle|pile|bougie|allumette|aluminium|film alimentaire|couche'],
  ['Épicerie sucrée', 'sucre|farine|chocolat|cacao|levure|vanille|miel|confiture|pate a tartiner|puree d amande|beurre de cacahuete|creme de marron|biscuit|gateau|bonbon|cereale|muesli|flocon|cafe|the|tisane|infusion|compote|sirop d erable|sirop d agave|poudre d amande|raisin sec|datte|speculoos|papillote'],
  ['Épicerie salée', 'huile|vinaigre|sel|poivre|epice|cumin|curry|paprika|cannelle|moutarde|ketchup|mayonnaise|sauce|coulis|concentre|lait de coco|creme de coco|bouillon|riz|pate|spaghetti|lasagne|semoule|quinoa|boulgour|lentille|pois chiche|haricot rouge|haricot blanc|conserve|mais|chips|cacahuete|amande|noix|noisette|noix de cajou|pistache|olive|cornichon|capre|tortilla|cracker|proteine de soja'],
  ['Boissons', 'eau|jus|biere|vin|champagne|cidre|limonade|sirop|soda|coca|cola|kombucha|rhum|vodka|gin|aperitif'],
  ['Frais', 'lait|beurre|margarine|creme|yaourt|fromage|oeuf|tofu|tempeh|seitan|houmous|jambon|poulet|viande|lardon|saucisse|saumon|poisson|pate feuilletee|pate brisee|pate a pizza'],
  ['Boulangerie', 'pain|baguette|brioche|croissant|galette|buche|blini'],
  ['Fruits et légumes', 'oignon|ail|echalote|tomate|carotte|pomme|pomme de terre|patate|poire|banane|orange|clementine|mandarine|citron|raisin|kiwi|ananas|mangue|litchi|avocat|salade|laitue|mache|roquette|epinard|endive|concombre|courgette|aubergine|poivron|champignon|poireau|chou|brocoli|navet|panais|potiron|potimarron|butternut|courge|betterave|celeri|fenouil|radis|haricot|petit pois|persil|coriandre|basilic|menthe|thym|laurier|ciboulette|romarin|gingembre|fruit|legume|marron|grenade'],
];
const plain = (s) => s.toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const AISLE_RULES = AISLE_WORDS.map(([aisle, words]) =>
  [aisle, new RegExp(`(^| )(${words.split('|').map((w) => w.split(' ').join('[sx]? ')).join('|')})[sx]?( |$)`)]);
const FRESH_DOUGH = /^pates? (feuilletee|brisee|sablee|a pizza)s?( |$)/;

function guessAisle(name) {
  const text = plain(name);
  const known = state.items.find((i) => plain(i.name) === text);
  if (known) return known.aisle;
  if (FRESH_DOUGH.test(text)) return 'Frais';
  return AISLE_RULES.find(([, rule]) => rule.test(text))?.[0] ?? 'Autre';
}

// ---------- Champs communs à l'ajout et à la modification ----------
const option = (value, label) => h('option', { value }, label);

// Remplit un menu déroulant en gardant la valeur voulue, même inconnue.
function setOptions(select, nodes, value) {
  select.replaceChildren(...nodes);
  select.value = value;
  if (select.value !== value) { select.append(option(value, value)); select.value = value; }
}
const unitOptions = () => [option('', 'Unité'), ...UNITS.map((u) => option(u, u))];
const aisleOptions = () => AISLES.map((a) => option(a, a));
const assignOptions = () => [option('', 'Pour : à voir'),
  h('optgroup', { label: 'Une équipe' }, state.families.map((f) => option(`f:${f.id}`, teamName(f)))),
  h('optgroup', { label: 'Une personne' }, state.people.filter((p) => !p.is_child).sort(byName).map((p) => option(`p:${p.id}`, p.name)))];

const assignValue = (i) => (i.assigned_person_id ? `p:${i.assigned_person_id}` : i.assigned_family_id ? `f:${i.assigned_family_id}` : '');
function assignColumns(value) {
  const id = value.slice(2) || null;
  return { assigned_family_id: value[0] === 'f' ? id : null, assigned_person_id: value[0] === 'p' ? id : null };
}

// Renvoie null si vide, undefined si ce n'est pas un nombre.
function parseQuantity(text) {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return n >= 0 && n < 1e6 ? n : undefined;
}
const BAD_QUANTITY = 'La quantité doit être un nombre, par exemple 1,5.';

function makeFields(prefix) {
  const field = (tag, key, label, props = {}) => h(tag, { 'aria-label': label, 'data-focus': `${prefix}-${key}`, autocomplete: 'off', ...props });
  return {
    name: field('input', 'name', 'Article', { maxLength: 120, enterKeyHint: 'done' }),
    qty: field('input', 'qty', 'Quantité', { inputMode: 'decimal', placeholder: 'Quantité', enterKeyHint: 'done' }),
    unit: field('select', 'unit', 'Unité'),
    aisle: field('select', 'aisle', 'Rayon'),
    assign: field('select', 'assign', 'Qui s’en occupe ?'),
  };
}

// ---------- Courses : ajout direct ----------
function makeAddBar() {
  const f = makeFields('add');
  f.name.placeholder = 'Ajouter un article…';
  let aisleChosen = false;
  const details = h('div', { className: 'fields', hidden: true }, f.qty, f.unit, f.aisle, f.assign);
  const reset = () => {
    f.name.value = ''; f.qty.value = ''; f.unit.value = '';
    aisleChosen = false; details.hidden = true;
  };
  f.name.addEventListener('input', () => {
    details.hidden = !f.name.value.trim();
    if (!aisleChosen) f.aisle.value = guessAisle(f.name.value);
  });
  f.aisle.addEventListener('change', () => { aisleChosen = true; });
  setOptions(f.unit, unitOptions(), '');
  setOptions(f.aisle, aisleOptions(), 'Autre');

  const form = h('form', {
    className: 'addbar', noValidate: true,
    async onsubmit(e) {
      e.preventDefault();
      const name = f.name.value.trim();
      const quantity = parseQuantity(f.qty.value);
      if (!name) return f.name.focus();
      if (quantity === undefined) { toast(BAD_QUANTITY); return f.qty.focus(); }
      const typed = { qty: f.qty.value, unit: f.unit.value, aisle: f.aisle.value };
      const row = { id: crypto.randomUUID(), name, quantity, unit: typed.unit || null, aisle: typed.aisle, ...assignColumns(f.assign.value), added_by: me().id };
      // Le champ se vide tout de suite : on peut enchaîner sans attendre.
      reset();
      f.name.focus();
      try {
        if (!navigator.onLine) throw new TypeError('hors ligne');
        putItem(await ask(db.from('shopping_items').insert(row).select().single()));
        render();
        toast(`${name} : ajouté`);
      } catch (err) {
        if (networkError(err)) {
          putItem(localItem(row));
          queue({ kind: 'insert', id: row.id, row });
          render();
          return toast(`${name} : ajouté, envoi au retour du réseau`);
        }
        if (!f.name.value) { // on rend la saisie pour pouvoir réessayer
          f.name.value = name; f.qty.value = typed.qty; f.unit.value = typed.unit; f.aisle.value = typed.aisle;
          aisleChosen = true; details.hidden = false;
        }
        failed(err);
      }
    },
  }, h('div', { className: 'addline' }, f.name, h('button', { className: 'btn primary', 'aria-label': 'Ajouter' }, '+')), details);
  const refreshAssign = () => {
    if (document.activeElement === f.assign) return;
    const known = [...state.families.map((x) => `f:${x.id}`), ...state.people.map((x) => `p:${x.id}`)];
    setOptions(f.assign, assignOptions(), known.includes(f.assign.value) ? f.assign.value : '');
  };
  return { form, refreshAssign };
}

// ---------- Courses : modification sur place ----------
// Pendant la modification, l'article garde sa place dans la liste (nom, rayon, coché mémorisés ici).
let editor = null;

function openEditor(item) {
  closeEditor();
  const f = makeFields('edit');
  const check = h('input', { type: 'checkbox', onchange: () => toggle(current()) });
  const info = h('p', { className: 'small muted' });
  const id = item.id;
  const current = () => state.items.find((i) => i.id === id);
  const save = (change) => { const i = current(); if (i) patch(i, change); };

  f.name.addEventListener('change', () => {
    const name = f.name.value.trim();
    if (name) save({ name }); else f.name.value = current()?.name ?? '';
  });
  f.qty.addEventListener('change', () => {
    const quantity = parseQuantity(f.qty.value);
    if (quantity === undefined) { toast(BAD_QUANTITY); f.qty.value = quantityInput(current()); } else save({ quantity });
  });
  f.unit.addEventListener('change', () => save({ unit: f.unit.value || null }));
  f.aisle.addEventListener('change', () => save({ aisle: f.aisle.value }));
  f.assign.addEventListener('change', () => save(assignColumns(f.assign.value)));

  const el = h('li', {
    className: 'editing',
    onkeydown(e) {
      if (e.key === 'Escape' || (e.key === 'Enter' && e.target.tagName === 'INPUT')) { e.preventDefault(); closeEditor(); render(); }
    },
  }, h('label', { className: 'check' }, check),
  h('div', { className: 'editbox' }, f.name, h('div', { className: 'fields' }, f.qty, f.unit, f.aisle, f.assign), info,
    h('div', { className: 'row' },
      h('button', { className: 'link danger', onclick: () => remove(current()) }, 'Supprimer'),
      h('button', { className: 'link', onclick() { closeEditor(); render(); } }, 'Replier'))));

  editor = {
    id, el, name: item.name, aisle: item.aisle, done: item.done,
    // Affiche les changements faits ailleurs, sans toucher au champ en cours de saisie.
    fill(i) {
      const idle = (x) => document.activeElement !== x;
      check.checked = i.done;
      check.setAttribute('aria-label', `${i.name} acheté`);
      info.textContent = itemInfo(i);
      if (idle(f.name)) f.name.value = i.name;
      if (idle(f.qty)) f.qty.value = quantityInput(i);
      if (idle(f.unit)) setOptions(f.unit, unitOptions(), i.unit ?? '');
      if (idle(f.aisle)) setOptions(f.aisle, aisleOptions(), i.aisle);
      if (idle(f.assign)) setOptions(f.assign, assignOptions(), assignValue(i));
    },
  };
  render();
}

function closeEditor() {
  if (!editor) return;
  // Quitter le champ en cours déclenche son enregistrement.
  if (editor.el.contains(document.activeElement)) document.activeElement.blur();
  editor = null;
}

// Toucher ailleurs referme l'article, une fois l'action du clic terminée.
let editorAtClick = null;
document.addEventListener('click', () => { editorAtClick = editor; }, true);
document.addEventListener('click', (e) => {
  const opened = editorAtClick;
  if (opened && !opened.el.contains(e.target)) {
    setTimeout(() => { if (editor === opened) { closeEditor(); render(); } });
  }
});

// ---------- Courses : liste ----------
function matches(item, filter) {
  const my = me();
  if (filter === 'family') return item.assigned_family_id === my.family_id || person(item.assigned_person_id)?.family_id === my.family_id;
  if (filter === 'me') return item.assigned_person_id === my.id;
  if (filter === 'none') return !item.assigned_family_id && !item.assigned_person_id;
  if (filter === 'todo') return !item.done;
  return true;
}

const quantityInput = (item) => (item?.quantity == null ? '' : String(item.quantity).replace('.', ','));
function unitLabel({ quantity, unit }) {
  return `${unit ?? ''}${unit && quantity >= 2 && UNITS.includes(unit) && !NO_PLURAL.includes(unit) ? 's' : ''}`;
}
function quantityText({ quantity, unit }) {
  if (quantity == null) return '';
  const n = Number(quantity).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  if (!unit) return `× ${n}`;
  return `${n} ${unitLabel({ quantity, unit })}`;
}
const dishNames = (item) => state.links.filter((l) => l.item_id === item.id)
  .map((l) => state.dishes.find((d) => d.id === l.dish_id)?.name).filter(Boolean).sort().join(', ');
const itemInfo = (item) => [
  dishNames(item) && `🍲 ${dishNames(item)}`,
  person(item.added_by) && `Ajouté par ${person(item.added_by).name}`,
  item.done && person(item.done_by) && `Coché par ${person(item.done_by).name}`,
].filter(Boolean).join(' · ');

// Une ligne n'est recréée que si son contenu a changé.
function itemRow(item) {
  const who = person(item.assigned_person_id)?.name ?? teamName(family(item.assigned_family_id));
  const info = itemInfo(item);
  const content = JSON.stringify([item, who, info]);
  const kept = shop.rows.get(item.id);
  if (kept?.content === content) return kept.el;
  const el = h('li', { className: item.done ? 'done' : '' },
    h('label', { className: 'check' }, h('input', {
      type: 'checkbox', checked: item.done, 'aria-label': `${item.name} acheté`,
      'data-focus': `check-${item.id}`, onchange: () => toggle(item),
    })),
    h('button', { className: 'item', 'aria-expanded': 'false', 'data-focus': `item-${item.id}`, onclick: () => openEditor(item) },
      h('span', { className: 'name' }, item.name), ' ', h('span', { className: 'qty' }, quantityText(item)),
      h('span', { className: 'meta' }, who ? h('span', { className: 'tag' }, `Pour ${who}`) : 'Non attribué'),
      info && h('span', { className: 'meta' }, info)));
  shop.rows.set(item.id, { content, el });
  return el;
}

// Met à jour les enfants sans déplacer ceux qui restent, pour ne pas fermer le clavier.
function sync(parent, nodes) {
  for (const n of [...parent.childNodes]) if (!nodes.includes(n)) n.remove();
  nodes.forEach((n, i) => { if (parent.childNodes[i] !== n) parent.insertBefore(n, parent.childNodes[i] ?? null); });
}

let shop = null;
function renderShopping() {
  shop ??= {
    bar: makeAddBar(), sections: new Map(),
    count: h('p', { className: 'muted' }), list: h('div'), fact: h('div'),
    chips: h('div', { className: 'chips', role: 'group', 'aria-label': 'Filtrer la liste' }, FILTERS.map(([id, label]) =>
      h('button', { className: 'chip', 'data-focus': `filter-${id}`, onclick() { state.filter = id; render(); } }, label))),
    rows: new Map(), shownFact: null,
    exportButton: h('button', { className: 'link export', 'data-focus': 'export', onclick: exportList }, '📋 Copier la liste en texte'),
  };
  if (!shop.list.isConnected) {
    $('app').replaceChildren(pageTitle('courses', 'Courses'), tip('courses'), shop.count, shop.bar.form, shop.chips, shop.exportButton, shop.list, shop.fact);
  }
  shop.bar.refreshAssign();

  const left = state.items.filter((i) => !i.done).length;
  shop.count.textContent = left ? `${left} article${left > 1 ? 's' : ''} à acheter` : 'Rien à acheter pour l’instant';
  FILTERS.forEach(([id], i) => shop.chips.children[i].setAttribute('aria-pressed', String(state.filter === id)));

  const edited = editor && state.items.find((i) => i.id === editor.id);
  if (editor && !edited) { editor = null; toast('Cet article vient d’être supprimé.'); }
  if (edited) editor.fill(edited);

  // « place » : où ranger l'article ; figé tant qu'il est ouvert.
  const rows = state.items.filter((i) => i === edited || matches(i, state.filter))
    .map((item) => ({ item, place: item === edited ? editor : item }))
    .sort((a, b) => byName(a.place, b.place));
  const rank = (a) => (AISLES.includes(a) ? AISLES.indexOf(a) : AISLES.length - 1.5);
  const todo = rows.filter((r) => !r.place.done);
  const done = rows.filter((r) => r.place.done);
  const aisles = [...new Set(todo.map((r) => r.place.aisle))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'fr'));

  const section = (key, title, list) => {
    if (!shop.sections.has(key)) {
      const s = { title: h('h2'), ul: h('ul', { className: 'items' }) };
      s.el = h('section', {}, s.title, s.ul);
      shop.sections.set(key, s);
    }
    const s = shop.sections.get(key);
    s.title.textContent = title;
    sync(s.ul, list.map((r) => (r.item === edited ? editor.el : itemRow(r.item))));
    return s.el;
  };
  const nodes = aisles.map((a) => section(`rayon:${a}`, a, todo.filter((r) => r.place.aisle === a)));
  if (done.length) nodes.push(section('done', `Déjà pris (${done.length})`, done));
  if (!rows.length) {
    nodes.push(h('p', { className: 'card center muted empty' },
      state.items.length ? 'Aucun article avec ce filtre.' : 'Liste vide. Le frigo ne va pas se remplir tout seul.'));
  }
  sync(shop.list, nodes);
  if (shop.shownFact !== state.fact) {
    shop.shownFact = state.fact;
    shop.fact.replaceChildren(viewFact());
  }
}

// Liste à coller dans une messagerie : ce qui reste à acheter, avec le filtre choisi, rangé par rayon.
function shoppingText() {
  const items = state.items.filter((i) => !i.done && matches(i, state.filter)).sort(byName);
  const filter = FILTERS.find(([id]) => id === state.filter)[1];
  const rank = (a) => (AISLES.includes(a) ? AISLES.indexOf(a) : AISLES.length - 1.5);
  const aisles = [...new Set(items.map((i) => i.aisle))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'fr'));
  const line = (i) => {
    const who = person(i.assigned_person_id)?.name ?? teamName(family(i.assigned_family_id));
    return `- ${i.name}${i.quantity != null ? ` : ${quantityText(i)}` : ''}${who ? ` (${who})` : ''}`;
  };
  const title = `🛒 Courses du réveillon${state.filter === 'all' || state.filter === 'todo' ? '' : ` · ${filter}`}`;
  if (!items.length) return null;
  return [`${title} : ${items.length} article${items.length > 1 ? 's' : ''} à acheter`,
    ...aisles.map((a) => `\n${a}\n${items.filter((i) => i.aisle === a).map(line).join('\n')}`)].join('\n');
}
async function exportList() {
  const text = shoppingText();
  if (!text) return toast('Rien à acheter avec ce filtre.');
  try {
    await navigator.clipboard.writeText(text);
    toast('Liste copiée : colle-la dans ta messagerie.');
  } catch {
    // Copie refusée par le navigateur : on propose le partage du téléphone.
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else toast('Copie impossible sur ce navigateur.');
  }
}

// Enregistre un changement : affiché tout de suite, annulé si l'envoi échoue.
async function patch(item, change) {
  putItem({ ...item, ...change });
  render();
  if (!navigator.onLine || waiting(item.id)) return queue({ kind: 'update', id: item.id, change });
  try {
    const row = await ask(db.from('shopping_items').update(change).eq('id', item.id).select().maybeSingle());
    if (row) putItem(row); else { dropItem(item.id); toast('Cet article vient d’être supprimé.'); }
  } catch (error) {
    if (networkError(error)) return queue({ kind: 'update', id: item.id, change });
    const now = state.items.find((x) => x.id === item.id);
    if (now && now.updated_at === item.updated_at) {
      putItem({ ...now, ...Object.fromEntries(Object.keys(change).map((k) => [k, item[k]])) });
    }
    failed(error);
  }
  render();
}
const toggle = (item) => patch(item, { done: !item.done, done_by: item.done ? null : me().id });

async function remove(item) {
  editor = null;
  if (!item) return render();
  const links = state.links.filter((l) => l.item_id === item.id);
  dropItem(item.id);
  render();
  const later = () => { queue({ kind: 'delete', id: item.id }); toast(`${item.name} : supprimé`); };
  if (!navigator.onLine || waiting(item.id)) return later();
  try {
    await ask(db.from('shopping_items').delete().eq('id', item.id));
    toast(`${item.name} : supprimé`, ['Annuler', async () => {
      try {
        putItem(await ask(db.from('shopping_items').insert(item).select().single()));
        if (links.length) (await ask(db.from('shopping_item_dishes').upsert(links).select())).forEach(putLink);
        render();
      } catch (error) { failed(error); }
    }]);
  } catch (error) {
    if (networkError(error)) return later();
    putItem(item);
    render();
    failed(error);
  }
}

// ---------- Plats et menus ----------
const CATEGORIES = ['apéro', 'entrée', 'plat', 'dessert', 'boisson', 'autre'];
const SLOTS = ['petit-déjeuner', 'brunch', 'déjeuner', 'apéro', 'dîner', 'réveillon'];
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const dayName = (date, options = { weekday: 'long', day: 'numeric', month: 'long' }) =>
  capital(new Date(`${date}T12:00`).toLocaleDateString('fr-FR', options).replace(/(^|\s)1(?=\s|$)/, '$11er'));
const sortedMeals = () => [...state.meals].sort((a, b) => a.date.localeCompare(b.date) || SLOTS.indexOf(a.slot) - SLOTS.indexOf(b.slot));
const mealName = (m) => m.label || capital(m.slot);
const byCategory = (a, b) => CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) || byName(a, b);

function putDish(row) {
  const i = state.dishes.findIndex((d) => d.id === row.id);
  if (i < 0) state.dishes.push(row); else state.dishes[i] = row;
}
function dropDish(id) { state.dishes = state.dishes.filter((d) => d.id !== id); }

const categoryOptions = () => CATEGORIES.map((c) => option(c, capital(c)));
const mealOptions = () => [option('', 'Repas : à voir'), ...sortedMeals().map((m) =>
  option(m.id, `${dayName(m.date, { weekday: 'short', day: 'numeric' })} · ${mealName(m)}`))];
const cookOptions = () => [option('', 'Cuisine : à voir'), ...state.families.map((f) => option(f.id, teamName(f)))];

async function addDish(row) {
  putDish(await ask(db.from('dishes').insert({ ...row, created_by: me().id }).select().single()));
  render();
  toast(`${row.name} : ajouté`);
}

async function patchDish(dish, change) {
  putDish({ ...dish, ...change });
  render();
  try {
    const row = await ask(db.from('dishes').update(change).eq('id', dish.id).select().maybeSingle());
    if (row) putDish(row); else { dropDish(dish.id); toast('Ce plat vient d’être supprimé.'); }
  } catch (error) {
    const now = state.dishes.find((d) => d.id === dish.id);
    if (now) putDish({ ...now, ...Object.fromEntries(Object.keys(change).map((k) => [k, dish[k]])) });
    failed(error);
  }
  render();
}

async function removeDish(dish) {
  editor = null;
  if (!dish) return render();
  const ingredients = ingredientsOf(dish.id);
  const links = state.links.filter((l) => l.dish_id === dish.id);
  dropDish(dish.id);
  render();
  try {
    await ask(db.from('dishes').delete().eq('id', dish.id));
    toast(`${dish.name} : supprimé`, ['Annuler', async () => {
      try {
        putDish(await ask(db.from('dishes').insert(dish).select().single()));
        if (ingredients.length) (await ask(db.from('dish_ingredients').upsert(ingredients).select())).forEach(putIngredient);
        const kept = links.filter((l) => state.items.some((i) => i.id === l.item_id));
        if (kept.length) (await ask(db.from('shopping_item_dishes').upsert(kept).select())).forEach(putLink);
        render();
      } catch (error) { failed(error); }
    }]);
  } catch (error) {
    putDish(dish);
    render();
    failed(error);
  }
}

// Formulaire d'ajout d'une ligne. « extra » : champs montrés dès qu'on écrit un nom.
function dishForm(key, placeholder, extra, values) {
  const name = h('input', { 'aria-label': placeholder, placeholder, 'data-focus': `dish-${key}`, maxLength: 120, autocomplete: 'off', enterKeyHint: 'done' });
  const details = extra.length ? h('div', { className: 'fields', hidden: true }, extra) : null;
  const ideas = h('div', { className: 'ideas', hidden: true });
  const showIdeas = () => {
    const text = name.value.trim();
    if (details) details.hidden = !text;
    const found = searchRecipes(text).slice(0, 4);
    ideas.hidden = text.length < 2;
    ideas.replaceChildren(h('p', { className: 'small muted' }, found.length
      ? 'Recettes avec ingrédients. Touche pour ajouter :' : 'Pas de recette à ce nom : touche + puis saisis les ingrédients.'),
    ...found.map((r) => recipeButton(r, () => {
      const { category, ...place } = values();
      name.value = '';
      showIdeas();
      createFromRecipe(r, place);
    })));
  };
  name.addEventListener('input', showIdeas);
  return h('form', {
    noValidate: true,
    async onsubmit(e) {
      e.preventDefault();
      const text = name.value.trim();
      if (!text) return name.focus();
      const row = { name: text, ...values() };
      name.value = '';
      showIdeas();
      name.focus();
      try { await addDish(row); } catch (error) {
        if (!name.value) { name.value = text; showIdeas(); }
        failed(error);
      }
    },
  }, h('div', { className: 'addline' }, name, h('button', { className: 'btn primary', 'aria-label': 'Ajouter le plat' }, '+')), details ?? '', ideas);
}

// Lien de recette : seuls http et https sont acceptés.
function cleanUrl(text) {
  const t = text.trim();
  if (!t) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`);
    return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url.href : undefined;
  } catch { return undefined; }
}

function openDish(dish) {
  closeEditor();
  const id = dish.id;
  const current = () => state.dishes.find((d) => d.id === id);
  const save = (change) => { const d = current(); if (d) patchDish(d, change); };
  const field = (tag, key, label, props = {}) => h(tag, { 'aria-label': label, placeholder: label, 'data-focus': `dish-edit-${key}`, autocomplete: 'off', ...props });
  const f = {
    name: field('input', 'name', 'Nom du plat', { maxLength: 120, enterKeyHint: 'done' }),
    category: h('select', { 'aria-label': 'Type de plat', 'data-focus': 'dish-edit-category' }),
    meal: h('select', { 'aria-label': 'Repas', 'data-focus': 'dish-edit-meal' }),
    cook: h('select', { 'aria-label': 'Qui cuisine ?', 'data-focus': 'dish-edit-cook' }),
    audience: h('select', { 'aria-label': 'Pour qui ?', 'data-focus': 'dish-edit-audience' }),
    tags: field('input', 'tags', 'Étiquettes : sans gluten, noix…', { enterKeyHint: 'done' }),
    url: field('input', 'url', 'Lien de la recette', { inputMode: 'url', autocapitalize: 'none', enterKeyHint: 'done' }),
    text: field('textarea', 'text', 'Recette ou notes', { rows: 6 }),
  };
  const info = h('p', { className: 'small muted' });
  const ingredients = ingredientSection(current);
  f.name.addEventListener('change', () => {
    const name = f.name.value.trim();
    if (name) save({ name }); else f.name.value = current()?.name ?? '';
  });
  f.category.addEventListener('change', () => save({ category: f.category.value }));
  f.meal.addEventListener('change', () => save({ meal_id: f.meal.value || null }));
  f.cook.addEventListener('change', () => save({ cook_family_id: f.cook.value || null }));
  f.audience.addEventListener('change', () => setAudience(current(), f.audience.value));
  // La colonne « audience » n'existe qu'après le script sql/06_pour_qui.sql.
  f.audience.hidden = !('audience' in dish);
  f.tags.addEventListener('change', () => save({ tags: [...new Set(f.tags.value.split(',').map((t) => t.trim()).filter(Boolean))] }));
  f.text.addEventListener('change', () => save({ recipe_text: f.text.value.trim() || null }));
  f.url.addEventListener('change', () => {
    const url = cleanUrl(f.url.value);
    if (url === undefined) { toast('Ce lien n’a pas l’air valide.'); f.url.value = current()?.recipe_url ?? ''; } else save({ recipe_url: url });
  });

  const el = h('li', {
    className: 'editing',
    onkeydown(e) {
      if (e.key === 'Escape' || (e.key === 'Enter' && e.target.tagName === 'INPUT')) { e.preventDefault(); closeEditor(); render(); }
    },
  }, h('div', { className: 'editbox wide' }, f.name,
    h('div', { className: 'fields' }, f.category, f.meal, f.cook, f.audience, f.tags), ingredients.el, h('h3', {}, 'Recette'), f.text, f.url, info,
    h('div', { className: 'row' },
      h('button', { className: 'link danger', onclick: () => removeDish(current()) }, 'Supprimer'),
      h('button', { className: 'link', onclick() { closeEditor(); render(); } }, 'Replier'))));
  editor = {
    id, el, name: dish.name, category: dish.category, meal_id: dish.meal_id,
    fill(d) {
      const idle = (x) => document.activeElement !== x;
      ingredients.fill(d);
      if (idle(f.name)) f.name.value = d.name;
      if (idle(f.category)) setOptions(f.category, categoryOptions(), d.category);
      if (idle(f.meal)) setOptions(f.meal, mealOptions(), d.meal_id ?? '');
      if (idle(f.cook)) setOptions(f.cook, cookOptions(), d.cook_family_id ?? '');
      if (idle(f.audience)) setOptions(f.audience, AUDIENCES.map(([v, t]) => option(v, t)), d.audience ?? 'tous');
      if (idle(f.tags)) f.tags.value = d.tags.join(', ');
      if (idle(f.url)) f.url.value = d.recipe_url ?? '';
      if (idle(f.text)) f.text.value = d.recipe_text ?? '';
      info.textContent = person(d.created_by) ? `Proposé par ${person(d.created_by).name}` : '';
    },
  };
  render();
}

// Lignes gardées d'un affichage à l'autre, comme pour les courses.
const dishRows = new Map();
function dishRow(dish, view) {
  const meal = state.meals.find((m) => m.id === dish.meal_id);
  const place = meal ? `${dayName(meal.date, { weekday: 'long' })} · ${mealName(meal)}` : 'À placer';
  const meta = [view === 'menus' ? capital(dish.category) : place,
    { adultes: '🍷 Adultes', enfants: '🧒 Enfants' }[dish.audience],
    family(dish.cook_family_id) && `Cuisine : ${teamName(family(dish.cook_family_id))}`,
    ingredientsOf(dish.id).length ? `${ingredientsOf(dish.id).length} ingrédients` : 'ingrédients à compléter'].filter(Boolean).join(' · ');
  const toPlace = view === 'menus' && !dish.meal_id;
  const content = JSON.stringify([dish, meta, toPlace && sortedMeals()]);
  const kept = dishRows.get(`${view}:${dish.id}`);
  if (kept?.content === content) return kept.el;
  const select = toPlace && h('select', {
    className: 'place', 'aria-label': `Repas pour ${dish.name}`, 'data-focus': `place-${dish.id}`,
    onchange: (e) => patchDish(dish, { meal_id: e.target.value || null }),
  }, mealOptions());
  const el = h('li', { className: 'dish' },
    h('button', { className: 'item', 'aria-expanded': 'false', 'data-focus': `dish-row-${dish.id}`, onclick: () => openDish(dish) },
      h('span', { className: 'name' }, dish.name), h('span', { className: 'meta' }, meta),
      dish.tags.length > 0 && h('span', { className: 'meta tag' }, dish.tags.join(' · '))),
    dish.recipe_url && /^https?:/.test(dish.recipe_url) && h('a', {
      className: 'recipe-link', href: dish.recipe_url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Recette : ${dish.name}`,
    }, '🔗'),
    select);
  dishRows.set(`${view}:${dish.id}`, { content, el });
  return el;
}

// Renvoie les plats avec leur « place », figée pour celui qui est ouvert.
function placedDishes(view) {
  const edited = editor && state.dishes.find((d) => d.id === editor.id);
  if (editor && !edited) { editor = null; toast('Ce plat vient d’être supprimé.'); }
  if (edited) editor.fill(edited);
  return state.dishes.map((dish) => ({ place: dish === edited ? editor : dish, el: () => (dish === edited ? editor.el : dishRow(dish, view)) }))
    .sort((a, b) => byCategory(a.place, b.place));
}

let dishView = null;
function renderDishes() {
  if (!dishView) {
    const category = h('select', { 'aria-label': 'Type de plat' }, categoryOptions());
    category.value = 'plat';
    const meal = h('select', { 'aria-label': 'Repas' });
    const cook = h('select', { 'aria-label': 'Qui cuisine ?' });
    const form = dishForm('new', 'Proposer un plat…', [category, meal, cook], () => (
      { category: category.value, meal_id: meal.value || null, cook_family_id: cook.value || null }));
    form.className = 'addbar';
    dishView = { form, meal, cook, list: h('div'), sections: new Map() };
  }
  const v = dishView;
  if (!v.list.isConnected) {
    if (!v.catalog && state.recipes.length) v.catalog = recipeCatalog();
    $('app').replaceChildren(pageTitle('plats', 'Plats'), tip('plats'), v.form, v.list, v.catalog ?? '');
  }
  if (document.activeElement !== v.meal) setOptions(v.meal, mealOptions(), state.meals.some((m) => m.id === v.meal.value) ? v.meal.value : '');
  if (document.activeElement !== v.cook) setOptions(v.cook, cookOptions(), family(v.cook.value) ? v.cook.value : '');
  const rows = placedDishes('plats');
  const nodes = CATEGORIES.filter((c) => rows.some((r) => r.place.category === c)).map((c) => {
    if (!v.sections.has(c)) {
      const ul = h('ul', { className: 'items' });
      v.sections.set(c, { ul, el: h('section', {}, h('h2', {}, { plat: 'Plats', autre: 'Autres' }[c] ?? `${capital(c)}s`), ul) });
    }
    const s = v.sections.get(c);
    sync(s.ul, rows.filter((r) => r.place.category === c).map((r) => r.el()));
    return s.el;
  });
  if (!rows.length) nodes.push(h('p', { className: 'card center muted empty' }, 'Aucun plat pour l’instant. Qui ouvre le bal ?'));
  sync(v.list, nodes);
}

const SLOT_CATEGORY = { apéro: 'apéro' };
const menuView = { list: h('div'), days: new Map(), meals: new Map(), waiting: null, editor: null };
const MEAL_SLOTS = ['petit-déjeuner', 'déjeuner', 'apéro', 'dîner'];
const holidayDates = () => [...new Set(['2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', ...state.meals.map((m) => m.date)])].sort();

// Ajouter, renommer ou retirer un repas. Les plats d'un repas retiré reviennent « à placer ».
function mealEditor() {
  const v = menuView;
  if (!v.editor) {
    v.editor = { body: h('div', { className: 'stack' }) };
    v.editor.el = h('details', { className: 'card meal-editor' }, h('summary', {}, '✏️ Modifier les repas'), v.editor.body);
  }
  if (v.editor.el.contains(document.activeElement) && document.activeElement !== v.editor.el.firstChild) return v.editor.el;
  const date = h('select', { 'aria-label': 'Jour du repas' });
  setOptions(date, holidayDates().map((d) => option(d, dayName(d, { weekday: 'long', day: 'numeric', month: 'short' }))), holidayDates()[0]);
  const slot = h('select', { 'aria-label': 'Repas' });
  setOptions(slot, MEAL_SLOTS.map((x) => option(x, capital(x))), 'dîner');
  const label = h('input', { placeholder: 'Nom (facultatif)', maxLength: 60, autocomplete: 'off', 'aria-label': 'Nom du repas' });
  v.editor.body.replaceChildren(
    h('p', { className: 'small muted' }, 'Renomme un repas (par exemple « Dîner du réveillon »), retire-le, ou ajoute-en un.'),
    ...sortedMeals().map((m) => h('div', { className: 'meal-line' },
      h('span', { className: 'small' }, dayName(m.date, { weekday: 'short', day: 'numeric', month: 'short' })),
      h('input', {
        className: 'meal-label', value: m.label ?? '', placeholder: capital(m.slot), maxLength: 60, autocomplete: 'off',
        'aria-label': `Nom du repas : ${mealName(m)}, ${dayName(m.date)}`, enterKeyHint: 'done',
        onkeydown(e) { if (e.key === 'Enter') e.target.blur(); },
        onchange: (e) => renameMeal(m, e.target),
      }),
      h('button', { className: 'link danger', 'aria-label': `Retirer le repas : ${mealName(m)}, ${dayName(m.date)}`, onclick: () => removeMeal(m) }, '✕'))),
    h('form', {
      className: 'meal-add', noValidate: true,
      async onsubmit(e) {
        e.preventDefault();
        const row = { date: date.value, slot: slot.value, label: label.value.trim() || null };
        try {
          state.meals.push(await ask(db.from('meals').insert(row).select().single()));
          toast(`${row.label ?? capital(row.slot)} : repas ajouté`);
          render();
        } catch (error) { failed(error); }
      },
    }, h('strong', {}, 'Ajouter un repas'), h('div', { className: 'row' }, date, slot), label, h('button', { className: 'btn wide' }, 'Ajouter le repas')));
  return v.editor.el;
}
async function renameMeal(m, input) {
  const label = input.value.trim() || null;
  if (label === m.label) return;
  try {
    await ask(db.from('meals').update({ label }).eq('id', m.id));
    m.label = label;
    toast('Repas renommé');
    render();
  } catch (error) { input.value = m.label ?? ''; failed(error); }
}
async function removeMeal(m) {
  const dishes = state.dishes.filter((d) => d.meal_id === m.id);
  try {
    await ask(db.from('meals').delete().eq('id', m.id));
    state.meals = state.meals.filter((x) => x.id !== m.id);
    dishes.forEach((d) => putDish({ ...d, meal_id: null }));
    render();
    toast(`${mealName(m)} : repas retiré${dishes.length ? ', ses plats sont à placer' : ''}`, ['Annuler', async () => {
      try {
        state.meals.push(await ask(db.from('meals').insert(m).select().single()));
        for (const d of dishes) putDish(await ask(db.from('dishes').update({ meal_id: m.id }).eq('id', d.id).select().single()));
        render();
      } catch (error) { failed(error); }
    }]);
  } catch (error) { failed(error); }
}
function renderMenus() {
  const v = menuView;
  if (!v.list.isConnected) {
    $('app').replaceChildren(pageTitle('menus', 'Menus'), tip('menus'),
      h('p', { className: 'muted' }, 'Ajoute un plat dans un repas, ou touche un plat pour le changer de repas.'), v.list);
  }
  const rows = placedDishes('menus');
  const waiting = rows.filter((r) => !state.meals.some((m) => m.id === r.place.meal_id));
  v.waiting ??= (() => { const ul = h('ul', { className: 'items' }); return { ul, el: h('section', {}, h('h2', {}, 'À placer dans un repas'), ul) }; })();
  sync(v.waiting.ul, waiting.map((r) => r.el()));

  const dates = [...new Set(sortedMeals().map((m) => m.date))];
  const days = dates.map((date) => {
    if (!v.days.has(date)) v.days.set(date, h('section', {}));
    const cards = sortedMeals().filter((m) => m.date === date).map((m) => {
      if (!v.meals.has(m.id)) {
        const c = { title: h('h3'), ul: h('ul', { className: 'items plain' }) };
        c.el = h('div', { className: 'card meal' }, c.title, c.ul, dishForm(m.id, 'Ajouter un plat…', [], () => (
          { category: SLOT_CATEGORY[m.slot] ?? 'plat', meal_id: m.id })));
        v.meals.set(m.id, c);
      }
      const c = v.meals.get(m.id);
      c.title.textContent = mealName(m);
      const list = rows.filter((r) => r.place.meal_id === m.id).map((r) => r.el());
      c.ul.hidden = !list.length;
      sync(c.ul, list);
      return c.el;
    });
    const day = v.days.get(date);
    if (!day.firstChild) day.append(h('h2', { className: 'day' }, dayName(date)));
    sync(day, [day.firstChild, ...cards]);
    return day;
  });
  sync(v.list, [...(waiting.length ? [v.waiting.el] : []), ...days, mealEditor()]);
}

// ---------- Anecdotes ----------
// Tirage sans répétition : on ne recommence qu'une fois toutes les anecdotes vues.
function nextFact() {
  let seen = store.get('factsSeen', []);
  let pool = state.facts.filter((f) => !seen.includes(f.texte));
  if (!pool.length) {
    const last = seen.at(-1);
    seen = [];
    pool = state.facts.filter((f) => f.texte !== last);
  }
  state.fact = pool[Math.floor(Math.random() * pool.length)];
  store.set('factsSeen', [...seen, state.fact.texte]);
}
function viewFact() {
  const f = state.fact;
  return f && h('aside', { className: 'card fact', 'aria-label': 'Anecdote sur un jeu de société' },
    h('h2', {}, '🎲 Game fun fact!'), h('p', { className: 'fact-game' }, f.jeu), h('p', {}, f.texte),
    h('div', { className: 'row' },
      h('a', { className: 'small', href: f.source, target: '_blank', rel: 'noopener noreferrer' }, 'Source'),
      h('button', { className: 'link', 'data-focus': 'fact', onclick() { nextFact(); render(); } }, 'Une autre !')));
}

// ---------- Groupe ----------
function viewGroup() {
  return [
    pageTitle('groupe', 'Équipes'), tip('groupe'),
    h('div', { className: 'card row' }, h('span', {}, 'Tu es ', h('strong', {}, me().name)),
      h('button', { className: 'link', onclick() { store.set('personId', null); state.tab = 'courses'; render(); } }, 'Changer')),
    h('p', { className: 'muted small' }, 'Ton équipe, tu la renommes comme tu veux. Celles des autres, tu peux seulement les admirer.'),
    ...[...state.families, ...(gameOnly() ? [family(me().family_id)] : [])].sort((a, b) => (b.id === me().family_id) - (a.id === me().family_id)).map((f) => f.id !== me().family_id
      ? h('section', { className: 'card' },
        h('h2', { className: 'team-title' }, teamLabel(f)),
        h('p', {}, membersText(f)))
      : h('section', { className: 'card mine' },
      h('p', { className: 'small muted' }, 'Ton équipe'),
      totemsReady() && h('button', {
        className: 'totem-current', 'aria-expanded': String(state.openTotem === f.id),
        onclick() { state.openTotem = state.openTotem === f.id ? null : f.id; render(); },
      }, totemOf(f) ? [totemIcon(totemOf(f)), ' ', totemOf(f)[2]] : 'Choisir un animal-totem', h('span', { className: 'small' }, ' · changer')),
      state.openTotem === f.id && totemPicker(f.id, f.totem, async (id) => { if (await saveTotem(f, id)) { state.openTotem = null; render(); } }),
      h('input', {
        className: 'family-name', 'aria-label': `Nom de l’équipe : ${f.name}`, maxLength: 60, autocomplete: 'off',
        enterKeyHint: 'done', value: f.name,
        onkeydown(e) { if (e.key === 'Enter') e.target.blur(); },
        onchange: (e) => renameFamily(f, e.target),
      }),
      h('p', {}, membersText(f)))),
  ];
}
// Les enfants restent comptés pour les portions, mais n'apparaissent pas dans les équipes.
const membersText = (f) => state.allPeople.filter((p) => p.family_id === f.id && !p.is_child)
  .sort(byName).map((p) => p.name).join(', ');



// ---------- Assistance ----------
const FAQ = [
  ['Comment ajouter un plat avec ses ingrédients ?', 'Dans Plats, ou directement dans un repas des Menus, écris le nom du plat et touche la recette proposée. Les ingrédients sont déjà calculés pour tout le groupe ! Il ne te reste qu’à toucher « Ajouter aux courses ».'],
  ['Et si mon plat n’a pas de recette ici ?', 'Aucun souci, ajoute-le quand même ! Touche-le ensuite pour noter ses ingrédients à la main, et colle le lien de ta recette si tu en as un.'],
  ['Comment savoir qui achète quoi ?', 'Dans les Courses, touche un article et choisis une équipe ou une personne. Les filtres « Mon équipe » et « Moi » te montrent ensuite ce qui t’attend.'],
  ['On risque d’acheter deux fois la même chose ?', 'Normalement non ! Si deux plats demandent des oignons, ils sont regroupés sur une seule ligne, qui indique de quels plats ils viennent. Pense juste à cocher chaque article dès qu’il est dans ton panier.'],
  ['Combien de portions sont prévues ?', 'Assez pour nourrir tout le groupe, enfants compris (avec des parts plus petites pour eux). Dans un plat, « Pour qui ? » permet de le réserver aux adultes ou aux enfants, et les quantités suivent. Tu peux aussi changer le nombre de portions à la main.'],
  ['Les enfants mangent autre chose ce soir ?', 'Bonne idée ! Ajoute deux plats au même repas, puis touche chacun d’eux et règle « Pour qui ? » sur les adultes pour l’un et sur les enfants pour l’autre. Les quantités et les courses se recalculent toutes seules.'],
  ['Oups, ce n’est pas mon prénom !', 'Pas de panique : va dans l’onglet Équipes et touche « Changer » à côté de ton prénom.'],
  ['Et sans réseau, au supermarché ?', 'Les Courses continuent de marcher sans réseau ! Tu peux ajouter, cocher, modifier ou supprimer des articles. Un bandeau rouge compte ce qui attend d’être envoyé, et tout part dès que le réseau revient. Garde simplement la page ouverte. Les plats et les menus, en revanche, ont besoin d’internet.'],
  ['Comment marche Calzone mania ?', 'Touche le calzone pour en plier un, puis recrute des nonnas qui plient à ta place, même pendant que tu dors ! Ton score s’ajoute à celui de ton équipe. Et si tu joues en solo, tes points comptent une fois et demie.'],
];
function viewHelp() {
  const t = state.ticket;
  return [
    pageTitle('aide', 'Assistance'),
    h('h2', {}, 'FAQ'),
    h('div', { className: 'faq' }, FAQ.map(([q, a]) => h('details', { className: 'card' }, h('summary', {}, q), h('p', {}, a)))),
    h('h2', {}, 'Besoin d’un coup de main ?'),
    h('div', { className: 'card' },
      h('p', {}, 'Un souci avec le site ? Une question existentielle sur les règles d’Unlock Orne ? Notre service d’assistance te répond en un temps record.'),
      !t && h('button', {
        className: 'btn primary wide',
        onclick() {
          state.ticket = { n: 1000 + Math.floor(Math.random() * 9000), answered: false };
          render();
          setTimeout(() => { if (state.ticket) { state.ticket.answered = true; render(); } }, 1400);
        },
      }, 'Ouvrir un ticket'),
      t && h('p', { className: 'small muted' }, `Ticket n° ${t.n} ${t.answered ? '· traité en 1,4 seconde' : ': envoi en cours…'}`),
      t?.answered && h('p', { className: 'answer', role: 'status' }, 'Bah demande directement à Nicolas, patate !'),
      t?.answered && h('button', { className: 'link', onclick() { state.ticket = null; render(); } }, 'Ouvrir un autre ticket')),
  ];
}

async function renameFamily(f, input) {
  const name = input.value.trim();
  if (f.id !== me().family_id) { input.value = f.name; return; }
  if (!name || name === f.name) { input.value = f.name; return; }
  try {
    await ask(db.from('families').update({ name }).eq('id', f.id));
    f.name = name;
    toast('Nom enregistré');
    await refresh();
  } catch (error) { input.value = f.name; failed(error); }
}

start();
