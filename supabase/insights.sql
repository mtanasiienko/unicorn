-- Кабінет Zlit Insights (CFO + CMO): база для MVP. Етап 1 плану реалізації.
-- Як застосувати: Supabase → SQL Editor → New query → вставте весь файл → Run. Запускати можна повторно.
-- Після першого запуску зробіть себе адміном (один раз, підставте свій email, з яким входите в Supabase Auth):
--   insert into public.insights_admins (user_id, email)
--   select id, email from auth.users where email = 'ваш@email' on conflict do nothing;
--
-- Що тут є:
--   leads                 — ліди: адмін заводить вручну (source admin) або фаундер сам вводить URL (source self);
--   reports               — звіти аналізу лендінгу (версія на кожен аудит);
--   assumption_overrides  — цифри фаундера замість бенчмарків;
--   benchmarks            — бенчмарки за моделлю і категорією (seed нижче, цифри треба перевірити);
--   waitlist, insights_events — лист очікування платного плану й події продуктової аналітики.
--
-- Безпека: усі таблиці під Row Level Security.
--   Адмін бачить і змінює все. Фаундер після входу бачить лише свої ліди, звіти й цифри.
--   Гість за персональним посиланням (без входу) читає звіт тільки через get_report_by_token.
--   Токен посилання в базі не зберігається, лише його SHA-256. Діє 30 днів і перестає діяти,
--   щойно фаундер привʼязав акаунт.

create extension if not exists pgcrypto with schema extensions;

-- ========= Адміни =========
create table if not exists public.insights_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);
alter table public.insights_admins enable row level security;

create or replace function public.is_insights_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from insights_admins where user_id = auth.uid());
$$;

drop policy if exists insights_admins_self on public.insights_admins;
create policy insights_admins_self on public.insights_admins
  for select to authenticated using (user_id = auth.uid());

-- ========= Ліди =========
create table if not exists public.leads (
  id               uuid primary key default gen_random_uuid(),
  founder_name     text not null check (char_length(founder_name) between 1 and 80),
  email            text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  url              text not null check (url ~* '^https?://'),
  domain           text generated always as (lower(regexp_replace(regexp_replace(url, '^https?://(www\.)?', '', 'i'), '[/?#].*$', ''))) stored,
  startup_id       text,  -- звʼязок з карткою в каталозі (startups.id), якщо є
  status           text not null default 'new'
                   check (status in ('new', 'analyzing', 'review', 'sent', 'opened', 'active')),
  target_mrr       integer not null default 10000 check (target_mrr in (5000, 10000, 25000, 50000)),
  user_id          uuid references auth.users (id) on delete set null,  -- акаунт фаундера після привʼязки
  token_hash       text unique,
  token_expires_at timestamptz,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz,
  opened_at        timestamptz,
  activated_at     timestamptz
);
create index if not exists leads_status_idx on public.leads (status, created_at desc);
create index if not exists leads_user_idx on public.leads (user_id);
alter table public.leads enable row level security;

drop policy if exists leads_admin on public.leads;
create policy leads_admin on public.leads
  for all to authenticated using (public.is_insights_admin()) with check (public.is_insights_admin());
drop policy if exists leads_owner_read on public.leads;
create policy leads_owner_read on public.leads
  for select to authenticated using (user_id = auth.uid());

-- ========= Звіти =========
create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads (id) on delete cascade,
  version     integer not null default 1,
  status      text not null default 'queued' check (status in ('queued', 'running', 'ready', 'failed')),
  profile     jsonb not null default '{}'::jsonb,  -- категорія, модель, GTM, сегмент + впевненість
  findings    jsonb not null default '{}'::jsonb,  -- сирі знахідки: тарифи, трекінг, CTA, канали
  signals     jsonb not null default '{}'::jsonb,  -- messaging/funnel/tracking/channels: колір і чек-листи
  actions     jsonb not null default '[]'::jsonb,  -- Top-3 дії
  health      integer check (health between 0 and 100),
  error       text,
  created_at  timestamptz not null default now(),
  finished_at timestamptz,
  unique (lead_id, version)
);
create index if not exists reports_lead_idx on public.reports (lead_id, version desc);
alter table public.reports enable row level security;

