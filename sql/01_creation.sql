-- Étape 1 : création des tables, des protections et du temps réel.
-- À exécuter une seule fois, en entier, dans Supabase > SQL Editor.
begin;

-- ---------- Accès par code commun ----------
-- Le schéma « private » n'est pas accessible depuis le site.
create schema if not exists private;
revoke all on schema private from public;

create table private.access_code (
  id int primary key default 1 check (id = 1),
  code text not null
);
create table private.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  joined_at timestamptz not null default now()
);
create table private.attempts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  failures int not null default 0
);

-- Vrai si ce téléphone a déjà donné le bon code.
create function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.members where user_id = (select auth.uid()));
$$;

-- Vérifie le code et enregistre le téléphone (20 erreurs au maximum).
create function public.join_group(p_code text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then return false; end if;
  if exists (select 1 from private.members where user_id = v_user) then return true; end if;
  if exists (select 1 from private.attempts where user_id = v_user and failures >= 20) then
    return false;
  end if;
  if exists (select 1 from private.access_code where lower(trim(code)) = lower(trim(p_code))) then
    insert into private.members (user_id) values (v_user) on conflict do nothing;
    return true;
  end if;
  insert into private.attempts (user_id, failures) values (v_user, 1)
    on conflict (user_id) do update set failures = private.attempts.failures + 1;
  return false;
end;
$$;

revoke all on function public.is_member() from public, anon;
revoke all on function public.join_group(text) from public, anon;
grant execute on function public.is_member() to authenticated;
grant execute on function public.join_group(text) to authenticated;

-- ---------- Tables ----------
create table public.settings (
  id int primary key default 1 check (id = 1),
  child_portion numeric not null default 0.5 check (child_portion between 0 and 1)
);
insert into public.settings default values;

create table public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  sort_order int not null default 0
);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  family_id uuid not null references public.families (id) on delete cascade,
  is_child boolean not null default false
);

create table public.meals (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  slot text not null check (slot in
    ('petit-déjeuner', 'brunch', 'déjeuner', 'apéro', 'dîner', 'réveillon')),
  label text
);

create table public.dishes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  category text not null default 'plat' check (category in
    ('apéro', 'entrée', 'plat', 'dessert', 'boisson', 'autre')),
  recipe_url text,
  recipe_text text,
  servings_base numeric not null default 1 check (servings_base > 0),
  cook_family_id uuid references public.families (id) on delete set null,
  meal_id uuid references public.meals (id) on delete set null,
  tags text[] not null default '{}',
  created_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.dish_ingredients (
  id uuid primary key default gen_random_uuid(),
  dish_id uuid not null references public.dishes (id) on delete cascade,
  name text not null check (trim(name) <> ''),
  quantity numeric check (quantity >= 0),
  unit text,
  aisle text
);

create table public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  quantity numeric check (quantity >= 0),
  unit text,
  aisle text not null default 'Autre',
  assigned_family_id uuid references public.families (id) on delete set null,
  assigned_person_id uuid references public.people (id) on delete set null,
  done boolean not null default false,
  done_by uuid references public.people (id) on delete set null,
  added_by uuid references public.people (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Un article fusionné peut venir de plusieurs plats (oignons du chili ET des lasagnes).
create table public.shopping_item_dishes (
  item_id uuid not null references public.shopping_items (id) on delete cascade,
  dish_id uuid not null references public.dishes (id) on delete cascade,
  quantity numeric check (quantity >= 0),
  primary key (item_id, dish_id)
);

create index on public.people (family_id);
create index on public.dishes (meal_id);
create index on public.dish_ingredients (dish_id);
create index on public.shopping_item_dishes (dish_id);

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger shopping_items_touch before update on public.shopping_items
  for each row execute function public.touch_updated_at();

-- ---------- Protection (RLS), droits et temps réel ----------
-- Même règle partout : il faut avoir donné le bon code pour lire ou écrire.
do $$
declare t text;
begin
  foreach t in array array['settings', 'families', 'people', 'meals', 'dishes',
    'dish_ingredients', 'shopping_items', 'shopping_item_dishes']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy "membres du groupe" on public.%I for all to authenticated
      using ((select public.is_member())) with check ((select public.is_member()))', t);
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end;
$$;

-- Ceinture et bretelles : RLS sans aucune règle = personne ne passe.
alter table private.access_code enable row level security;
alter table private.members enable row level security;
alter table private.attempts enable row level security;

commit;
