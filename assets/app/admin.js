// Адмінка кабінету Zlit Insights (етап 4): ліди, генерація звіту, перевірка, персональне посилання.
// Доступ: вхід через Supabase Auth + запис у insights_admins (supabase/insights.md). Усе інше захищає RLS.
import { createSb, linkFor } from './config.js';
import { reportModel, SIGNAL_LABEL, money, esc } from './report.js';

const sb = createSb();
const $ = (id) => document.getElementById(id);
const STATUS = {
  new: ['Новий фаундер', 'n'], analyzing: ['Аналізується', 'b'], review: ['Готово до перевірки', 'y'],
  sent: ['Надіслано', 'b'], opened: ['Відкрив кабінет', 'g'], active: ['Активувався', 'g'],
};
const PROFILE_OPTS = { model: ['B2C', 'B2B-SMB', 'B2B-MM'], gtm: ['PLG', 'Sales-led', 'Hybrid'], segment: ['Consumer', 'SMB', 'Mid-market'] };
const POLL_MS = 3000, POLL_MAX = 40;

const state = { leads: [], reports: {}, bench: [], overrides: {}, polling: new Set() };

function show(view) {
  for (const v of ['loading', 'signin', 'denied', 'admin']) $('v-' + v).classList.toggle('hidden', v !== view);
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 3200);
}
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' }) : '');
const normUrl = (s) => { const v = s.trim(); return /^https?:\/\//i.test(v) ? v : 'https://' + v; };

// ========= Вхід =========
const authError = (m) => (/rate limit/i.test(m) ? 'забагато листів за короткий час. Спробуйте через годину або відкрийте посилання з попереднього листа' : m);
async function boot() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) { show('signin'); return; }
  $('who').textContent = session.user.email || '';
  $('signout').classList.remove('hidden');
  const { data: isAdmin, error } = await sb.rpc('is_insights_admin');
  if (error || isAdmin !== true) { show('denied'); return; }
  show('admin');
  await load();
}

$('f-signin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('si-email').value.trim();
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
  $('si-msg').textContent = error ? 'Не вдалося надіслати: ' + authError(error.message) : 'Готово. Відкрийте лист і перейдіть за посиланням.';
});
$('signout').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' && !$('v-signin').classList.contains('hidden')) boot(); });

// ========= Дані =========
async function load() {
  const [leads, reports, bench, ov] = await Promise.all([
    sb.from('leads').select('id, founder_name, email, url, domain, source, lang, status, target_mrr, created_at, sent_at, opened_at, token_expires_at').order('created_at', { ascending: false }),
    sb.from('reports').select('id, lead_id, version, status, profile, findings, signals, actions, error, finished_at').order('version', { ascending: false }),
    sb.from('benchmarks').select('*'),
    sb.from('assumption_overrides').select('lead_id, key, value'),
  ]);
  const err = leads.error || reports.error || bench.error || ov.error;
  if (err) { $('a-err').textContent = 'Не вдалося завантажити дані: ' + err.message; return; }
  state.leads = leads.data;
  state.reports = {};
  for (const r of reports.data) if (!state.reports[r.lead_id]) state.reports[r.lead_id] = r; // остання версія
  state.bench = bench.data;
  state.overrides = {};
  for (const o of ov.data) (state.overrides[o.lead_id] = state.overrides[o.lead_id] || {})[o.key] = Number(o.value);
  render();
  for (const l of state.leads) if (l.status === 'analyzing') poll(l.id);
}

function modelFor(lead) {
  const r = state.reports[lead.id];
  return r && r.status === 'ready' ? reportModel(r, state.bench, state.overrides[lead.id], lead.target_mrr) : null;
}

function healthCell(lead) {
  const r = state.reports[lead.id];
  if (!r) return '<span class="muted">—</span>';
  if (r.status === 'failed') return '<span class="pill r" title="' + esc(r.error) + '">Помилка</span>';
  if (r.status !== 'ready') return '<span class="muted">…</span>';
  const m = modelFor(lead);
  return '<b>' + m.health + '</b><span class="muted"> / 100</span>';
}

