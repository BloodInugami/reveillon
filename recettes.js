'use strict';
// Recettes, ingrédients des plats et envoi vers la liste de courses.
// Ce fichier est chargé avant app.js et utilise ses fonctions (h, ask, render…).

// ---------- Recherche tolérante aux fautes ----------
const SMALL_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'a', 'au', 'aux', 'et', 'en', 'un', 'une', 'avec', 'sans', 'pour', 'vegan', 'vegane', 'vegetal', 'vegetale', 'maison']);
const stem = (w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w);
const words = (text) => plain(text).split(' ').filter((w) => w && !SMALL_WORDS.has(w)).map(stem);

// Nombre de lettres à changer pour passer d'un mot à l'autre.
function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
function wordScore(typed, word) {
  if (typed === word) return 3;
  if (typed.length >= 2 && word.startsWith(typed)) return 2;
  const allowed = typed.length >= 8 ? 2 : typed.length >= 5 ? 1 : 0;
  if (allowed && (distance(typed, word) <= allowed || distance(typed, word.slice(0, typed.length)) <= allowed)) return 1;
  return 0;
}
function searchRecipes(text) {
  const typed = words(text);
  if (!typed.length || typed.join('').length < 2) return [];
  return state.recipes.map((r) => {
    const name = words(r.nom);
    const other = words(r.motsCles);
    const scores = typed.map((t) => Math.max(0, ...name.map((w) => 2 * wordScore(t, w)), ...other.map((w) => wordScore(t, w))));
    const found = scores.filter(Boolean).length;
    return { r, found, score: scores.reduce((a, b) => a + b, 0) + (r.vegane ? 0.5 : 0) };
  }).filter((x) => x.found >= typed.length / 2)
    .sort((a, b) => b.score - a.score || a.r.nom.localeCompare(b.r.nom, 'fr')).map((x) => x.r);
}

