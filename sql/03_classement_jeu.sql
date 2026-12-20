-- Étape 3 : classement du jeu du calzone.
-- À exécuter une fois, en entier, dans Supabase > SQL Editor.
create table if not exists public.calzone_scores (
  person_id uuid primary key references public.people (id) on delete cascade,
  score double precision not null check (score >= 0 and score < 'Infinity'),
  folds int not null default 0,
  trophies int not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.calzone_scores enable row level security;
revoke all on public.calzone_scores from anon, authenticated;
grant select, insert, update on public.calzone_scores to authenticated;
drop policy if exists "membres du groupe" on public.calzone_scores;
create policy "membres du groupe" on public.calzone_scores for all to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));

-- Vérification : doit afficher « Classement prêt ».
select 'Classement prêt' as resultat;