function render() {
  const q = $('q').value.trim().toLowerCase(), f = $('fstatus').value;
  const rows = state.leads.filter((l) => (!f || l.status === f) && (!q || (l.founder_name + ' ' + l.domain).toLowerCase().includes(q)));
  $('count').textContent = state.leads.length ? '· ' + state.leads.length : '';
  $('empty').classList.toggle('hidden', state.leads.length > 0);
  $('rows').innerHTML = rows.map((l) => {
    const [label, tone] = STATUS[l.status] || [l.status, 'n'];
    const r = state.reports[l.id];
    return '<tr data-id="' + l.id + '">' +
      '<td><b>' + esc(l.founder_name) + '</b>' + (l.source === 'self' ? ' <span class="pill n" title="Запустив аналіз сам">сам</span>' : '') + (l.lang === 'en' ? ' <span class="pill n" title="Кабінет і звіт англійською">EN</span>' : '') + '<br><span class="small muted">' + esc(l.email || '') + '</span></td>' +
      '<td><a href="' + esc(l.url) + '" target="_blank" rel="noopener">' + esc(l.domain) + '</a></td>' +
      '<td>' + healthCell(l) + '</td>' +
      '<td><span class="pill ' + tone + '">' + label + '</span></td>' +
      '<td class="small muted">' + fmtDate(l.created_at) + '</td>' +
      '<td style="text-align:right;white-space:nowrap">' +
        (r && r.status === 'ready' ? '<button class="btn small" data-act="open" type="button">Звіт і посилання</button> ' : '') +
        (l.status !== 'analyzing' ? '<button class="btn ghost small" data-act="rerun" type="button">' + (r ? 'Повторити аналіз' : 'Аналізувати') + '</button>' : '') +
      '</td></tr>';
  }).join('');
}

$('rows').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const id = b.closest('tr').dataset.id;
  if (b.dataset.act === 'open') openPanel(id);
  if (b.dataset.act === 'rerun') runAnalysis(id);
});
$('q').addEventListener('input', render);
$('fstatus').addEventListener('change', render);
$('fstatus').insertAdjacentHTML('beforeend', Object.entries(STATUS).map(([k, [l]]) => '<option value="' + k + '">' + l + '</option>').join(''));

// ========= Новий лід і аналіз =========
$('f-add').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('a-err').textContent = '';
  const url = normUrl($('a-url').value);
  try { const u = new URL(url); if (!/\.[a-z]{2,}$/i.test(u.hostname)) throw 0; } catch { $('a-err').textContent = 'Перевірте адресу лендінгу, наприклад teplo.app'; $('a-url').focus(); return; }
  $('a-submit').disabled = true;
  const { data, error } = await sb.from('leads').insert({
    founder_name: $('a-name').value.trim(), email: $('a-email').value.trim() || null, url, target_mrr: Number($('a-target').value), lang: $('a-lang').value,
  }).select('id').single();
  $('a-submit').disabled = false;
  if (error) { $('a-err').textContent = 'Не вдалося додати: ' + error.message; return; }
  $('f-add').reset();
  await load();
  runAnalysis(data.id);
});

async function runAnalysis(leadId) {
  const lead = state.leads.find((l) => l.id === leadId);
  if (lead) { lead.status = 'analyzing'; render(); }
  const { error } = await sb.functions.invoke('analyze', { body: { lead_id: leadId } });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch { /* немає тіла */ }
    toast('Аналіз не запустився: ' + msg);
    await load();
    return;
  }
  toast('Аналіз запущено. Звіт буде приблизно за хвилину');
  poll(leadId);
}

function poll(leadId) {
  if (state.polling.has(leadId)) return;
  state.polling.add(leadId);
  let n = 0;
  const tick = async () => {
    n += 1;
    const { data } = await sb.from('reports').select('status').eq('lead_id', leadId).order('version', { ascending: false }).limit(1).maybeSingle();
    if (data && (data.status === 'ready' || data.status === 'failed')) {
      state.polling.delete(leadId);
      await load();
      const l = state.leads.find((x) => x.id === leadId);
      toast(data.status === 'ready' ? 'Звіт для ' + (l ? l.founder_name : 'ліда') + ' готовий' : 'Аналіз не вдався, деталі в колонці Health');
      return;
    }
    if (n < POLL_MAX) setTimeout(tick, POLL_MS); else { state.polling.delete(leadId); load(); }
  };
  setTimeout(tick, POLL_MS);
}