function recipeButton(r, onclick) {
  return h('button', { type: 'button', className: 'idea', onclick },
    h('span', { className: 'name' }, r.nom),
    h('span', { className: 'meta' }, !r.vegane && h('span', { className: 'tag' }, '⚠️ pas végane · '),
      `${duration(r.minutes)} · ${r.ingredients.length} ingrédients`));
}
const duration = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`);

// ---------- Portions ----------
// Un plat est pour tout le monde, pour les adultes seulement ou pour les enfants seulement.
const AUDIENCES = [['tous', 'Pour tout le monde', 'groupe'], ['adultes', 'Adultes seulement', 'adultes'], ['enfants', 'Enfants seulement', 'enfants']];
const groupPortions = (audience = 'tous') => {
  const kids = state.people.filter((p) => p.is_child).length;
  const adults = state.people.length - kids;
  const kidPortions = kids * Number(state.settings?.child_portion ?? 0.5);
  return Math.max(1, audience === 'adultes' ? adults : audience === 'enfants' ? kidPortions : adults + kidPortions);
};

// Change le nombre de portions d'un plat en recalculant ses ingrédients.
async function scaleDish(dish, wanted, extra = {}) {
  const factor = wanted / Number(dish.servings_base);
  if (factor !== 1 && ingredientsOf(dish.id).length) {
    const scaled = ingredientsOf(dish.id).map((i) => ({ ...i, quantity: i.quantity == null ? null : i.quantity * factor }));
    (await ask(db.from('dish_ingredients').upsert(scaled).select())).forEach(putIngredient);
  }
  if (factor !== 1 || Object.keys(extra).length) {
    putDish(await ask(db.from('dishes').update({ servings_base: wanted, ...extra }).eq('id', dish.id).select().single()));
  }
}

// Passer un plat aux adultes ou aux enfants recalcule ses quantités pour eux.
async function setAudience(dish, audience) {
  if (!dish || audience === (dish.audience ?? 'tous')) return;
  try {
    await scaleDish(dish, groupPortions(audience), { audience });
    toast(`Quantités recalculées pour ${quantityInput({ quantity: groupPortions(audience) })} portions`);
  } catch (error) { failed(error); await refresh(); }
  render();
}

// ---------- Utiliser une recette ----------
const recipeText = (r) => [`Temps : ${duration(r.minutes)}`, ...r.etapes.map((e, i) => `${i + 1}. ${e}`),
  r.lien && 'Le lien mène à une autre version de ce plat : ses quantités peuvent être différentes.'].filter(Boolean).join('\n');
const recipeTags = (r) => [...(r.vegane ? [] : ['pas végane']), ...(r.categorie === 'brunch' ? ['brunch'] : []), ...r.allergenes.map((a) => `avec ${a}`)];

async function insertIngredients(dish, r) {
  const rows = r.ingredients.map((i) => ({ dish_id: dish.id, name: i.nom, quantity: i.quantite * dish.servings_base, unit: i.unite, aisle: i.rayon }));
  (await ask(db.from('dish_ingredients').insert(rows).select())).forEach(putIngredient);
}

async function createFromRecipe(r, place) {
  try {
    const dish = await ask(db.from('dishes').insert({
      ...place, name: r.nom, category: r.type, recipe_url: r.lien, recipe_text: recipeText(r), tags: recipeTags(r),
      servings_base: groupPortions(), created_by: me().id,
    }).select().single());
    putDish(dish);
    await insertIngredients(dish, r);
    openDish(dish);
    editor?.el.scrollIntoView({ block: 'start' });
    toast(`${r.nom} : ajouté avec ses ingrédients`);
  } catch (error) { failed(error); await refresh(); }
}

// Complète un plat déjà créé, sans effacer ce qui a été écrit.
async function applyRecipe(dish, r) {
  try {
    const row = await ask(db.from('dishes').update({
      servings_base: groupPortions(dish.audience), recipe_text: dish.recipe_text || recipeText(r), recipe_url: dish.recipe_url || r.lien,
      tags: [...new Set([...dish.tags, ...recipeTags(r)])],
    }).eq('id', dish.id).select().single());
    putDish(row);
    await insertIngredients(row, r);
    render();
    toast('Recette et ingrédients ajoutés');
  } catch (error) { failed(error); await refresh(); }
}

// ---------- Ingrédients en mémoire ----------
function putIngredient(row) {
  const i = state.ingredients.findIndex((x) => x.id === row.id);
  if (i < 0) state.ingredients.push(row); else state.ingredients[i] = row;
}
function dropIngredient(id) { state.ingredients = state.ingredients.filter((x) => x.id !== id); }
function putLink(row) {
  const i = state.links.findIndex((l) => l.item_id === row.item_id && l.dish_id === row.dish_id);
  if (i < 0) state.links.push(row); else state.links[i] = row;
}
function dropLink(old) { state.links = state.links.filter((l) => l.item_id !== old.item_id || l.dish_id !== old.dish_id); }
const ingredientsOf = (dishId) => state.ingredients.filter((i) => i.dish_id === dishId)
  .sort((a, b) => AISLES.indexOf(a.aisle) - AISLES.indexOf(b.aisle) || byName(a, b));

// ---------- Quantités ----------
// Pour additionner, tout est ramené en grammes, en millilitres ou à l'unité.
const BASES = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], cl: ['ml', 10], l: ['ml', 1000] };
const unitKind = (unit) => BASES[unit]?.[0] ?? (unit || 'pièce');
const toBase = (quantity, unit) => (quantity == null ? null : Number(quantity) * (BASES[unit]?.[1] ?? 1));
// On n'achète pas 6,5 oignons : arrondi au-dessus.
function roundToBuy(base, unit) {
  if (base == null) return null;
  const step = ['g', 'ml'].includes(unitKind(unit)) ? (base >= 100 ? 10 : base >= 20 ? 5 : 1) : 1;
  return Math.ceil(base / step - 1e-6) * step;
}
function fromBase(base, unit) {
  const kind = unitKind(unit);
  if (base == null || !['g', 'ml'].includes(kind)) return { quantity: base, unit: unit || null };
  if (base >= 1000) return { quantity: Math.round(base) / 1000, unit: kind === 'g' ? 'kg' : 'l' };
  return { quantity: base, unit: kind };
}
const nameKey = (name) => plain(name).split(' ').map(stem).join(' ');
const sameProduct = (a, b) => nameKey(a.name) === nameKey(b.name) && unitKind(a.unit) === unitKind(b.unit);

// Où en est cet ingrédient dans la liste de courses, pour ce plat ?
function buyStatus(dish, ing) {
  const linked = state.links.filter((l) => l.dish_id === dish.id)
    .map((link) => ({ link, item: state.items.find((i) => i.id === link.item_id) }))
    .filter((x) => x.item && sameProduct(x.item, ing));
  const waiting = linked.find((x) => !x.item.done);
  const wanted = roundToBuy(toBase(ing.quantity, ing.unit), ing.unit);
  if (waiting) {
    const same = (waiting.link.quantity == null ? null : Number(waiting.link.quantity)) === wanted;
    return same ? { text: 'dans les courses', buy: false } : { text: 'quantité à mettre à jour', buy: true };
  }
  if (linked.length) return { text: 'déjà pris', buy: false };
  return { text: '', buy: true };
}

// Ajoute à la liste en fusionnant avec les articles identiques pas encore cochés.
async function addToShopping(dish, list) {
  const needs = [];
  for (const ing of list) { // le même ingrédient saisi deux fois dans un plat
    const same = needs.find((n) => sameProduct(n, ing));
    const base = toBase(ing.quantity, ing.unit);
    if (same) same.base = (same.base ?? 0) + (base ?? 0); else needs.push({ ...ing, base });
  }
  const links = [];
  const updates = [];
  const inserts = [];
  for (const need of needs) {
    const base = roundToBuy(need.base, need.unit);
    const candidates = state.items.filter((i) => !i.done && sameProduct(i, need));
    const linkOf = (i) => state.links.find((l) => l.item_id === i.id && l.dish_id === dish.id);
    const item = candidates.find(linkOf) ?? candidates[0];
    if (!item) {
      inserts.push({ base, row: { name: need.name, ...fromBase(base, need.unit), aisle: need.aisle || guessAisle(need.name), added_by: me().id } });
      continue;
    }
    // Remplace la part de ce plat au lieu de l'ajouter une seconde fois.
    const before = Number(linkOf(item)?.quantity ?? 0);
    const current = toBase(item.quantity, item.unit);
    if (base != null) {
      const total = Math.max(0, (current ?? 0) - before) + base;
      updates.push(ask(db.from('shopping_items').update(fromBase(total, item.unit)).eq('id', item.id).select().maybeSingle()).then((row) => row && putItem(row)));
    }
    links.push({ item_id: item.id, dish_id: dish.id, quantity: base });
  }
  await Promise.all(updates);
  if (inserts.length) {
    const rows = await ask(db.from('shopping_items').insert(inserts.map((x) => x.row)).select());
    rows.forEach((row) => {
      putItem(row);
      links.push({ item_id: row.id, dish_id: dish.id, quantity: inserts.find((x) => sameProduct(x.row, row))?.base ?? null });
    });
  }
  (await ask(db.from('shopping_item_dishes').upsert(links).select())).forEach(putLink);
  return needs.length;
}

// ---------- Ingrédients dans la fiche d'un plat ----------
function ingredientSection(getDish) {
  const choice = new Map(); // cases cochées ou décochées à la main
  const rows = new Map();
  const ideas = h('div', { className: 'ideas' });
  const list = h('ul', { className: 'ingredients' });
  const portions = h('input', { 'aria-label': 'Nombre de portions', inputMode: 'decimal', autocomplete: 'off', 'data-focus': 'portions' });
  const portionHint = h('span', { className: 'small muted' });
  const portionLine = h('div', { className: 'portions' }, 'Pour', portions, 'portions', portionHint);
  const help = h('p', { className: 'small muted' }, 'Décoche ce que vous avez déjà.');
  const buy = h('button', { type: 'button', className: 'btn primary wide' });
  const selected = () => ingredientsOf(getDish()?.id).filter((i) => choice.get(i.id) ?? buyStatus(getDish(), i).buy);

  const addName = h('input', { 'aria-label': 'Nouvel ingrédient', placeholder: 'Ajouter un ingrédient…', maxLength: 120, autocomplete: 'off', 'data-focus': 'ing-name', enterKeyHint: 'done' });
  const addQty = h('input', { 'aria-label': 'Quantité du nouvel ingrédient', placeholder: 'Quantité', inputMode: 'decimal', autocomplete: 'off', enterKeyHint: 'done' });
  const addUnit = h('select', { 'aria-label': 'Unité du nouvel ingrédient' }, unitOptions());
  const addForm = h('form', {
    noValidate: true,
    // Entrée ajoute l'ingrédient au lieu de replier la fiche.
    onkeydown: (e) => { if (e.key === 'Enter') e.stopPropagation(); },
    async onsubmit(e) {
      e.preventDefault();
      const dish = getDish();
      const name = addName.value.trim();
      const quantity = parseQuantity(addQty.value);
      if (!dish || !name) return addName.focus();
      if (quantity === undefined) { toast(BAD_QUANTITY); return addQty.focus(); }
      const typed = addQty.value;
      const unit = addUnit.value || null;
      addName.value = ''; addQty.value = ''; addUnit.value = '';
      addName.focus();
      try {
        // Premier ingrédient : les quantités sont comptées pour tout le groupe.
        if (!ingredientsOf(dish.id).length) putDish(await ask(db.from('dishes').update({ servings_base: groupPortions(dish.audience) }).eq('id', dish.id).select().single()));
        putIngredient(await ask(db.from('dish_ingredients').insert({ dish_id: dish.id, name, quantity, unit, aisle: guessAisle(name) }).select().single()));
        render();
      } catch (error) {
        if (!addName.value) { addName.value = name; addQty.value = typed; addUnit.value = unit ?? ''; }
        failed(error);
      }
    },
  }, h('div', { className: 'addline' }, addName, h('button', { className: 'btn', 'aria-label': 'Ajouter l’ingrédient' }, '+')),
  h('div', { className: 'fields' }, addQty, addUnit));

  portions.addEventListener('change', async () => {
    const dish = getDish();
    const wanted = parseQuantity(portions.value);
    if (!dish || !wanted || wanted > 500) { portions.value = quantityInput({ quantity: dish?.servings_base }); return toast('Indique un nombre de portions, par exemple 13.'); }
    if (wanted === Number(dish.servings_base)) return;
    try {
      await scaleDish(dish, wanted);
      render();
    } catch (error) { failed(error); await refresh(); }
  });

  buy.addEventListener('click', async () => {
    const dish = getDish();
    const chosen = selected();
    if (!dish || !chosen.length) return;
    buy.disabled = true;
    buy.dataset.busy = '1';
    try {
      const n = await addToShopping(dish, chosen);
      choice.clear();
      toast(`${n} ingrédient${n > 1 ? 's' : ''} dans les courses`);
    } catch (error) { failed(error); await refresh(); }
    delete buy.dataset.busy;
    render();
  });

  function row(ing) {
    if (!rows.has(ing.id)) {
      const check = h('input', { type: 'checkbox', onchange() { choice.set(ing.id, check.checked); render(); } });
      const name = h('span', { className: 'name' });
      const status = h('span', { className: 'small muted' });
      const qty = h('input', {
        inputMode: 'decimal', autocomplete: 'off', 'data-focus': `ing-${ing.id}`,
        async onchange() {
          const quantity = parseQuantity(qty.value);
          const now = state.ingredients.find((i) => i.id === ing.id);
          if (!now) return;
          if (quantity === undefined) { qty.value = shown(now).text; return toast(BAD_QUANTITY); }
          // La quantité saisie est dans l'unité affichée (kg ou g, par exemple).
          const value = { quantity, unit: shown(now).unit };
          try { const saved = await ask(db.from('dish_ingredients').update(value).eq('id', ing.id).select().maybeSingle()); if (saved) putIngredient(saved); else dropIngredient(ing.id); } catch (error) { failed(error); }
          render();
        },
      });
      const unit = h('span', { className: 'small' });
      const remove = h('button', {
        type: 'button', className: 'link danger',
        async onclick() {
          dropIngredient(ing.id);
          render();
          try { await ask(db.from('dish_ingredients').delete().eq('id', ing.id)); } catch (error) { failed(error); await refresh(); }
        },
      }, '✕');
      const el = h('li', {}, h('label', {}, check, h('span', {}, name, status)), qty, unit, remove);
      rows.set(ing.id, { el, check, name, status, qty, unit, remove });
    }
    const x = rows.get(ing.id);
    const state_ = buyStatus(getDish(), ing);
    x.check.checked = choice.get(ing.id) ?? state_.buy;
    x.name.textContent = ing.name;
    x.status.textContent = state_.text;
    const s = shown(ing);
    if (document.activeElement !== x.qty) x.qty.value = s.text;
    x.qty.setAttribute('aria-label', `Quantité : ${ing.name}`);
    x.remove.setAttribute('aria-label', `Enlever ${ing.name}`);
    x.unit.textContent = unitLabel(s);
    return x.el;
  }
  // Quantités affichées arrondies, mais gardées exactes pour les calculs.
  function shown(ing) {
    const base = toBase(ing.quantity, ing.unit);
    const r = fromBase(base, ing.unit);
    const digits = r.quantity >= 20 ? 1 : 100;
    const value = r.quantity == null ? null : Math.round(r.quantity * digits) / digits;
    return { quantity: value, unit: r.unit, text: quantityInput({ quantity: value }) };
  }

  const el = h('div', { className: 'ingredient-box' }, h('h3', {}, 'Ingrédients'), ideas, portionLine, help, list, addForm, buy);
  let ideaName = null;
  function fill(dish) {
    const ings = ingredientsOf(dish.id);
    const any = ings.length > 0;
    portionLine.hidden = !any;
    help.hidden = !any;
    buy.hidden = !any;
    ideas.hidden = any;
    if (!any && ideaName !== dish.name) {
      ideaName = dish.name;
      const found = searchRecipes(dish.name).slice(0, 4);
      ideas.replaceChildren(h('p', { className: 'small muted' }, found.length
        ? 'Choisis une recette pour remplir les ingrédients, ou saisis-les toi-même.'
        : 'Aucune recette ne correspond à ce nom. Saisis les ingrédients ci-dessous, pour tout le groupe.'),
      ...found.map((r) => recipeButton(r, () => { ideas.hidden = true; const d = getDish(); if (d) applyRecipe(d, r).then(() => { ideaName = null; render(); }); })));
    }
    if (document.activeElement !== portions) portions.value = quantityInput({ quantity: dish.servings_base });
    const who = AUDIENCES.find(([id]) => id === (dish.audience ?? 'tous'));
    portionHint.textContent = `(${who[2]} : ${quantityInput({ quantity: groupPortions(who[0]) })})`;
    sync(list, ings.map(row));
    const n = selected().length;
    if (!buy.dataset.busy) buy.disabled = !n;
    buy.textContent = n ? `Ajouter ${n} ingrédient${n > 1 ? 's' : ''} aux courses` : 'Rien à ajouter aux courses';
  }
  return { el, fill };
}

// Toutes les recettes, à parcourir dans l'onglet Plats.
function recipeCatalog() {
  const groups = [...new Set(state.recipes.map((r) => r.categorie))];
  const titles = { apéro: 'Apéro', entrée: 'Entrées', plat: 'Plats', accompagnement: 'Accompagnement', dessert: 'Desserts', brunch: 'Brunch', boisson: 'Boissons sans alcool' };
  return h('details', { className: 'card catalog' }, h('summary', {}, `📖 Parcourir les ${state.recipes.length} recettes`),
    groups.map((g) => h('div', { className: 'ideas' }, h('h3', {}, titles[g] ?? g),
      state.recipes.filter((r) => r.categorie === g).map((r) => recipeButton(r, () => createFromRecipe(r, {}))))));
}
