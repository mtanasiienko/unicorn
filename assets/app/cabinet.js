// Кабінет фаундера Zlit Insights (етапи 5–6).
// Хто дивиться:
//   1) увійшов — бачить свої ліди і звіти через RLS (leads.user_id = auth.uid());
//   2) гість з персональним посиланням — токен у localStorage (його кладе /r/), звіт через rpc get_report_by_token;
//   3) ні того, ні іншого — перший екран з полем URL: фаундер входить і сам запускає аналіз (функція analyze,
//      лід створює rpc start_self_lead, ліміти — insights_can_analyze у supabase/insights.sql).
// Після входу з токеном викликаємо claim_lead: звіт привʼязується до акаунта, посилання перестає діяти.
import { createSb } from './config.js';
import { reportModel, SIGNAL_LABEL, money, esc } from './report.js';
import { TARGETS } from './calc.js';

const sb = createSb();
const $ = (id) => document.getElementById(id);
const PENDING_KEY = 'zlit_insights_pending_url', POLL_MS = 3000, POLL_MAX = 40;
const TOKEN_KEY = 'zlit_insights_token', CONSENT_KEY = 'zlit_insights_consent', TARGET_KEY = 'zlit_insights_target';

const A_LABEL = {
  arpu: ['ARPU', 'середній дохід з клієнта за місяць', '$'], gm: ['Валова маржа', 'GM', '%'], churn: ['Відтік', 'churn на місяць', '%'],
  v2s: ['Візит → реєстрація', 'конверсія лендінгу', '%'], s2p: ['Реєстрація → оплата', 'конверсія в платних', '%'], cac: ['CAC', 'вартість залучення клієнта', '$'],
};
const AREA = { messaging: 'Messaging', funnel: 'Воронка', tracking: 'Tracking', channels: 'Канали', pricing: 'Ціни', unit: 'Юніт-економіка' };

const st = { mode: null, token: null, user: null, lead: null, report: null, overrides: {}, bench: [], tab: 'cmo', target: 10000, editing: false };

function show(view) { for (const v of ['loading', 'expired', 'start', 'analyzing', 'failed', 'report']) $('v-' + v).classList.toggle('hidden', v !== view); }
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3200);
}
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' }) : '');
const fmtNum = (x) => Math.round(x).toLocaleString('uk-UA');
const dec = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d).replace('.', ',') : '—');
const pill = (s) => (s ? '<span class="pill ' + s + '">' + SIGNAL_LABEL[s] + '</span>' : '<span class="pill n">Немає даних</span>');
const readToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
const dropToken = () => { try { localStorage.removeItem(TOKEN_KEY); } catch { /* приватний режим */ } };

function track(name, props = {}) {
  const args = { p_name: name, p_props: props };
  if (st.mode === 'guest') args.p_token = st.token; else if (st.lead) args.p_lead = st.lead.id;
  sb.rpc('log_event', args).then(() => {}, () => {}); // аналітика не має ламати кабінет
}

// ========= Завантаження =========
async function boot() {
  show('loading');
  const { data: { session } } = await sb.auth.getSession();
  st.user = session ? session.user : null;
  st.token = readToken();
  $('who').textContent = st.user ? st.user.email || '' : '';
  $('signout').classList.toggle('hidden', !st.user);
  $('signin-top').classList.toggle('hidden', !!st.user);

  const bench = await sb.from('benchmarks').select('*');
  st.bench = bench.data || [];

  if (st.user) {
    await applyConsent();
    if (st.token) await claim();
    const pending = takePending();
    if (pending) return startSelf(pending);
    if (await loadOwn()) return render();
    if (st.view) return; // аналізується або не вдався
  }
  if (st.token && !st.user) {
    const { data, error } = await sb.rpc('get_report_by_token', { p_token: st.token });
    if (!error && data && data.report) {
      st.mode = 'guest';
      st.lead = data.lead; st.report = data.report;
      st.overrides = numify(data.overrides);
      st.target = savedTarget(data.lead.target_mrr);
      if (sessionStorage.getItem('zlit_insights_opened')) { sessionStorage.removeItem('zlit_insights_opened'); track('link_opened'); }
      track('report_viewed', { as: 'guest' });
      return render();
    }
    dropToken();
    return show('expired');
  }
  $('st-have').classList.toggle('hidden', !!st.user);
  show('start');
  if (!st.user) track('gate_shown', { reason: 'start_screen' });
}

