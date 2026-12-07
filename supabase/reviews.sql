-- Відгуки на картках стартапів Zlit.
-- Як застосувати: Supabase → SQL Editor → New query → вставте весь файл → Run. Запускати можна повторно.
--
-- Модерація: Table Editor → reviews → змініть status з pending на approved (або rejected).
-- Схвалені відгуки показуються на картці стартапу на сайті.
-- Хочете публікувати без модерації — змініть нижче default 'pending' на 'approved'.
--
-- Безпека: таблиця закрита Row Level Security без жодних політик, тож напряму з сайту
-- її не прочитати й не змінити. Сайт працює лише через дві функції нижче:
--   add_review  — додає відгук зі статусом pending (лише для схвалених стартапів, з лімітом від флуду);
--   get_reviews — віддає тільки схвалені відгуки, без службових полів.

create table if not exists public.reviews (
  id          bigint generated always as identity primary key,
  startup_id  text        not null,
  body        text        not null check (char_length(body) between 3 and 500),
  author_name text                 check (author_name is null or char_length(author_name) <= 60),
  lang        text,
  status      text        not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at  timestamptz not null default now()
);
create index if not exists reviews_startup_idx on public.reviews (startup_id, status, created_at desc);
alter table public.reviews enable row level security;

create or replace function public.add_review(p_startup text, p_body text, p_name text default null, p_lang text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_body text := btrim(coalesce(p_body, ''));
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
begin
  if not exists (select 1 from startups where id::text = p_startup and status = 'approved') then
    raise exception 'unknown startup';
  end if;
  if char_length(v_body) < 3 or char_length(v_body) > 500 then
    raise exception 'review length must be 3..500';
  end if;
  -- Простий захист від флуду: не більше 20 нових відгуків на один стартап за годину.
  if (select count(*) from reviews where startup_id = p_startup and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'too many reviews, try later';
  end if;
  insert into reviews (startup_id, body, author_name, lang)
  values (p_startup, v_body, left(v_name, 60), left(p_lang, 5));
end;
$$;

create or replace function public.get_reviews(p_startup text)
returns table (body text, author_name text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select r.body, r.author_name, r.created_at
  from reviews r
  where r.startup_id = p_startup and r.status = 'approved'
  order by r.created_at desc
  limit 50;
$$;

revoke all on function public.add_review(text, text, text, text) from public;
revoke all on function public.get_reviews(text) from public;
grant execute on function public.add_review(text, text, text, text) to anon, authenticated;
grant execute on function public.get_reviews(text) to anon, authenticated;