// ========= Панель звіту =========
function closePanel() { $('panel').classList.add('hidden'); $('shade').classList.add('hidden'); }
$('shade').addEventListener('click', closePanel);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); });

function openPanel(leadId) {
  const lead = state.leads.find((l) => l.id === leadId);
  const rep = state.reports[leadId];
  const m = modelFor(lead);
  const p = rep.profile || {}, s = rep.signals || {}, f = rep.findings || {};
  const sig = (x) => (x ? '<span class="pill ' + x + '">' + SIGNAL_LABEL[x] + '</span>' : '<span class="pill n">Немає даних</span>');
  const sel = (key) => '<select data-prof="' + key + '" aria-label="' + key + '">' + PROFILE_OPTS[key].map((o) => '<option' + (p[key] === o ? ' selected' : '') + '>' + o + '</option>').join('') + '</select>';
  const linkLive = lead.token_expires_at && new Date(lead.token_expires_at) > new Date() && !['active'].includes(lead.status);
  $('panel').innerHTML =
    '<div class="row" style="justify-content:space-between"><h2 id="p-h" style="font-size:22px">' + esc(lead.founder_name) + ' · ' + esc(lead.domain) + '</h2>' +
    '<button class="btn ghost small" type="button" id="p-close">Закрити</button></div>' +
    '<p class="small muted">Звіт v' + rep.version + ' від ' + fmtDate(rep.finished_at) + '. ' + esc(p.summary || '') + '</p>' +

    '<div class="card accent" style="margin:14px 0"><div class="row" style="justify-content:space-between">' +
      '<div><div class="muted small">Health Score</div><div class="score">' + m.health + ' <span style="font-size:18px">/ 100</span></div></div>' +
      '<div class="small" style="text-align:right">LTV ' + money(m.ue.ltv) + '<br>Допустимий CAC ' + money(m.ue.cacMax) +
      '<br>Окупність ' + (Number.isFinite(m.ue.payback) ? m.ue.payback.toFixed(1).replace('.', ',') + ' міс' : '—') + '</div></div></div>' +

    '<h3 style="font-size:16px;margin:16px 0 8px">Профіль (виправте, якщо AI помилився)</h3>' +
    '<div class="row"><div class="field"><label>Категорія</label><input data-prof="category" value="' + esc(p.category || '') + '"></div>' +
    '<div class="field"><label>Модель</label>' + sel('model') + '</div><div class="field"><label>GTM</label>' + sel('gtm') + '</div>' +
    '<div class="field"><label>Сегмент</label>' + sel('segment') + '</div></div>' +
    '<button class="btn ghost small" type="button" id="p-save" style="margin-top:10px">Зберегти профіль</button>' +

    '<h3 style="font-size:16px;margin:18px 0 8px">Сигнали</h3><table><tbody>' +
      '<tr><td>Юніт-економіка</td><td>' + sig(m.signals.unit) + '</td><td class="small muted">LTV:CAC ' + m.ue.ratio.toFixed(1).replace('.', ',') + '×</td></tr>' +
      '<tr><td>Messaging</td><td>' + sig(s.messaging && s.messaging.signal) + '</td><td class="small muted">' + (s.messaging ? s.messaging.score + ' / 100' : '') + '</td></tr>' +
      '<tr><td>Funnel і CTA</td><td>' + sig(s.funnel && s.funnel.signal) + '</td><td class="small muted">' + esc(s.funnel && s.funnel.primary_cta) + '</td></tr>' +
      '<tr><td>Tracking</td><td>' + sig(s.tracking && s.tracking.signal) + '</td><td class="small muted">' + esc((f.trackers || []).map((t) => t.name).join(', ') || 'нічого не знайдено') + '</td></tr>' +
      '<tr><td>Канали</td><td>' + sig(s.channels && s.channels.signal) + '</td><td class="small muted">' + esc((f.socials || []).join(', ') + (f.blog ? ', блог' : '') || 'не знайдено') + '</td></tr>' +
      '<tr><td>Ціни</td><td colspan="2" class="small muted">' + (m.arpuFound ? 'ARPU ' + money(f.arpu) + ' з тарифів ' + esc((f.prices || []).join(', ')) : 'Цін не знайдено, ARPU з бенчмарку') + (f.trial ? ', є trial' : '') + '</td></tr>' +
    '</tbody></table>' +

    '<h3 style="font-size:16px;margin:18px 0 8px">Top-3 дії</h3><ol class="list">' +
      (rep.actions || []).map((a) => '<li><b>' + esc(a.title) + '</b><br><span class="small muted">' + esc(a.why) + '</span></li>').join('') + '</ol>' +

    '<div class="card" style="margin-top:18px"><h3 style="font-size:16px;margin-bottom:6px">Персональне посилання</h3>' +
      '<p class="small muted" style="margin:0 0 10px">Посилання показується один раз і діє 30 днів. Новий випуск робить старе недійсним. ' +
      (linkLive ? 'Чинне посилання вже випущено, діє до ' + fmtDate(lead.token_expires_at) + '.' : '') + '</p>' +
      '<div id="p-link" class="row"><button class="btn" type="button" id="p-issue">' + (linkLive ? 'Випустити нове посилання' : 'Створити посилання') + '</button></div></div>';

  $('panel').classList.remove('hidden'); $('shade').classList.remove('hidden');
  $('p-close').focus();
  $('p-close').addEventListener('click', closePanel);
  $('p-save').addEventListener('click', () => saveProfile(lead, rep));
  $('p-issue').addEventListener('click', () => issueLink(lead));
}

