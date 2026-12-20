-- Étape 6 : chaque plat est pour tout le monde, pour les adultes seulement ou pour les enfants seulement.
-- À exécuter une fois, en entier, dans Supabase > SQL Editor. Les plats existants restent « pour tout le monde ».
alter table public.dishes add column if not exists audience text not null default 'tous'
  check (audience in ('tous', 'adultes', 'enfants'));

-- Vérification : doit afficher « Pour qui ? prêt ».
select 'Pour qui ? prêt' as resultat;
