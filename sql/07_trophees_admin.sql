-- Étape 7 : trophées donnés à la main par l'admin (par exemple « Fait du Prince »).
-- À exécuter une fois, en entier, dans Supabase > SQL Editor.
-- Les membres peuvent lire cette table, mais seul l'admin (SQL Editor) peut y écrire.
create table if not exists public.calzone_awards (
  person_id uuid not null references public.people (id) on delete cascade,
  trophy text not null check (char_length(trophy) <= 20),
  created_at timestamptz not null default now(),
  primary key (person_id, trophy)
);
alter table public.calzone_awards enable row level security;
revoke all on public.calzone_awards from anon, authenticated;
grant select on public.calzone_awards to authenticated;
drop policy if exists "membres du groupe" on public.calzone_awards;
create policy "membres du groupe" on public.calzone_awards for select to authenticated
  using ((select public.is_member()));

-- Vérification : doit afficher « Trophées admin prêts ».
select 'Trophées admin prêts' as resultat;

-- Pour donner « Fait du Prince » à quelqu'un (remplacer le prénom), puis exécuter seulement cette ligne :
-- insert into public.calzone_awards (person_id, trophy) select id, 'prince' from public.people where name = 'Prénom' on conflict do nothing;
-- Pour le reprendre :
-- delete from public.calzone_awards where trophy = 'prince' and person_id = (select id from public.people where name = 'Prénom');