async function applyConsent() {
  let consent = false;
  try { consent = localStorage.getItem(CONSENT_KEY) === '1'; localStorage.removeItem(CONSENT_KEY); } catch { /* немає сховища */ }
  if (consent) await sb.auth.updateUser({ data: { benchmark_consent: true } });
}

async function claim() {
  const { error } = await sb.rpc('claim_lead', { p_token: st.token });
  dropToken();
  if (error) { toast('Посилання вже не діє. Показуємо звіти вашого акаунта'); return; }
  st.justClaimed = true;
}

async function loadOwn() {
  st.view = null;
  const leads = await sb.from('leads').select('id, founder_name, url, domain, target_mrr, status, source').eq('user_id', st.user.id).order('created_at', { ascending: false });
  if (leads.error || !leads.data || !leads.data.length) return false;
  const lead = leads.data[0];
  const [reps, ov] = await Promise.all([
    sb.from('reports').select('id, version, status, error, profile, findings, signals, actions, health, created_at, finished_at').eq('lead_id', lead.id).order('version', { ascending: false }).limit(5),
    sb.from('assumption_overrides').select('key, value').eq('lead_id', lead.id),
  ]);
  const all = reps.data || [];
  const latest = all[0], ready = all.find((r) => r.status === 'ready');
  st.mode = 'owner'; st.lead = lead;
  if (latest && (latest.status === 'running' || latest.status === 'queued')) { showAnalyzing(); poll(); return false; }
  if (!ready) {
    if (latest && latest.status === 'failed') { showFailed(latest.error); return false; }
    return false;
  }
  st.report = ready;
  st.lastError = latest.status === 'failed' ? latest.error : null;
  st.overrides = {};
  for (const o of ov.data || []) st.overrides[o.key] = Number(o.value);
  st.target = savedTarget(lead.target_mrr);
  if (st.justClaimed) { track('signed_up'); toast('Кабінет збережено у вашому акаунті'); st.justClaimed = false; }
  track('report_viewed', { as: 'owner' });
  return true;
}

