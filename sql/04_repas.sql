-- Étape 4 : nouvelle répartition des repas.
-- Jeudi 31 : apéro, dîner. Vendredi 1er et samedi 2 : petit-déjeuner, déjeuner, apéro, dîner.
-- Dimanche 3 : petit-déjeuner, déjeuner.
-- Les plats déjà placés gardent leur repas : on renomme les repas existants au lieu de les recréer.
begin;

update public.meals set slot = 'dîner' where date = '2026-12-31' and slot = 'réveillon';
update public.meals set slot = 'petit-déjeuner' where date = '2027-01-01' and slot = 'brunch';

insert into public.meals (date, slot)
select v.date::date, v.slot
from (values
  ('2026-12-31', 'apéro'), ('2026-12-31', 'dîner'),
  ('2027-01-01', 'petit-déjeuner'), ('2027-01-01', 'déjeuner'), ('2027-01-01', 'apéro'), ('2027-01-01', 'dîner'),
  ('2027-01-02', 'petit-déjeuner'), ('2027-01-02', 'déjeuner'), ('2027-01-02', 'apéro'), ('2027-01-02', 'dîner'),
  ('2027-01-03', 'petit-déjeuner'), ('2027-01-03', 'déjeuner')
) as v (date, slot)
where not exists (select 1 from public.meals m where m.date = v.date::date and m.slot = v.slot);

commit;

-- Vérification : 12 repas, dans l'ordre.
select to_char(date, 'DD/MM') as jour, slot as repas
from public.meals
order by date, array_position(array['petit-déjeuner', 'brunch', 'déjeuner', 'apéro', 'dîner', 'réveillon'], slot);
