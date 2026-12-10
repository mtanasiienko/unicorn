-- Мінімальна заглушка Supabase для локальних тестів SQL (не запускати в Supabase).
create schema if not exists auth;
create schema if not exists extensions;
create table if not exists auth.users (id uuid primary key, email text);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated;
-- Як у продакшн-проєкті: нові таблиці не відкриваються anon/authenticated автоматично,
-- insights.sql видає права явно. Так тести ловлять забутий grant ("permission denied for table ...").
alter default privileges in schema public grant references, trigger, truncate on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated;