// ========= Самостійний аналіз =========
const normUrl = (v) => { const x = v.trim(); return /^https?:\/\//i.test(x) ? x : 'https://' + x; };
function validUrl(v) {
  try { const u = new URL(normUrl(v)); return /\.[a-z]{2,}$/i.test(u.hostname) && !/^(localhost|[\d.]+)$/i.test(u.hostname) ? u.toString() : null; } catch { return null; }
}
function takePending() {
  try { const v = localStorage.getItem(PENDING_KEY); localStorage.removeItem(PENDING_KEY); return v; } catch { return null; }
}
const domainOf = (url) => new URL(url).hostname.replace(/^www\./, '');

$('f-start').addEventListener('submit', (e) => {
  e.preventDefault();
  $('st-err').textContent = '';
  const url = validUrl($('st-url').value);
  if (!url) { $('st-err').textContent = 'Перевірте адресу, наприклад teplo.app'; $('st-url').focus(); return; }
  if (!st.user) {
    try { localStorage.setItem(PENDING_KEY, url); } catch { /* немає сховища */ }
    return openGate('start');
  }
  startSelf(url);
});

async function startSelf(url) {
  show('analyzing'); $('an-domain').textContent = domainOf(url);
  const name = (st.user.user_metadata && (st.user.user_metadata.full_name || st.user.user_metadata.name)) || null;
  const { data: leadId, error } = await sb.rpc('start_self_lead', { p_url: url, p_name: name });
  if (error) { show('start'); $('st-url').value = url; $('st-err').textContent = 'Не вдалося почати: ' + startError(error.message); return; }
  st.mode = 'owner'; st.lead = { id: leadId, domain: domainOf(url) };
  track('self_started', { domain: st.lead.domain });
  await runAnalysis();
}
const startError = (m) => (/invalid url/.test(m) ? 'адреса не схожа на сайт' : /too many/.test(m) ? 'у кабінеті вже 10 стартапів' : m);

async function runAnalysis() {
  showAnalyzing();
  const { error } = await sb.functions.invoke('analyze', { body: { lead_id: st.lead.id } });
  if (error) {
    let msg = error.message, code = '';
    try { const b = await error.context.json(); msg = b.error || msg; code = b.code || ''; } catch { /* немає тіла */ }
    if (code === 'already running') return poll();
    if (st.report) { show('report'); render(); return toast(msg); }
    return showFailed(msg);
  }
  poll();
}

function showAnalyzing() { $('an-domain').textContent = st.lead.domain || ''; show('analyzing'); }
function showFailed(msg) { st.view = 'failed'; $('fl-msg').textContent = msg || 'Невідома помилка'; show('failed'); }

function poll() {
  st.view = 'analyzing';
  let n = 0;
  const tick = async () => {
    n += 1;
    const { data } = await sb.from('reports').select('status, error').eq('lead_id', st.lead.id).order('version', { ascending: false }).limit(1).maybeSingle();
    if (data && data.status === 'ready') { st.report = null; if (await loadOwn()) render(); return; }
    if (data && data.status === 'failed') return showFailed(data.error);
    if (n < POLL_MAX) setTimeout(tick, POLL_MS); else showFailed('Аналіз триває задовго. Оновіть сторінку за кілька хвилин.');
  };
  setTimeout(tick, POLL_MS);
}

$('fl-retry').addEventListener('click', () => runAnalysis());
$('fl-other').addEventListener('click', () => { $('st-have').classList.add('hidden'); show('start'); $('st-url').focus(); });

function numify(o) { const out = {}; for (const [k, v] of Object.entries(o || {})) out[k] = Number(v); return out; }
function savedTarget(def) {
  const t = Number(localStorage.getItem(TARGET_KEY));
  return TARGETS.includes(t) ? t : TARGETS.includes(def) ? def : 10000;
}

// ========= Звіт =========
function render() {
  const { lead, report: rep } = st;
  const m = reportModel(rep, st.bench, st.overrides, st.target);
  const p = rep.profile || {}, s = rep.signals || {}, f = rep.findings || {};
  const first = (lead.founder_name || '').split(' ')[0];
  const guest = st.mode === 'guest';
  const confirmed = localStorage.getItem('zlit_profile_ok_' + rep.id) === '1';

  $('v-report').innerHTML =
    '<section class="card accent no-print" aria-labelledby="w-h">' +
      '<h1 id="w-h" style="font-size:26px">' + (first ? esc(first) + ', ваш' : 'Ваш') + ' кабінет готовий</h1>' +
      '<p class="muted" style="margin:6px 0 0">Ми проаналізували ' + esc(lead.domain) + ' так, як це зробили б ваші CFO і CMO. Нижче те, що видно з лендінгу, і цифри, з яких варто почати.</p>' +
      '<div class="steps">' +
        '<div class="step"><b>1. Перевірте профіль</b>Модель і категорія визначають бенчмарки.</div>' +
        '<div class="step"><b>2. Внесіть свої цифри</b>Хоча б ARPU, відтік і CAC: точність зросте.</div>' +
        '<div class="step"><b>3. Візьміть 3 дії в роботу</b>Вони дадуть найбільший приріст Health Score.</div>' +
      '</div></section>' +

    '<div class="row" style="justify-content:space-between">' +
      '<div><h2 style="font-size:24px">' + esc(lead.domain) + '</h2>' +
      '<p class="small muted" style="margin:4px 0 0">Звіт від ' + fmtDate(rep.finished_at) + ' · точність ' + m.accuracy + ' цифр від вас' +
        (guest ? '' : ' · збережено у вашому акаунті') + '</p></div>' +
      '<div class="row no-print">' +
        (guest ? '<button class="btn" type="button" data-gate="save">Зберегти кабінет</button>' : '') +
        (guest ? '' : '<button class="btn ghost" type="button" id="rerun">Оновити аналіз</button>') +
        '<button class="btn ghost" type="button" id="pdf">Завантажити PDF</button></div></div>' +
    (st.lastError ? '<p class="err no-print" role="status">Останній повторний аналіз не вдався: ' + esc(st.lastError) + ' Показуємо попередній звіт.</p>' : '') +

    '<div class="cols">' +
      '<section class="card" aria-labelledby="hs-h"><h3 id="hs-h" class="muted small" style="font-weight:600">Health Score</h3>' +
        '<div class="score">' + m.health + ' <span style="font-size:18px" class="muted">/ 100</span></div>' +
        '<table style="margin-top:8px"><tbody>' +
          sigRow('Юніт-економіка', m.signals.unit, 'LTV:CAC ' + dec(m.ue.ratio) + '×') +
          sigRow('Messaging', s.messaging && s.messaging.signal, s.messaging ? s.messaging.score + ' / 100' : '') +
          sigRow('Воронка і CTA', s.funnel && s.funnel.signal, s.funnel ? s.funnel.steps_to_pay + ' кроки до оплати' : '') +
          sigRow('Tracking', s.tracking && s.tracking.signal, (s.tracking && s.tracking.found || []).join(', ') || 'нічого не знайдено') +
          sigRow('Канали', s.channels && s.channels.signal, ((f.socials || []).length + (f.blog ? 1 : 0)) + ' знайдено') +
        '</tbody></table>' +
        '<details style="margin-top:10px"><summary>Як рахується</summary><p class="small muted">Пʼять сигналів з вагами: юніт-економіка 30, messaging 20, воронка 20, tracking 15, канали 15. Зелений дає 100 балів, жовтий 50, червоний 0.</p></details>' +
      '</section>' +
      '<section class="card" aria-labelledby="t3-h"><h3 id="t3-h" style="font-size:18px">Три дії на цей тиждень</h3><ol class="list">' +
        (rep.actions || []).map((a) => '<li><b>' + esc(a.title) + '</b> <span class="pill n">' + esc(AREA[a.area] || a.area) + '</span><br><span class="small muted">' + esc(a.why) + '</span></li>').join('') +
      '</ol></section>' +
    '</div>' +

    '<section class="card" aria-labelledby="pr-h"><div class="row" style="justify-content:space-between">' +
      '<div><h3 id="pr-h" style="font-size:16px">Як ми вас бачимо</h3>' +
      '<p class="small" style="margin:6px 0 0">' + esc(p.summary || '') + '</p>' +
      '<div class="row small" style="margin-top:8px">' + ['category', 'model', 'gtm', 'segment'].map((k) => p[k] ? '<span class="pill b">' + esc(p[k]) + '</span>' : '').join('') + '</div></div>' +
      '<div class="row no-print">' + (confirmed ? '<span class="pill g">Профіль підтверджено</span>' :
        '<button class="btn small" type="button" id="prof-ok">Так, усе вірно</button>') +
        '<a class="btn ghost small" id="prof-fix" href="mailto:hello@veritess.com?subject=' + encodeURIComponent('Виправити профіль: ' + lead.domain) + '">Щось не так</a></div>' +
    '</div></section>' +

    '<div class="tabs" role="tablist" aria-label="Розділи звіту">' +
      '<button class="tab" role="tab" id="tab-cmo" aria-controls="pane-cmo" aria-selected="' + (st.tab === 'cmo') + '" data-tab="cmo">CMO</button>' +
      '<button class="tab" role="tab" id="tab-cfo" aria-controls="pane-cfo" aria-selected="' + (st.tab === 'cfo') + '" data-tab="cfo">CFO</button></div>' +

    '<div id="pane-cmo" data-pane class="grid' + (st.tab === 'cmo' ? '' : ' hidden') + '" role="tabpanel" aria-labelledby="tab-cmo">' + cmoPane(s, f) + '</div>' +
    '<div id="pane-cfo" data-pane class="grid' + (st.tab === 'cfo' ? '' : ' hidden') + '" role="tabpanel" aria-labelledby="tab-cfo">' + cfoPane(m) + '</div>' +
    '<p class="small muted print-only">Zlit Insights · zlit.io · звіт для ' + esc(lead.domain) + '</p>';

  show('report');
  bind(m);
}

function sigRow(name, sig, note) {
  return '<tr><td>' + name + '</td><td>' + pill(sig) + '</td><td class="small muted">' + esc(note) + '</td></tr>';
}

function cmoPane(s, f) {
  const checks = (s.messaging && s.messaging.checks) || [];
  const fn = s.funnel || {};
  const trackers = f.trackers || [];
  const has = (kind) => trackers.some((t) => t.kind === kind);
  return '<div class="cols">' +
    '<section class="card"><div class="row" style="justify-content:space-between"><h3 style="font-size:18px">Messaging</h3>' + pill(s.messaging && s.messaging.signal) + '</div>' +
      '<p class="small muted">Перший екран і тексти лендінгу: ' + (s.messaging ? s.messaging.score : '—') + ' / 100.</p>' +
      '<div>' + (checks.length ? checks.map((c) => '<div class="chk"><span class="dot ' + (c.pass ? 'ok' : 'no') + '" aria-hidden="true">' + (c.pass ? '✓' : '✕') + '</span>' +
        '<div><b class="small">' + esc(c.label) + '</b><br><span class="small muted">' + esc(c.note) + '</span></div></div>').join('') : '<p class="muted small">Перевірок немає.</p>') + '</div></section>' +
    '<div class="grid">' +
      '<section class="card"><div class="row" style="justify-content:space-between"><h3 style="font-size:18px">Воронка і CTA</h3>' + pill(fn.signal) + '</div>' +
        '<p class="small">Головний CTA: <b>' + esc(fn.primary_cta || 'не знайдено') + '</b>' + (fn.steps_to_pay ? ' · кроків до оплати: <b>' + fn.steps_to_pay + '</b>' : '') + '</p>' +
        (fn.summary ? '<p class="small muted">' + esc(fn.summary) + '</p>' : '') +
        ((fn.friction || []).length ? '<ul class="list small">' + fn.friction.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') + '</section>' +
      '<section class="card"><div class="row" style="justify-content:space-between"><h3 style="font-size:18px">Tracking</h3>' + pill(s.tracking && s.tracking.signal) + '</div>' +
        '<p class="small">' + (trackers.length ? 'Знайдено: <b>' + esc(trackers.map((t) => t.name).join(', ')) + '</b>' : 'На лендінгу не знайдено жодного трекера.') + '</p>' +
        '<p class="small muted">' + (has('ads') ? 'Рекламний піксель є, CAC можна рахувати по каналах.' : 'Немає рекламного пікселя (Meta, Google Ads, LinkedIn): без нього не порахувати CAC по каналах.') + '</p></section>' +
      '<section class="card"><div class="row" style="justify-content:space-between"><h3 style="font-size:18px">Канали</h3>' + pill(s.channels && s.channels.signal) + '</div>' +
        '<p class="small">' + ((f.socials || []).length ? 'Соцмережі: <b>' + esc(f.socials.join(', ')) + '</b>' : 'Посилань на соцмережі не знайдено.') + (f.blog ? ' · є блог' : ' · блогу не знайдено') + '</p></section>' +
      '<section class="card"><h3 style="font-size:18px">Ціни</h3>' +
        '<p class="small">' + ((f.prices || []).length ? 'Тарифи на сайті: <b>' + esc(f.prices.map((x) => '$' + x).join(', ')) + '</b> · ARPU ≈ <b>' + money(f.arpu) + '</b> (60/30/10 від найдешевшого)' : 'Цін на сайті не знайдено. ARPU взято з бенчмарку, впишіть свій на вкладці CFO.') + '</p>' +
        '<p class="small muted">' + (f.trial ? 'Є безкоштовний trial.' : 'Trial не знайдено.') + '</p></section>' +
    '</div></div>';
}

function cfoPane(m) {
  const ue = m.ue, fu = m.funnel;
  const guest = st.mode === 'guest';
  const unitTxt = { g: 'Економіка сходиться: LTV втричі більший за CAC і окупність до року.', y: 'Економіка на межі: або LTV:CAC нижче 3×, або окупність довша за рік.', r: 'Економіка не сходиться: клієнт коштує більше, ніж приносить.' };
  return '<section class="card"><div class="row" style="justify-content:space-between"><h3 style="font-size:18px">Юніт-економіка</h3>' + pill(m.signals.unit) + '</div>' +
      '<p class="small muted">' + unitTxt[m.signals.unit] + '</p>' +
      '<div class="kpis">' +
        kpi('LTV', money(ue.ltv), 'ARPU × маржа ÷ відтік') + kpi('Допустимий CAC', money(ue.cacMax), 'LTV ÷ 3') +
        kpi('LTV:CAC', dec(ue.ratio) + '×', 'норма від 3×') + kpi('Окупність CAC', Number.isFinite(ue.payback) ? dec(ue.payback) + ' міс' : '—', 'CAC ÷ (ARPU × маржа), норма до 12') +
      '</div>' +
      '<h4 style="margin:18px 0 6px">Припущення</h4>' +
      '<p class="small muted" style="margin:0 0 8px">' + (m.assumptions.some((a) => a.founder) ? 'Де немає ваших цифр, беремо' : 'Поки ви не внесли свої цифри, беремо') + ' медіану бенчмарку для вашої моделі (' + esc(m.model) + ').</p>' +
      '<div class="scroll"><table><thead><tr><th>Показник</th><th>Значення</th><th>Діапазон ринку</th><th>Джерело</th></tr></thead><tbody>' +
        m.assumptions.map((a) => {
          const [name, hint, unit] = A_LABEL[a.key];
          const val = unit === '$' ? '$' + fmtNum(a.value) : dec(a.value, a.value % 1 ? 1 : 0) + '%';
          const cell = st.editing
            ? '<input class="num-in" type="number" min="0" step="any" inputmode="decimal" data-key="' + a.key + '" value="' + (a.founder ? a.value : '') + '" placeholder="' + a.value + '" aria-label="' + name + '">'
            : '<b>' + val + '</b>';
          return '<tr><td>' + name + '<br><span class="small muted">' + hint + '</span></td><td>' + cell + '</td><td class="small muted">' + esc(a.range) + '</td>' +
            '<td>' + (a.founder ? '<span class="pill g">ваші дані</span>' : '<span class="pill n">' + esc(a.src) + '</span>') + '</td></tr>';
        }).join('') +
      '</tbody></table></div>' +
      '<div class="row no-print" style="margin-top:12px">' +
        (st.editing ? '<button class="btn" type="button" id="a-save">Зберегти цифри</button><button class="btn ghost" type="button" id="a-cancel">Скасувати</button><span class="small muted">Порожнє поле повертає бенчмарк.</span>'
          : (guest ? '<button class="btn" type="button" data-gate="edit">Внести свої цифри</button>' : '<button class="btn" type="button" id="a-edit">Внести свої цифри</button>')) +
      '</div></section>' +

    '<section class="card"><div class="row" style="justify-content:space-between"><h3 style="font-size:18px">Зворотна воронка</h3>' +
      '<div class="seg no-print" role="group" aria-label="Ціль MRR">' + TARGETS.map((t) => '<button type="button" data-target="' + t + '" aria-pressed="' + (t === st.target) + '">$' + t / 1000 + 'K</button>').join('') + '</div></div>' +
      '<p class="small muted">Що потрібно щомісяця, щоб за 12 місяців вийти на <b>' + money(st.target) + ' MRR</b> з урахуванням відтоку.</p>' +
      '<div class="kpis">' +
        kpi('Відвідувачів на місяць', fmtNum(fu.visitors), 'реєстрації ÷ конверсія лендінгу') + kpi('Реєстрацій на місяць', fmtNum(fu.signups), 'нові платні ÷ конверсія в оплату') +
        kpi('Нових платних на місяць', fmtNum(fu.newPaid), 'приріст плюс заміна відтоку') + kpi('Бюджет на залучення', money(fu.budget) + '/міс', 'нові платні × CAC') +
      '</div><p class="small muted" style="margin:10px 0 0">Потрібно ' + fmtNum(fu.customers) + ' платних клієнтів при ARPU ' + money(m.assumptions[0].value) + '.</p></section>';
}

function kpi(label, value, how) {
  return '<div class="kpi"><span class="small muted">' + label + '</span><b>' + value + '</b><details><summary>Як пораховано</summary><span class="small muted">' + how + '</span></details></div>';
}

// ========= Дії =========
function bind() {
  const root = $('v-report');
  root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
    if (st.tab === b.dataset.tab) return;
    st.tab = b.dataset.tab; track('tab_switched', { tab: st.tab }); render();
    $('tab-' + st.tab).focus();
  }));
  root.querySelectorAll('[data-target]').forEach((b) => b.addEventListener('click', () => {
    st.target = Number(b.dataset.target);
    try { localStorage.setItem(TARGET_KEY, String(st.target)); } catch { /* немає сховища */ }
    render();
  }));
  root.querySelectorAll('[data-gate]').forEach((b) => b.addEventListener('click', () => openGate(b.dataset.gate)));
  $('pdf').addEventListener('click', () => {
    if (st.mode === 'guest') return openGate('pdf');
    track('pdf_exported'); window.print();
  });
  const rr = $('rerun');
  if (rr) rr.addEventListener('click', () => { track('analysis_rerun'); runAnalysis(); });
  const ok = $('prof-ok');
  if (ok) ok.addEventListener('click', () => {
    localStorage.setItem('zlit_profile_ok_' + st.report.id, '1'); track('profile_confirmed'); render();
  });
  const edit = $('a-edit');
  if (edit) edit.addEventListener('click', () => { st.editing = true; render(); root.querySelector('.num-in').focus(); });
  const cancel = $('a-cancel');
  if (cancel) cancel.addEventListener('click', () => { st.editing = false; render(); });
  const save = $('a-save');
  if (save) save.addEventListener('click', saveAssumptions);
}

