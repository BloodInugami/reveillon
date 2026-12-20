'use strict';

const AISLES = ['Fruits et légumes', 'Boulangerie', 'Frais', 'Épicerie salée', 'Épicerie sucrée',
  'Surgelés', 'Boissons', 'Hygiène et maison', 'Autre'];
const UNITS = ['g', 'kg', 'ml', 'cl', 'l', 'pièce', 'paquet', 'boîte', 'bouteille', 'sachet', 'botte'];
const NO_PLURAL = ['g', 'kg', 'ml', 'cl', 'l'];
const TABS = [['courses', '🛒', 'Courses'], ['plats', '🍲', 'Plats'], ['menus', '📅', 'Menus'], ['groupe', '👥', 'Groupe']];
const FILTERS = [['all', 'Tout'], ['family', 'Ma famille'], ['me', 'Moi'], ['none', 'Non attribué'], ['todo', 'Reste à acheter']];

const $ = (id) => document.getElementById(id);
const db = supabase.createClient(CONFIG.url, CONFIG.key);
const state = { families: [], people: [], items: [], tab: 'courses', filter: 'all', facts: [], fact: null };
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
  el.append(...children.flat().filter((c) => c != null && c !== false));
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
const person = (id) => state.people.find((p) => p.id === id);
const family = (id) => state.families.find((f) => f.id === id);
const me = () => state.people.find((p) => p.id === store.get('personId') && !p.is_child);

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
    if (!session) return showGate();
    const { data: member, error, status } = await db.rpc('is_member');
    if (status === 401 || status === 403) {
      await db.auth.signOut({ scope: 'local' });
      return showGate();
    }
    if (error) throw error;
    if (!member) return showGate();
    await enter();
  } catch (error) {
    console.error(error);
    $('app').replaceChildren(h('div', { className: 'card center' },
      h('h1', {}, 'Connexion impossible'),
      h('p', {}, 'Vérifie ton réseau, puis réessaie.'),
      h('button', { className: 'btn primary', onclick: start }, 'Réessayer')));
  }
}

function showGate() {
  const input = h('input', { id: 'code', required: true, autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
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
        if (await ask(db.rpc('join_group', { p_code: input.value }))) return await enter();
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
  $('app').replaceChildren(h('h1', {}, 'Bienvenue au réveillon 🎉'),
    h('p', { className: 'muted' }, 'Du 31 décembre au 3 janvier : les courses et les menus de tout le groupe.'), form);
  input.focus();
}

async function enter() {
  await load();
  subscribe();
  if (!state.facts.length) {
    try {
      state.facts = await (await fetch('funfacts.json')).json();
      nextFact();
    } catch (error) { console.error(error); }
  }
  render();
}

// ---------- Données et temps réel ----------
async function load() {
  const [families, people, items] = await Promise.all([
    ask(db.from('families').select('*').order('sort_order')),
    ask(db.from('people').select('*')),
    ask(db.from('shopping_items').select('*')),
  ]);
  Object.assign(state, { families, people, items });
}
async function refresh() {
  try { await load(); render(); } catch (error) { console.error(error); }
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
    .on('postgres_changes', { event: '*', schema: 'public', table: 'families' }, refresh)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'people' }, refresh)
    .subscribe((status) => {
      $('offline').hidden = status === 'SUBSCRIBED';
      if (status === 'SUBSCRIBED') refresh(); // rattrape ce qui a changé pendant une coupure
    });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  addEventListener('online', refresh);
}

// ---------- Affichage ----------
function render() {
  if (!me()) return showWho();
  const active = document.activeElement;
  // Ne pas effacer un nom de famille en cours de saisie.
  if (state.tab === 'groupe' && active?.matches('.family-name')) return;
  const focused = active?.dataset?.focus;
  $('tabs').hidden = false;
  // Créés une seule fois : redessiner un bouton pendant qu'on le touche ferait perdre le clic.
  if (!$('tabs').children.length) {
    $('tabs').append(...TABS.map(([id, icon, label]) => h('button', {
      'data-focus': `tab-${id}`,
      onclick() { closeEditor(); state.tab = id; render(); scrollTo(0, 0); },
    }, h('span', { 'aria-hidden': 'true' }, icon), label)));
  }
  TABS.forEach(([id], i) => {
    if (state.tab === id) $('tabs').children[i].setAttribute('aria-current', 'page');
    else $('tabs').children[i].removeAttribute('aria-current');
  });
  if (state.tab === 'courses') renderShopping();
  else $('app').replaceChildren(...(state.tab === 'groupe' ? viewGroup() : viewSoon()));
  if (focused && !document.activeElement?.dataset?.focus) {
    document.querySelector(`[data-focus="${focused}"]`)?.focus({ preventScroll: true });
  }
}

function showWho() {
  $('tabs').hidden = true;
  $('app').replaceChildren(h('h1', {}, 'Qui es-tu ?'),
    h('p', { className: 'muted' }, 'Ton choix est gardé sur ce téléphone. Tu pourras le changer dans l’onglet Groupe.'),
    h('div', { className: 'stack' }, state.people.filter((p) => !p.is_child).sort(byName).map((p) =>
      h('button', { className: 'btn', onclick() { store.set('personId', p.id); render(); scrollTo(0, 0); } }, p.name))));
}