async function saveProfile(lead, rep) {
  const profile = Object.assign({}, rep.profile);
  for (const el of $('panel').querySelectorAll('[data-prof]')) {
    const k = el.dataset.prof;
    if (profile[k] !== el.value) { profile[k] = el.value; profile[k + '_conf'] = 'висока'; } // поправлено вручну
  }
  const { error } = await sb.from('reports').update({ profile }).eq('id', rep.id);
  if (error) { toast('Не вдалося зберегти: ' + error.message); return; }
  rep.profile = profile;
  toast('Профіль збережено');
  render(); openPanel(lead.id);
}

async function markSent(lead) {
  if (['new', 'review', 'analyzing'].includes(lead.status)) {
    await sb.from('leads').update({ status: 'sent', sent_at: new Date().toISOString() }).eq('id', lead.id);
    lead.status = 'sent'; render();
  }
}

async function issueLink(lead) {
  const { data: token, error } = await sb.rpc('issue_lead_link', { p_lead: lead.id });
  if (error) { toast('Не вдалося створити посилання: ' + error.message); return; }
  const url = linkFor(token);
  lead.token_expires_at = new Date(Date.now() + 30 * 864e5).toISOString();
  const en = lead.lang === 'en';
  const subject = en ? 'Your Zlit Insights cabinet is ready' : 'Ваш кабінет Zlit Insights готовий';
  const body = en
    ? 'Hi ' + lead.founder_name + ',\n\nWe analysed ' + lead.domain + ' and prepared the report your CFO and CMO would make: a Health Score, unit economics and the three most important actions.\n\nYour cabinet: ' + url + '\n\nThe link is personal and works for 30 days.'
    : lead.founder_name + ', вітаю!\n\nМи проаналізували ' + lead.domain + ' і підготували звіт, який зробили б ваші CFO і CMO: Health Score, юніт-економіку і три головні дії.\n\nВаш кабінет: ' + url + '\n\nПосилання персональне і діє 30 днів.';
  $('p-link').innerHTML =
    '<input id="p-url" readonly value="' + esc(url) + '" aria-label="Персональне посилання">' +
    '<button class="btn" type="button" id="p-copy">Копіювати</button>' +
    (lead.email ? '<a class="btn ghost" id="p-mail" href="mailto:' + encodeURIComponent(lead.email) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body) + '">Надіслати листом</a>' : '');
  $('p-url').select();
  $('p-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); } catch { $('p-url').select(); document.execCommand('copy'); }
    toast('Посилання скопійовано');
    markSent(lead);
  });
  if (lead.email) $('p-mail').addEventListener('click', () => markSent(lead));
}

boot();
