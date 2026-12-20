"""Transforme outils/recettes.txt en recettes.json (quantités pour une portion).
Utilisation : python3 outils/fabriquer_recettes.py"""
import json, re, pathlib
ICI = pathlib.Path(__file__).parent
RAYONS = dict(L='Fruits et légumes', B='Boulangerie', F='Frais', S='Épicerie salée', U='Épicerie sucrée', G='Surgelés', O='Boissons')
TYPES = {'apéro', 'entrée', 'plat', 'dessert', 'boisson', 'autre'}
UNITES = {'g', 'kg', 'ml', 'l', 'pièce', 'gousse', 'botte', 'sachet', 'cube', 'tranche', 'boîte'}
# Repérage des allergènes courants d'après le nom des ingrédients.
ALLERGENES = [
    ('gluten', r"^farine$|pâte feuilletée|pâte brisée|baguette|pain |chapelure|lasagne|speculoos|tortillas de blé|seitan|flocons d'avoine|sauce soja|saucisses végétales|charcuterie végétale"),
    ('soja', r'soja|tofu|miso|saucisses végétales|charcuterie végétale'),
    ('fruits à coque', r"cajou|noisette|amande|praliné|^noix$"),
    ('sésame', r'sésame'),
    ('moutarde', r'moutarde'),
]
recettes, r = [], None
for n, ligne in enumerate((ICI / 'recettes.txt').read_text(encoding='utf-8').splitlines(), 1):
    ligne = ligne.strip()
    if not ligne or ligne.startswith('#'):
        continue
    if ligne[0] == '@':
        nom, cat, type_, minutes, portions, mots, lien = [x.strip() for x in ligne[1:].split('|')]
        assert type_ in TYPES, (n, type_)
        p = int(portions)
        r = dict(nom=nom, categorie=cat, type=type_, minutes=int(minutes), motsCles=mots, lien=lien or None, vegane=True, allergenes=[], ingredients=[], etapes=[])
        recettes.append(r)
    elif ligne[0] == '>':
        r['etapes'].append(ligne[1:].strip())
    else:
        nom, q, rayon = [x.strip() for x in ligne.split(' : ')]
        q, unite = q.split(' ', 1)
        assert unite in UNITES, (n, unite)
        q = float(q)
        if unite in ('kg', 'l'):
            q, unite = q * 1000, {'kg': 'g', 'l': 'ml'}[unite]
        r['ingredients'].append(dict(nom=nom, quantite=round(q / p, 5), unite=unite, rayon=RAYONS[rayon]))
for r in recettes:
    noms = [i['nom'].lower() for i in r['ingredients']]
    assert len(noms) == len(set(noms)) and len(noms) >= 3 and len(r['etapes']) >= 2, r['nom']
    r['allergenes'] = [a for a, motif in ALLERGENES if any(re.search(motif, x) for x in noms)]
(ICI.parent / 'recettes.json').write_text('[\n' + ',\n'.join('  ' + json.dumps(r, ensure_ascii=False) for r in recettes) + '\n]\n', encoding='utf-8')
print(len(recettes), 'recettes')