function viewSoon() {
  const menus = state.tab === 'menus';
  return [h('h1', {}, menus ? 'Menus' : 'Plats'), h('div', { className: 'card center' },
    h('p', {}, h('strong', {}, 'Bientôt disponible')),
    h('p', { className: 'muted' }, menus ? 'Tu pourras y voir les repas, jour par jour.' : 'Tu pourras y proposer des plats et piocher des recettes.'))];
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
  h('optgroup', { label: 'Une famille' }, state.families.map((f) => option(`f:${f.id}`, f.name))),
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
      const row = { name, quantity, unit: typed.unit || null, aisle: typed.aisle, ...assignColumns(f.assign.value), added_by: me().id };
      // Le champ se vide tout de suite : on peut enchaîner sans attendre.
      reset();
      f.name.focus();
      try {
        putItem(await ask(db.from('shopping_items').insert(row).select().single()));
        render();
        toast(`${name} : ajouté`);
      } catch (err) {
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
function quantityText({ quantity, unit }) {
  if (quantity == null) return '';
  const n = Number(quantity).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  if (!unit) return `× ${n}`;
  return `${n} ${unit}${quantity >= 2 && UNITS.includes(unit) && !NO_PLURAL.includes(unit) ? 's' : ''}`;
}
const itemInfo = (item) => [
  person(item.added_by) && `Ajouté par ${person(item.added_by).name}`,
  item.done && person(item.done_by) && `Coché par ${person(item.done_by).name}`,
].filter(Boolean).join(' · ');

// Une ligne n'est recréée que si son contenu a changé.
function itemRow(item) {
  const who = person(item.assigned_person_id)?.name ?? family(item.assigned_family_id)?.name;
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
  };
  if (!shop.list.isConnected) {
    $('app').replaceChildren(h('h1', {}, 'Courses'), shop.count, shop.bar.form, shop.chips, shop.list, shop.fact);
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
      state.items.length ? 'Aucun article avec ce filtre.' : 'La liste est vide. Ajoute le premier article !'));
  }
  sync(shop.list, nodes);
  if (shop.shownFact !== state.fact) {
    shop.shownFact = state.fact;
    shop.fact.replaceChildren(viewFact());
  }
}

// Enregistre un changement : affiché tout de suite, annulé si l'envoi échoue.
async function patch(item, change) {
  putItem({ ...item, ...change });
  render();
  try {
    const row = await ask(db.from('shopping_items').update(change).eq('id', item.id).select().maybeSingle());
    if (row) putItem(row); else { dropItem(item.id); toast('Cet article vient d’être supprimé.'); }
  } catch (error) {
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
  dropItem(item.id);
  render();
  try {
    await ask(db.from('shopping_items').delete().eq('id', item.id));
    toast(`${item.name} : supprimé`, ['Annuler', async () => {
      try {
        putItem(await ask(db.from('shopping_items').insert(item).select().single()));
        render();
      } catch (error) { failed(error); }
    }]);
  } catch (error) {
    putItem(item);
    render();
    failed(error);
  }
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
    h('h2', {}, `🎲 ${f.jeu}`), h('p', {}, f.texte),
    h('div', { className: 'row' },
      h('a', { className: 'small', href: f.source, target: '_blank', rel: 'noopener noreferrer' }, 'Source'),
      h('button', { className: 'link', 'data-focus': 'fact', onclick() { nextFact(); render(); } }, 'Une autre !')));
}

// ---------- Groupe ----------
function viewGroup() {
  return [
    h('h1', {}, 'Groupe'),
    h('div', { className: 'card row' }, h('span', {}, 'Tu es ', h('strong', {}, me().name)),
      h('button', { className: 'link', onclick() { store.set('personId', null); state.tab = 'courses'; render(); } }, 'Changer')),
    h('p', { className: 'muted small' }, 'Touche un nom de famille pour le changer.'),
    ...state.families.map((f) => h('section', { className: 'card' },
      h('input', {
        className: 'family-name', 'aria-label': `Nom de la famille : ${f.name}`, maxLength: 60, autocomplete: 'off',
        enterKeyHint: 'done', value: f.name,
        onkeydown(e) { if (e.key === 'Enter') e.target.blur(); },
        onchange: (e) => renameFamily(f, e.target),
      }),
      h('p', {}, state.people.filter((p) => p.family_id === f.id)
        .sort((a, b) => a.is_child - b.is_child || byName(a, b))
        .map((p) => p.name + (p.is_child ? ' (enfant)' : '')).join(', ')))),
  ];
}

async function renameFamily(f, input) {
  const name = input.value.trim();
  if (!name || name === f.name) { input.value = f.name; return; }
  try {
    await ask(db.from('families').update({ name }).eq('id', f.id));
    f.name = name;
    toast('Nom enregistré');
    await refresh();
  } catch (error) { input.value = f.name; failed(error); }
}

start();