async function saveAssumptions() {
  const up = [], del = [];
  for (const el of $('v-report').querySelectorAll('.num-in')) {
    const k = el.dataset.key, raw = el.value.trim();
    if (raw === '') { if (st.overrides[k] !== undefined) del.push(k); continue; }
    const v = Number(raw.replace(',', '.'));
    if (!Number.isFinite(v) || v < 0 || v > 1000000 || (A_LABEL[k][2] === '%' && v > 100)) { toast('Перевірте значення: ' + A_LABEL[k][0]); el.focus(); return; }
    if (st.overrides[k] !== v) up.push({ lead_id: st.lead.id, key: k, value: v });
  }
  $('a-save').disabled = true;
  const res = [];
  if (up.length) res.push(await sb.from('assumption_overrides').upsert(up, { onConflict: 'lead_id,key' }));
  if (del.length) res.push(await sb.from('assumption_overrides').delete().eq('lead_id', st.lead.id).in('key', del));
  const err = res.find((r) => r.error);
  if (err) { toast('Не вдалося зберегти: ' + err.error.message); $('a-save').disabled = false; return; }
  for (const r of up) st.overrides[r.key] = r.value;
  for (const k of del) delete st.overrides[k];
  if (up.length || del.length) track('assumption_edited', { keys: up.map((r) => r.key).concat(del) });
  st.editing = false;
  toast('Цифри збережено, звіт перераховано');
  render();
}