drop policy if exists reports_admin on public.reports;
create policy reports_admin on public.reports
  for all to authenticated using (public.is_insights_admin()) with check (public.is_insights_admin());
drop policy if exists reports_owner_read on public.reports;
-- Фаундер бачить усі версії своїх звітів, зокрема ті, що ще аналізуються або не вдалися.
create policy reports_owner_read on public.reports
  for select to authenticated
  using (exists (select 1 from leads l where l.id = lead_id and l.user_id = auth.uid()));

-- ========= Цифри фаундера =========
create table if not exists public.assumption_overrides (
  lead_id    uuid not null references public.leads (id) on delete cascade,
  key        text not null check (key in ('arpu', 'gm', 'churn', 'v2s', 's2p', 'cac')),
  value      numeric not null check (value >= 0 and value <= 1000000),
  updated_by uuid references auth.users (id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now(),
  primary key (lead_id, key)
);
alter table public.assumption_overrides enable row level security;

drop policy if exists overrides_admin on public.assumption_overrides;
create policy overrides_admin on public.assumption_overrides
  for all to authenticated using (public.is_insights_admin()) with check (public.is_insights_admin());
drop policy if exists overrides_owner on public.assumption_overrides;
create policy overrides_owner on public.assumption_overrides
  for all to authenticated
  using (exists (select 1 from leads l where l.id = lead_id and l.user_id = auth.uid()))
  with check (exists (select 1 from leads l where l.id = lead_id and l.user_id = auth.uid()));

-- ========= Бенчмарки =========
-- category '*' — значення для всієї моделі; рядок з конкретною категорією має пріоритет.
create table if not exists public.benchmarks (
  model      text not null check (model in ('B2C', 'B2B-SMB', 'B2B-MM')),
  category   text not null default '*',
  key        text not null check (key in ('gm', 'churn', 'v2s', 's2p', 'cac')),
  p25        numeric not null,
  median     numeric not null,
  p75        numeric not null,
  source     text,
  updated_at timestamptz not null default now(),
  primary key (model, category, key),
  check (p25 <= median and median <= p75)
);
alter table public.benchmarks enable row level security;

drop policy if exists benchmarks_read on public.benchmarks;
create policy benchmarks_read on public.benchmarks for select to anon, authenticated using (true);
drop policy if exists benchmarks_admin on public.benchmarks;
create policy benchmarks_admin on public.benchmarks
  for all to authenticated using (public.is_insights_admin()) with check (public.is_insights_admin());

-- Стартові цифри (v0). Орієнтири з відкритих оглядів SaaS-метрик, не перевірені на наших даних.
-- gm, churn (за місяць), v2s, s2p — у відсотках; cac — у доларах.
-- Змінюйте в Table Editor → benchmarks. Повторний запуск файлу НЕ перезаписує ваші правки.
insert into public.benchmarks (model, category, key, p25, median, p75, source) values
  ('B2C',     '*', 'gm',    70,   80,   85,   'Zlit seed v0, перевірити'),
  ('B2C',     '*', 'churn', 3,    5,    7,    'Zlit seed v0, перевірити'),
  ('B2C',     '*', 'v2s',   2,    3.5,  5,    'Zlit seed v0, перевірити'),
  ('B2C',     '*', 's2p',   2,    3.5,  5,    'Zlit seed v0, перевірити'),
  ('B2C',     '*', 'cac',   120,  180,  260,  'Zlit seed v0, перевірити'),
  ('B2B-SMB', '*', 'gm',    70,   78,   85,   'Zlit seed v0, перевірити'),
  ('B2B-SMB', '*', 'churn', 2,    3,    5,    'Zlit seed v0, перевірити'),
  ('B2B-SMB', '*', 'v2s',   1.5,  2.5,  4,    'Zlit seed v0, перевірити'),
  ('B2B-SMB', '*', 's2p',   10,   15,   25,   'Zlit seed v0, перевірити'),
  ('B2B-SMB', '*', 'cac',   200,  400,  700,  'Zlit seed v0, перевірити'),
  ('B2B-MM',  '*', 'gm',    70,   78,   85,   'Zlit seed v0, перевірити'),
  ('B2B-MM',  '*', 'churn', 1,    1.5,  2.5,  'Zlit seed v0, перевірити'),
  ('B2B-MM',  '*', 'v2s',   1,    2,    3,    'Zlit seed v0, перевірити'),
  ('B2B-MM',  '*', 's2p',   15,   20,   30,   'Zlit seed v0, перевірити'),
  ('B2B-MM',  '*', 'cac',   800,  1500, 3000, 'Zlit seed v0, перевірити')
on conflict do nothing;

-- ========= Лист очікування =========
create table if not exists public.waitlist (
  user_id    uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  lead_id    uuid references public.leads (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.waitlist enable row level security;

drop policy if exists waitlist_owner on public.waitlist;
create policy waitlist_owner on public.waitlist
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists waitlist_admin_read on public.waitlist;
create policy waitlist_admin_read on public.waitlist
  for select to authenticated using (public.is_insights_admin());

-- ========= Події аналітики =========
-- Пишуться лише через log_event, напряму таблиця закрита.
create table if not exists public.insights_events (
  id         bigint generated always as identity primary key,
  lead_id    uuid references public.leads (id) on delete cascade,
  user_id    uuid,
  name       text not null check (name in (
               'link_opened', 'report_viewed', 'tab_switched', 'profile_confirmed', 'assumption_edited',
               'gate_shown', 'signed_up', 'pdf_exported', 'waitlist_joined')),
  props      jsonb not null default '{}'::jsonb check (pg_column_size(props) <= 2000),
  created_at timestamptz not null default now()
);
create index if not exists insights_events_name_idx on public.insights_events (name, created_at desc);
alter table public.insights_events enable row level security;

drop policy if exists insights_events_admin_read on public.insights_events;
create policy insights_events_admin_read on public.insights_events
  for select to authenticated using (public.is_insights_admin());

-- ========= Функції =========

-- SHA-256 токена у hex. Токен у відкритому вигляді ніде не зберігається.
create or replace function public.insights_token_hash(p_token text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select encode(extensions.digest(convert_to(coalesce(p_token, ''), 'UTF8'), 'sha256'), 'hex');
$$;

-- Адмін: випустити (або перевипустити) персональне посилання. Повертає токен для zlit.io/r/<токен>.
-- Старий токен перестає діяти.
create or replace function public.issue_lead_link(p_lead uuid)
returns text
language plpgsql
volatile
security definer
set search_path = public, extensions
as $$
declare
  v_token text;
begin
  if not public.is_insights_admin() then
    raise exception 'forbidden';
  end if;
  if not exists (select 1 from leads where id = p_lead) then
    raise exception 'unknown lead';
  end if;
  v_token := translate(encode(extensions.gen_random_bytes(24), 'base64'), '+/=', '-_');
  update leads
     set token_hash = public.insights_token_hash(v_token),
         token_expires_at = now() + interval '30 days'
   where id = p_lead;
  return v_token;
end;
$$;

-- Лід, якого відкриває дійсний токен (або null).
create or replace function public.insights_lead_by_token(p_token text)
returns public.leads
language sql
stable
security definer
set search_path = public
as $$
  select l.* from leads l
  where p_token is not null
    and char_length(p_token) between 16 and 128
    and l.token_hash = public.insights_token_hash(p_token)
    and l.token_expires_at > now()
    and l.user_id is null
  limit 1;
$$;

-- Гість за персональним посиланням: дані для звіту. Позначає перше відкриття.
-- Повертає null, якщо токен недійсний, прострочений або акаунт уже привʼязано.
create or replace function public.get_report_by_token(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_lead leads;
  v_report reports;
begin
  v_lead := public.insights_lead_by_token(p_token);
  if v_lead.id is null then
    return null;
  end if;
  select * into v_report from reports
   where lead_id = v_lead.id and status = 'ready'
   order by version desc limit 1;
  if v_report.id is null then
    return null;
  end if;
  if v_lead.opened_at is null then
    update leads
       set opened_at = now(),
           status = case when status in ('new', 'analyzing', 'review', 'sent') then 'opened' else status end
     where id = v_lead.id;
  end if;
  return jsonb_build_object(
    'lead', jsonb_build_object(
      'id', v_lead.id, 'founder_name', v_lead.founder_name, 'url', v_lead.url,
      'domain', v_lead.domain, 'target_mrr', v_lead.target_mrr, 'lang', v_lead.lang),
    'report', jsonb_build_object(
      'id', v_report.id, 'version', v_report.version, 'profile', v_report.profile,
      'findings', v_report.findings, 'signals', v_report.signals, 'actions', v_report.actions,
      'health', v_report.health, 'finished_at', v_report.finished_at),
    'overrides', coalesce((
      select jsonb_object_agg(o.key, o.value) from assumption_overrides o where o.lead_id = v_lead.id
    ), '{}'::jsonb)
  );
end;
$$;

-- Фаундер після входу: привʼязати лід до свого акаунта. Після цього токен більше не діє.
create or replace function public.claim_lead(p_token text)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_lead leads;
begin
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  v_lead := public.insights_lead_by_token(p_token);
  if v_lead.id is null then
    raise exception 'invalid or expired link';
  end if;
  update leads
     set user_id = auth.uid(), status = 'active', activated_at = now(), token_hash = null, token_expires_at = null
   where id = v_lead.id;
  return v_lead.id;
end;
$$;

-- Подія аналітики. Гість передає токен, фаундер після входу — lead_id.
create or replace function public.log_event(p_name text, p_props jsonb default '{}'::jsonb, p_token text default null, p_lead uuid default null)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_lead uuid;
begin
  if p_token is not null then
    v_lead := (public.insights_lead_by_token(p_token)).id;
  elsif p_lead is not null and (public.is_insights_admin()
        or exists (select 1 from leads where id = p_lead and user_id = auth.uid())) then
    v_lead := p_lead;
  end if;
  -- Простий захист від флуду: не більше 300 подій на лід за годину.
  if v_lead is not null and (select count(*) from insights_events where lead_id = v_lead and created_at > now() - interval '1 hour') >= 300 then
    return;
  end if;
  insert into insights_events (lead_id, user_id, name, props)
  values (v_lead, auth.uid(), p_name, coalesce(p_props, '{}'::jsonb));
end;
$$;

-- ========= Самостійний старт (фаундер сам запускає аналіз) =========
-- Фаундер входить у кабінет, вводить URL лендінгу, і аналіз запускається без адміна.
-- Захист бюджету на Claude: не більше 3 аналізів на акаунт за 24 години і не більше 100 самостійних аналізів
-- на всіх за 24 години. Змінити ліміти: відредагуйте числа в insights_can_analyze і запустіть файл ще раз.
alter table public.leads add column if not exists source text not null default 'admin';
-- Мова кабінету і звіту: з якої версії лендінгу прийшов фаундер (або яку обрав адмін).
alter table public.leads add column if not exists lang text not null default 'uk';
do $$ begin
  alter table public.leads add constraint leads_lang_check check (lang in ('uk', 'en'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.leads add constraint leads_source_check check (source in ('admin', 'self'));
exception when duplicate_object then null; end $$;

alter table public.insights_events drop constraint if exists insights_events_name_check;
alter table public.insights_events add constraint insights_events_name_check check (name in (
  'link_opened', 'report_viewed', 'tab_switched', 'profile_confirmed', 'assumption_edited',
  'gate_shown', 'signed_up', 'pdf_exported', 'waitlist_joined', 'self_started', 'analysis_rerun'));

-- Фаундер створює свій лід. Повертає id ліда (існуючого, якщо цей домен уже є в акаунті).
drop function if exists public.start_self_lead(text, text);
create or replace function public.start_self_lead(p_url text, p_name text default null, p_lang text default 'uk')
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_url text := btrim(coalesce(p_url, ''));
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'sign in first';
  end if;
  if v_url !~* '^https?://' then
    v_url := 'https://' || v_url;
  end if;
  if char_length(v_url) > 300 or v_url !~* '^https?://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]+)?([/?#].*)?$' then
    raise exception 'invalid url';
  end if;
  select l.id into v_id from leads l
   where l.user_id = auth.uid()
     and l.domain = lower(regexp_replace(regexp_replace(v_url, '^https?://(www\.)?', '', 'i'), '[/?#].*$', ''))
   limit 1;
  if v_id is not null then
    update leads set lang = case when p_lang in ('uk', 'en') then p_lang else lang end where id = v_id;
    return v_id;
  end if;
  if (select count(*) from leads where user_id = auth.uid()) >= 10 then
    raise exception 'too many startups';
  end if;
  v_name := left(coalesce(nullif(btrim(p_name), ''),
                          (select split_part(email, '@', 1) from auth.users where id = auth.uid()), 'Фаундер'), 80);
  insert into leads (founder_name, email, url, user_id, status, source, activated_at, lang)
  values (v_name, (select email from auth.users where id = auth.uid()), v_url, auth.uid(), 'active', 'self', now(),
          case when p_lang in ('uk', 'en') then p_lang else 'uk' end)
  returning id into v_id;
  return v_id;
end;
$$;

-- Чи можна запустити аналіз ліда. null — можна, інакше причина. Викликає функція analyze від імені користувача.
create or replace function public.insights_can_analyze(p_lead uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.is_insights_admin() then
    return null;
  end if;
  if auth.uid() is null or not exists (select 1 from leads where id = p_lead and user_id = auth.uid()) then
    return 'forbidden';
  end if;
  if exists (select 1 from reports where lead_id = p_lead and status in ('queued', 'running')
             and created_at > now() - interval '10 minutes') then
    return 'already running';
  end if;
  if (select count(*) from reports r join leads l on l.id = r.lead_id
       where l.user_id = auth.uid() and r.created_at > now() - interval '24 hours') >= 3 then
    return 'daily limit';
  end if;
  if (select count(*) from reports r join leads l on l.id = r.lead_id
       where l.source = 'self' and r.created_at > now() - interval '24 hours') >= 100 then
    return 'global limit';
  end if;
  return null;
end;
$$;

-- Права на таблиці для Data API. Нові таблиці в Supabase не відкриваються anon/authenticated автоматично,
-- тому видаємо лише те, що потрібно адмінці й кабінету. Які саме рядки видно, і далі вирішує RLS вище.
grant select on public.benchmarks to anon, authenticated;
grant insert, update, delete on public.benchmarks to authenticated;
grant select, insert, update, delete on public.leads, public.reports, public.assumption_overrides to authenticated;
grant select, insert, delete on public.waitlist to authenticated;
grant select on public.insights_admins, public.insights_events to authenticated;
-- service_role — серверний ключ Edge Function analyze (читає лід, пише звіт). RLS його не обмежує, але права на таблиці потрібні.
grant select, insert, update, delete on public.insights_admins, public.leads, public.reports, public.assumption_overrides,
  public.benchmarks, public.waitlist, public.insights_events to service_role;

-- Права: функції для гостей відкриті anon, решта — лише тим, хто увійшов.
revoke all on function public.issue_lead_link(uuid) from public, anon;
revoke all on function public.insights_lead_by_token(text) from public, anon, authenticated;
revoke all on function public.claim_lead(text) from public, anon;
grant execute on function public.issue_lead_link(uuid) to authenticated;
grant execute on function public.claim_lead(text) to authenticated;
grant execute on function public.get_report_by_token(text) to anon, authenticated;
grant execute on function public.log_event(text, jsonb, text, uuid) to anon, authenticated;
grant execute on function public.is_insights_admin() to anon, authenticated;
revoke all on function public.start_self_lead(text, text, text) from public, anon;
revoke all on function public.insights_can_analyze(uuid) from public, anon;
grant execute on function public.start_self_lead(text, text, text) to authenticated;
grant execute on function public.insights_can_analyze(uuid) to authenticated;
