-- Тести RLS і функцій supabase/insights.sql. Запускаються через run.sh.
create or replace function public.t_ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; end $$;
grant execute on function public.t_ok(boolean, text) to anon, authenticated;

insert into auth.users values
  ('00000000-0000-0000-0000-00000000000a', 'admin@zlit.test'),
  ('00000000-0000-0000-0000-00000000000f', 'founder@teplo.test'),
  ('00000000-0000-0000-0000-00000000000e', 'other@x.test');
insert into insights_admins (user_id, email) values ('00000000-0000-0000-0000-00000000000a', 'admin@zlit.test');

-- Адмін заводить ліда і звіт
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
insert into leads (id, founder_name, email, url) values
  ('11111111-1111-1111-1111-111111111111', 'Олена', 'founder@teplo.test', 'https://www.Teplo.app/uk?x=1');
select t_ok((select domain from leads where id = '11111111-1111-1111-1111-111111111111') = 'teplo.app', 'domain generated');
insert into reports (lead_id, status, health, profile) values
  ('11111111-1111-1111-1111-111111111111', 'ready', 65, '{"model":"B2C"}');
select issue_lead_link('11111111-1111-1111-1111-111111111111') as token \gset
select t_ok(char_length(:'token') >= 32, 'token issued');
select t_ok((select token_hash from leads limit 1) <> :'token', 'token stored only as hash');
select t_ok((select count(*) from benchmarks) = 15, 'benchmarks seeded');

-- Інший користувач не адмін
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000e', false);
select t_ok((select count(*) from leads) = 0, 'non-admin sees no leads');
select t_ok((select count(*) from reports) = 0, 'non-admin sees no reports');
do $$ begin
  perform issue_lead_link('11111111-1111-1111-1111-111111111111');
  raise exception 'FAIL: non-admin issued link';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;

-- Гість за посиланням
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false);
do $$ declare n int; begin
  select count(*) into n from leads;
  if n <> 0 then raise exception 'FAIL: anon sees leads'; end if;
exception when insufficient_privilege then null;  -- без grant для anon: ще надійніше, ніж RLS
end $$;
select t_ok(get_report_by_token('wrong-token-wrong-token') is null, 'wrong token gives null');
select t_ok((get_report_by_token(:'token') -> 'lead' ->> 'founder_name') = 'Олена', 'guest reads report by token');
select t_ok((get_report_by_token(:'token') -> 'report' ->> 'health')::int = 65, 'guest sees health');
select t_ok((get_report_by_token(:'token') -> 'lead' ->> 'lang') = 'uk', 'guest gets lead lang');
select log_event('report_viewed', '{"tab":"cmo"}', :'token');
do $$ declare n int; begin
  select count(*) into n from insights_events;
  if n <> 0 then raise exception 'FAIL: anon reads events'; end if;
exception when insufficient_privilege then null;
end $$;
do $$ begin
  insert into insights_events (name) values ('signed_up');
  raise exception 'FAIL: anon inserted event directly';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
reset role;
select t_ok((select status from leads) = 'opened', 'status opened after first view');
select t_ok((select opened_at from leads) is not null, 'opened_at set');
select t_ok((select count(*) from insights_events where lead_id is not null) = 1, 'event logged with lead');

-- Фаундер входить і привʼязує лід
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000f', false);
select t_ok((select count(*) from leads) = 0, 'founder sees nothing before claim');
select t_ok(claim_lead(:'token') = '11111111-1111-1111-1111-111111111111', 'claim returns lead');
select t_ok((select count(*) from leads) = 1, 'founder sees own lead');
select t_ok((select count(*) from reports) = 1, 'founder sees own ready report');
select t_ok(get_report_by_token(:'token') is null, 'token dead after claim');
insert into assumption_overrides (lead_id, key, value) values ('11111111-1111-1111-1111-111111111111', 'arpu', 52);
select t_ok((select count(*) from assumption_overrides) = 1, 'founder writes override');
insert into waitlist (lead_id) values ('11111111-1111-1111-1111-111111111111');

-- Чужий користувач не бачить цифр фаундера
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000e', false);
select t_ok((select count(*) from assumption_overrides) = 0, 'other user sees no overrides');
select t_ok((select count(*) from waitlist) = 0, 'other user sees no waitlist');
do $$ begin
  insert into assumption_overrides (lead_id, key, value) values ('11111111-1111-1111-1111-111111111111', 'gm', 1);
  raise exception 'FAIL: other user wrote override';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;

-- Прострочене посилання
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
insert into leads (id, founder_name, url) values ('22222222-2222-2222-2222-222222222222', 'Максим', 'https://agro.example');
insert into reports (lead_id, status) values ('22222222-2222-2222-2222-222222222222', 'ready');
select issue_lead_link('22222222-2222-2222-2222-222222222222') as token2 \gset
update leads set token_expires_at = now() - interval '1 minute' where id = '22222222-2222-2222-2222-222222222222';
reset role;
set role anon;
select t_ok(get_report_by_token(:'token2') is null, 'expired token gives null');
reset role;

-- Самостійний старт: фаундер сам створює лід і запускає аналіз (з лімітами)
set role anon;
do $$ begin
  perform start_self_lead('https://x.example');
  raise exception 'FAIL: anon created lead';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000e', false);
select start_self_lead('www.Ledger.example/pricing', 'Ігор') as self_lead \gset
select t_ok((select source from leads where id = :'self_lead') = 'self', 'self lead source');
select t_ok((select status from leads where id = :'self_lead') = 'active', 'self lead active');
select t_ok((select domain from leads where id = :'self_lead') = 'ledger.example', 'self lead domain');
select t_ok(start_self_lead('https://ledger.example') = :'self_lead', 'same domain reuses lead');
select t_ok((select lang from leads where id = :'self_lead') = 'uk', 'default lang uk');
select t_ok(start_self_lead('https://ledger.example', null, 'en') = :'self_lead', 'reuse with lang');
select t_ok((select lang from leads where id = :'self_lead') = 'en', 'lang updated to en');
do $$ begin
  perform start_self_lead('not a url');
  raise exception 'FAIL: bad url accepted';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
select t_ok(insights_can_analyze(:'self_lead') is null, 'owner can analyze');
select t_ok(insights_can_analyze('11111111-1111-1111-1111-111111111111') = 'forbidden', 'cannot analyze foreign lead');
reset role;
insert into reports (lead_id, version, status) values (:'self_lead', 1, 'running');
set role authenticated;
select t_ok(insights_can_analyze(:'self_lead') = 'already running', 'no parallel runs');
reset role;
update reports set status = 'ready' where lead_id = :'self_lead';
insert into reports (lead_id, version, status) values (:'self_lead', 2, 'failed'), (:'self_lead', 3, 'ready');
set role authenticated;
select t_ok(insights_can_analyze(:'self_lead') = 'daily limit', 'daily limit 3');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-00000000000a', false);
select t_ok(insights_can_analyze(:'self_lead') is null, 'admin has no limit');
reset role;

-- service_role (Edge Function analyze) читає лід і пише звіт
reset role;
set role service_role;
select t_ok((select count(*) from leads) >= 1, 'service_role reads leads');
insert into reports (lead_id, version, status) select id, 99, 'running' from leads limit 1;
update reports set status = 'failed' where version = 99;
update leads set status = status;
select t_ok((select count(*) from benchmarks) = 15, 'service_role reads benchmarks');
reset role;

