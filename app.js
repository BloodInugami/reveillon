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
function toast(text) {
  // Une boîte de dialogue ouverte masque le reste de la page : on y place le message.
  ($('dialog').open ? $('dialog') : document.body).append($('toast'));
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 3500);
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
  const focused = document.activeElement?.dataset?.focus;
  $('tabs').hidden = false;
  $('tabs').replaceChildren(...TABS.map(([id, icon, label]) => h('button', {
    'aria-current': state.tab === id ? 'page' : null, 'data-focus': `tab-${id}`,
    onclick() { state.tab = id; render(); scrollTo(0, 0); },
  }, h('span', { 'aria-hidden': 'true' }, icon), label)));
  const views = { courses: viewShopping, groupe: viewGroup, plats: viewSoon, menus: viewSoon };
  $('app').replaceChildren(...views[state.tab]());
  if (focused) document.querySelector(`[data-focus="${focused}"]`)?.focus({ preventScroll: true });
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

// ---------- Courses ----------
function matches(item, filter) {
  const my = me();
  if (filter === 'family') return item.assigned_family_id === my.family_id || person(item.assigned_person_id)?.family_id === my.family_id;
  if (filter === 'me') return item.assigned_person_id === my.id;
  if (filter === 'none') return !item.assigned_family_id && !item.assigned_person_id;
  if (filter === 'todo') return !item.done;
  return true;
}

function quantityText({ quantity, unit }) {
  if (quantity == null) return '';
  const n = Number(quantity).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  if (!unit) return `× ${n}`;
  return `${n} ${unit}${quantity >= 2 && UNITS.includes(unit) && !NO_PLURAL.includes(unit) ? 's' : ''}`;
}

function itemRow(item) {
  const who = person(item.assigned_person_id)?.name ?? family(item.assigned_family_id)?.name;
  const meta = [
    person(item.added_by) && `Ajouté par ${person(item.added_by).name}`,
    item.done && person(item.done_by) && `Coché par ${person(item.done_by).name}`,
  ].filter(Boolean).join(' · ');
  return h('li', { className: item.done ? 'done' : '' },
    h('label', { className: 'check' }, h('input', {
      type: 'checkbox', checked: item.done, 'aria-label': `${item.name} acheté`,
      'data-focus': `check-${item.id}`, onchange: () => toggle(item),
    })),
    h('button', { className: 'item', 'data-focus': `item-${item.id}`, onclick: () => openItem(item) },
      h('span', { className: 'name' }, item.name), ' ', h('span', { className: 'qty' }, quantityText(item)),
      h('span', { className: 'meta' }, who ? h('span', { className: 'tag' }, `Pour ${who}`) : 'Non attribué'),
      meta && h('span', { className: 'meta' }, meta)));
}

function viewShopping() {
  const shown = state.items.filter((i) => matches(i, state.filter)).sort(byName);
  const todo = shown.filter((i) => !i.done);
  const done = shown.filter((i) => i.done);
  const rank = (a) => (AISLES.includes(a) ? AISLES.indexOf(a) : AISLES.length - 1.5);
  const aisles = [...new Set(todo.map((i) => i.aisle))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'fr'));
  const section = (title, list) => h('section', {}, h('h2', {}, title), h('ul', { className: 'items' }, list.map(itemRow)));
  const left = state.items.filter((i) => !i.done).length;
  return [
    h('h1', {}, 'Courses'),
    h('p', { className: 'muted' }, left ? `${left} article${left > 1 ? 's' : ''} à acheter` : 'Rien à acheter pour l’instant'),
    h('div', { className: 'chips', role: 'group', 'aria-label': 'Filtrer la liste' }, FILTERS.map(([id, label]) =>
      h('button', { className: 'chip', 'aria-pressed': String(state.filter === id), 'data-focus': `filter-${id}`,
        onclick() { state.filter = id; render(); } }, label))),
    ...aisles.map((a) => section(a, todo.filter((i) => i.aisle === a))),
    done.length > 0 && section(`Déjà pris (${done.length})`, done),
    !shown.length && h('p', { className: 'card center muted', style: 'margin-top:1rem' },
      state.items.length ? 'Aucun article avec ce filtre.' : 'La liste est vide. Ajoute le premier article !'),
    viewFact(),
    h('button', { className: 'fab', 'data-focus': 'add', onclick: () => openItem() }, '+ Ajouter'),
  ].filter(Boolean);
}

async function toggle(item) {
  const change = { done: !item.done, done_by: item.done ? null : me().id };
  putItem({ ...item, ...change });
  render();
  try {
    const row = await ask(db.from('shopping_items').update(change).eq('id', item.id).select().maybeSingle());
    if (row) putItem(row); else { dropItem(item.id); toast('Cet article vient d’être supprimé.'); }
  } catch (error) {
    const current = state.items.find((x) => x.id === item.id);
    if (current && current.updated_at === item.updated_at) putItem(item); // retour en arrière
    failed(error);
  }
  render();
}

