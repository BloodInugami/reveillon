-- Étape 8 : la partie de Calzone mania suit la personne d'un appareil à l'autre.
-- À exécuter une fois, en entier, dans Supabase > SQL Editor, AVANT de mettre en ligne le nouveau code.
-- Sans danger pendant que des gens jouent : on ajoute seulement une colonne vide.
alter table public.calzone_scores add column if not exists save jsonb;

-- Vérification : doit afficher « Sauvegarde prête ».
select 'Sauvegarde prête' as resultat
where exists (select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'calzone_scores' and column_name = 'save');
