-- Étape 5 : un animal-totem par équipe (deux équipes ne peuvent pas avoir le même).
-- À exécuter une fois, en entier, dans Supabase > SQL Editor.
alter table public.families add column if not exists totem text check (char_length(totem) <= 20);
create unique index if not exists families_totem_unique on public.families (totem) where totem is not null;

-- Vérification : doit afficher « Totems prêts ».
select 'Totems prêts' as resultat;