// ========= Вхід (gate) =========
const GATE_WHY = {
  save: 'Збережіть кабінет, щоб повертатися до звіту будь-коли, навіть коли посилання перестане діяти.',
  edit: 'Щоб внести свої цифри і перерахувати економіку, увійдіть. Звіт привʼяжеться до вашого акаунта.',
  pdf: 'PDF доступний після входу. Це безкоштовно, звіт привʼяжеться до вашого акаунта.',
  start: 'Увійдіть, і аналіз почнеться одразу. Це безкоштовно, звіт збережеться у вашому кабінеті.',
  expired: 'Увійдіть акаунтом, до якого привʼязали кабінет.', none: 'Увійдіть акаунтом, до якого привʼязали кабінет.',
};
function openGate(reason) {
  $('g-why').textContent = GATE_WHY[reason] || GATE_WHY.save;
  $('g-h').textContent = reason === 'start' ? 'Увійдіть, щоб отримати звіт' : st.mode === 'guest' ? 'Збережіть кабінет' : 'Вхід у кабінет';
  $('g-consent').parentElement.classList.toggle('hidden', st.mode !== 'guest' && reason !== 'start');
  $('g-msg').textContent = '';
  $('gate').classList.remove('hidden'); $('shade').classList.remove('hidden');
  $('g-google').focus();
  if (st.mode === 'guest' || reason === 'start') track('gate_shown', { reason });
}
function closeGate() { $('gate').classList.add('hidden'); $('shade').classList.add('hidden'); }
function rememberConsent() { try { localStorage.setItem(CONSENT_KEY, $('g-consent').checked ? '1' : '0'); } catch { /* немає сховища */ } }
const redirectTo = () => location.origin + '/app/';

$('g-google').addEventListener('click', () => { rememberConsent(); sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirectTo() } }); });
$('g-form').addEventListener('submit', async (e) => {
  e.preventDefault(); rememberConsent();
  const { error } = await sb.auth.signInWithOtp({ email: $('g-email').value.trim(), options: { emailRedirectTo: redirectTo() } });
  $('g-msg').textContent = error ? 'Не вдалося надіслати: ' + error.message : 'Готово. Відкрийте лист у цьому ж браузері і перейдіть за посиланням.';
});
$('g-later').addEventListener('click', closeGate);
$('shade').addEventListener('click', closeGate);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeGate(); });
document.querySelectorAll('main [data-gate]').forEach((b) => b.addEventListener('click', () => openGate(b.dataset.gate)));
$('signin-top').addEventListener('click', () => openGate(st.mode === 'guest' ? 'save' : 'none'));
$('signout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
sb.auth.onAuthStateChange((ev, session) => {
  if (ev === 'SIGNED_IN' && session && (!st.user || st.user.id !== session.user.id)) { closeGate(); boot(); }
});

boot();