function openItem(item) {
  const option = (value, label, selected) => h('option', { value, selected: value === selected }, label);
  const withCurrent = (list, value) => (value && !list.includes(value) ? [...list, value] : list);
  const assigned = item?.assigned_person_id ? `p:${item.assigned_person_id}` : item?.assigned_family_id ? `f:${item.assigned_family_id}` : '';
  const name = h('input', { id: 'f-name', required: true, maxLength: 120, autocomplete: 'off', value: item?.name ?? '' });
  const qty = h('input', { id: 'f-qty', inputMode: 'decimal', autocomplete: 'off', value: item?.quantity != null ? String(item.quantity).replace('.', ',') : '' });
  const unit = h('select', { id: 'f-unit' }, option('', 'Aucune', item?.unit ?? ''),
    withCurrent(UNITS, item?.unit).map((u) => option(u, u, item?.unit)));
  const aisle = h('select', { id: 'f-aisle' }, withCurrent(AISLES, item?.aisle).map((a) => option(a, a, item?.aisle ?? store.get('lastAisle', 'Autre'))));
  const assign = h('select', { id: 'f-assign' }, option('', 'Personne pour l’instant', assigned),
    h('optgroup', { label: 'Une famille' }, state.families.map((f) => option(`f:${f.id}`, f.name, assigned))),
    h('optgroup', { label: 'Une personne' }, state.people.filter((p) => !p.is_child).sort(byName).map((p) => option(`p:${p.id}`, p.name, assigned))));
  const error = h('p', { className: 'error', role: 'alert' });
  const busy = (on) => form.querySelectorAll('button').forEach((b) => { b.disabled = on; });

  async function save(e) {
    e.preventDefault();
    const again = e.submitter?.value === 'again';
    const text = qty.value.trim().replace(',', '.');
    const quantity = text === '' ? null : Number(text);
    if (!name.value.trim()) { error.textContent = 'Indique le nom de l’article.'; return name.focus(); }
    if (quantity !== null && !(quantity >= 0 && quantity < 1e6)) { error.textContent = 'La quantité doit être un nombre, par exemple 1,5.'; return qty.focus(); }
    error.textContent = '';
    const [kind, id] = assign.value.split(':');
    const row = {
      name: name.value.trim(), quantity, unit: unit.value || null, aisle: aisle.value,
      assigned_family_id: kind === 'f' ? id : null, assigned_person_id: kind === 'p' ? id : null,
    };
    busy(true);
    try {
      const table = db.from('shopping_items');
      const saved = await ask(item
        ? table.update(row).eq('id', item.id).select().maybeSingle()
        : table.insert({ ...row, added_by: me().id }).select().single());
      if (saved) putItem(saved); else dropItem(item.id);
      if (!item) store.set('lastAisle', row.aisle);
      render();
      if (again) {
        name.value = ''; qty.value = ''; unit.value = '';
        name.focus();
      } else $('dialog').close();
      toast(!saved ? 'Cet article vient d’être supprimé.' : item ? 'Article modifié' : `${saved.name} : ajouté`);
    } catch (err) { failed(err); }
    busy(false);
  }
  async function remove() {
    if (!confirm(`Supprimer « ${item.name} » de la liste ?`)) return;
    busy(true);
    try {
      await ask(db.from('shopping_items').delete().eq('id', item.id));
      dropItem(item.id);
      render();
      $('dialog').close();
      toast('Article supprimé');
    } catch (err) { failed(err); }
    busy(false);
  }
  const form = h('form', { onsubmit: save, noValidate: true },
    h('h2', { id: 'dialog-title' }, item ? 'Modifier l’article' : 'Ajouter un article'),
    h('label', { htmlFor: 'f-name' }, 'Article'), name,
    h('div', { className: 'cols' },
      h('div', {}, h('label', { htmlFor: 'f-qty' }, 'Quantité'), qty),
      h('div', {}, h('label', { htmlFor: 'f-unit' }, 'Unité'), unit)),
    h('label', { htmlFor: 'f-aisle' }, 'Rayon'), aisle,
    h('label', { htmlFor: 'f-assign' }, 'Qui s’en occupe ?'), assign, error,
    h('div', { className: 'stack' },
      h('button', { className: 'btn primary' }, item ? 'Enregistrer' : 'Ajouter'),
      !item && h('button', { className: 'btn', value: 'again' }, 'Ajouter, puis en saisir un autre'),
      item && h('button', { className: 'btn danger', type: 'button', onclick: remove }, 'Supprimer'),
      h('button', { className: 'btn', type: 'button', onclick: () => $('dialog').close() }, 'Annuler')));
  openDialog(form);
  if (!item) name.focus();
}

function openDialog(form) {
  $('dialog').setAttribute('aria-labelledby', 'dialog-title');
  $('dialog').replaceChildren(form);
  $('dialog').showModal();
}
// Avant la fermeture, le message revient dans la page pour rester visible.
$('dialog').addEventListener('close', () => document.body.append($('toast')));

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
    ...state.families.map((f) => h('section', { className: 'card' },
      h('div', { className: 'row' }, h('strong', {}, f.name),
        h('button', { className: 'link', 'aria-label': `Renommer ${f.name}`, 'data-focus': `family-${f.id}`, onclick: () => openFamily(f) }, 'Renommer')),
      h('p', {}, state.people.filter((p) => p.family_id === f.id)
        .sort((a, b) => a.is_child - b.is_child || byName(a, b))
        .map((p) => p.name + (p.is_child ? ' (enfant)' : '')).join(', ')))),
  ];
}

function openFamily(f) {
  const input = h('input', { id: 'f-family', maxLength: 60, autocomplete: 'off', value: f.name });
  const error = h('p', { className: 'error', role: 'alert' });
  const button = h('button', { className: 'btn primary' }, 'Enregistrer');
  openDialog(h('form', {
    noValidate: true,
    async onsubmit(e) {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) { error.textContent = 'Indique un nom.'; return; }
      button.disabled = true;
      try {
        await ask(db.from('families').update({ name }).eq('id', f.id));
        await load();
        render();
        $('dialog').close();
        toast('Famille renommée');
      } catch (err) { failed(err); }
      button.disabled = false;
    },
  }, h('h2', { id: 'dialog-title' }, 'Renommer la famille'), h('label', { htmlFor: 'f-family' }, 'Nom'), input, error,
  h('div', { className: 'stack' }, button, h('button', { className: 'btn', type: 'button', onclick: () => $('dialog').close() }, 'Annuler'))));
  input.select();
}

start();
