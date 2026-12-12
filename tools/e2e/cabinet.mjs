// E2E-перевірка кабінету фаундера (/r/ і /app/) на моках Supabase.
// Запуск: npm i --no-save playwright && node tools/e2e/cabinet.mjs   (потрібен Google Chrome)
// Скріншоти і PDF: tools/e2e/out/ (не комітяться).
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { mockSupabase, seedSession, TEPLO_REPORT } from './mock-supabase.mjs';
import { serve } from './serve.mjs';

const ROOT = new URL('../..', import.meta.url).pathname;
const OUT = join(ROOT, 'tools/e2e/out');
const TOKEN = 'tok_' + 'a'.repeat(28);
const FOUNDER = { id: '00000000-0000-0000-0000-0000000000f1', email: 'olena@teplo.test' };
const server = await serve();
const BASE = `http://127.0.0.1:${server.address().port}`;
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];

const lead = () => ({ id: TEPLO_REPORT.lead_id, founder_name: 'Олена Коваль', url: 'https://teplo.app', domain: 'teplo.app', target_mrr: 10000,
  status: 'sent', created_at: '2026-12-10T08:00:00Z', user_id: null });
const byToken = (db) => (t) => (t === TOKEN && !db.leads[0].user_id ? { lead: db.leads[0], report: TEPLO_REPORT, overrides: {} } : null);

async function pageWith(db, opts = {}, viewport = { width: 1280, height: 900 }, user = null) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.dismiss());
  if (!('byToken' in opts)) opts.byToken = byToken(db);
  if (user) opts.user = user;
  const log = await mockSupabase(page, db, opts); // opts — той самий обʼєкт: тест може міняти поведінку мока на ходу
  if (user) { const s = seedSession(user); await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [s.key, s.value]); }
  return { page, log, ctx };
}
const events = (log) => log.filter((r) => r.path === '/rest/v1/rpc/log_event').map((r) => r.body);

try {
  // 1. Гість за персональним посиланням: /r/#токен → /app/, токен прибрано з адреси, звіт, вкладки, gate
  {
    const db = { leads: [lead()], reports: [TEPLO_REPORT], overrides: [] };
    const { page, log, ctx } = await pageWith(db);
    await page.goto(BASE + '/r/#' + TOKEN);
    await page.waitForURL(BASE + '/app/');
    await page.getByRole('heading', { name: 'Олена, ваш кабінет готовий' }).waitFor();
    assert.equal(page.url().includes(TOKEN), false, 'токен не лишається в адресі');
    assert.equal(await page.evaluate(() => localStorage.getItem('zlit_insights_token')), TOKEN);
    const ev = events(log);
    assert.ok(ev.some((e) => e.p_name === 'link_opened' && e.p_token === TOKEN), 'link_opened');
    assert.ok(ev.some((e) => e.p_name === 'report_viewed'), 'report_viewed');
    // Health: B2C, ARPU 47 з лендінгу, медіани бенчмарку → юніт-економіка зелена; решта жовті → 30 + 35 = 65
    assert.match(await page.locator('.score').first().innerText(), /^65/);
    await page.getByText('H1 називає результат для клієнта').waitFor();
    // Рекомендації й наступні кроки є в кожному блоці CMO; messaging — від Claude, решта — з правил
    assert.equal(await page.locator('#pane-cmo .recs').count(), 5);
    await page.getByText('Замініть H1 на результат').waitFor();
    await page.getByText('Наступний крок: Протестуйте 2 варіанти H1').waitFor();
    await page.locator('#pane-cmo .recs', { hasText: 'Meta Pixel' }).waitFor(); // tracking без рекламного пікселя
    await page.screenshot({ path: join(OUT, 'cabinet-guest-cmo.png'), fullPage: true });

    await page.getByRole('tab', { name: 'CFO' }).click();
    await page.getByRole('heading', { name: 'Зворотна воронка' }).waitFor();
    assert.equal(await page.locator('#pane-cfo .recs').count(), 2);
    await page.locator('#pane-cfo .recs', { hasText: 'Розрахунок поки на бенчмарках' }).waitFor();
    await page.locator('#pane-cfo .recs', { hasText: '19 600 відвідувачів' }).waitFor();
    assert.ok(events(log).some((e) => e.p_name === 'tab_switched'), 'tab_switched');
    await page.locator('[data-target="25000"]').click();
    await page.getByText('$25,000 MRR', { exact: true }).waitFor();
    await page.screenshot({ path: join(OUT, 'cabinet-guest-cfo.png'), fullPage: true });

    await page.getByRole('button', { name: 'Внести свої цифри' }).click();
    await page.getByRole('dialog').getByRole('heading', { name: 'Збережіть кабінет' }).waitFor();
    assert.ok(events(log).some((e) => e.p_name === 'gate_shown' && e.p_props.reason === 'edit'), 'gate_shown');
    await page.screenshot({ path: join(OUT, 'cabinet-gate.png') });
    await page.getByRole('button', { name: 'Не зараз' }).click();
    assert.equal(await page.locator('#gate').isHidden(), true);
    await page.getByRole('button', { name: 'Завантажити PDF' }).click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Так, усе вірно' }).click();
    await page.getByText('Профіль підтверджено').waitFor();
    assert.ok(events(log).some((e) => e.p_name === 'profile_confirmed'), 'profile_confirmed');
    await ctx.close();
  }

  // 2. Мобільний вигляд гостя: без горизонтального скролу
  {
    const db = { leads: [lead()], reports: [TEPLO_REPORT], overrides: [] };
    const { page, ctx } = await pageWith(db, {}, { width: 390, height: 844 });
    await page.goto(BASE + '/r/#' + TOKEN);
    await page.getByRole('heading', { name: 'Олена, ваш кабінет готовий' }).waitFor();
    for (const tab of ['CMO', 'CFO']) {
      await page.getByRole('tab', { name: tab }).click();
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(over <= 0, 'горизонтальний скрол на мобільному (' + tab + '): ' + over + 'px');
      await page.screenshot({ path: join(OUT, 'cabinet-mobile-' + tab.toLowerCase() + '.png'), fullPage: true });
    }
    await ctx.close();
  }

  // 3. Недійсне посилання
  {
    const db = { leads: [lead()], reports: [TEPLO_REPORT], overrides: [] };
    const { page, ctx } = await pageWith(db, { byToken: () => null });
    await page.goto(BASE + '/r/#' + TOKEN);
    await page.getByRole('heading', { name: 'Посилання більше не діє' }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('zlit_insights_token')), null);
    await ctx.close();
  }

  // 4. Без посилання і без входу: перший екран з URL, старт просить увійти й запамʼятовує адресу
  {
    const { page, ctx } = await pageWith({ leads: [], reports: [], overrides: [] });
    await page.goto(BASE + '/app/');
    await page.getByRole('heading', { name: 'Подивіться на свій стартап очима CFO і CMO' }).waitFor();
    await page.screenshot({ path: join(OUT, 'cabinet-start.png') });
    await page.getByLabel('Адреса лендінгу').fill('localhost');
    await page.getByRole('button', { name: 'Отримати звіт' }).click();
    await page.getByText('Перевірте адресу').waitFor();
    await page.getByLabel('Адреса лендінгу').fill('ledger.example/pricing');
    await page.getByRole('button', { name: 'Отримати звіт' }).click();
    await page.getByRole('dialog').getByRole('heading', { name: 'Увійдіть, щоб отримати звіт' }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('zlit_insights_pending_url')), 'https://ledger.example/pricing');
    await ctx.close();
  }

  // 4б. Після входу аналіз запускається сам: start_self_lead → analyze → «Аналізуємо…» → звіт
  {
    const db = { leads: [], reports: [], overrides: [] };
    const { page, log, ctx } = await pageWith(db, { slow: true }, undefined, FOUNDER);
    await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('zlit_insights_pending_url', 'https://ledger.example/pricing'); } });
    await page.goto(BASE + '/app/');
    await page.getByRole('heading', { name: 'Аналізуємо ledger.example…' }).waitFor();
    await page.screenshot({ path: join(OUT, 'cabinet-analyzing.png') });
    await page.locator('#v-report h2', { hasText: 'ledger.example' }).waitFor({ timeout: 15000 });
    const start = log.find((r) => r.path === '/rest/v1/rpc/start_self_lead');
    assert.equal(start.body.p_url, 'https://ledger.example/pricing');
    assert.equal(log.find((r) => r.path === '/functions/v1/analyze').body.lead_id, '33333333-3333-3333-3333-333333333333');
    assert.ok(events(log).some((e) => e.p_name === 'self_started'), 'self_started');
    assert.equal(await page.evaluate(() => localStorage.getItem('zlit_insights_pending_url')), null);
    await page.getByRole('button', { name: 'Оновити аналіз' }).waitFor();
    await ctx.close();
  }

  // 4в. Увійшов, кабінету немає: вводить URL сам; аналіз не вдався → «Спробувати ще раз»
  {
    const db = { leads: [], reports: [], overrides: [] };
    const opts = { failWith: 'Сайт не відкрився або віддав не HTML' };
    const { page, log, ctx } = await pageWith(db, opts, undefined, FOUNDER);
    await page.goto(BASE + '/app/');
    await page.getByRole('heading', { name: 'Подивіться на свій стартап очима CFO і CMO' }).waitFor();
    assert.equal(await page.locator('#st-have').isHidden(), true, 'для того, хто увійшов, «Увійти» не показуємо');
    await page.getByLabel('Адреса лендінгу').fill('teplo.app');
    await page.getByRole('button', { name: 'Отримати звіт' }).click();
    await page.getByRole('heading', { name: 'Не вдалося проаналізувати сайт' }).waitFor({ timeout: 15000 });
    await page.getByText('Сайт не відкрився').waitFor();
    opts.failWith = null;
    await page.getByRole('button', { name: 'Спробувати ще раз' }).click();
    await page.locator('#v-report h2', { hasText: 'teplo.app' }).waitFor({ timeout: 15000 });
    assert.equal(log.filter((r) => r.path === '/functions/v1/analyze').length, 2);
    // Ліміт: повторний аналіз відхилено, звіт лишається на місці
    opts.analyzeDeny = { code: 'daily limit', text: 'Ліміт: 3 аналізи на добу. Спробуйте завтра' };
    await page.getByRole('button', { name: 'Оновити аналіз' }).click();
    await page.getByText('Ліміт: 3 аналізи на добу').waitFor();
    assert.equal(await page.locator('#v-report').isVisible(), true);
    await ctx.close();
  }

  // 4г. Мова з лендінгу: /app/?lang=en → кабінет англійською, параметр прибрано з адреси, мова запамʼятована
  {
    const db = { leads: [], reports: [], overrides: [] };
    const { page, log, ctx } = await pageWith(db, { slow: true }, undefined, FOUNDER);
    await page.goto(BASE + '/app/?lang=en');
    await page.getByRole('heading', { name: 'See your startup through the eyes of a CFO and a CMO' }).waitFor();
    assert.equal(new URL(page.url()).search, '', 'lang прибрано з адреси');
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    assert.equal(await page.evaluate(() => localStorage.getItem('vt_lang')), '"en"');
    await page.getByLabel('Landing page address').fill('ledger.example');
    await page.getByRole('button', { name: 'Get my report' }).click();
    await page.getByRole('heading', { name: 'Analysing ledger.example…' }).waitFor();
    assert.equal(log.find((r) => r.path === '/rest/v1/rpc/start_self_lead').body.p_lang, 'en');
    await page.getByRole('heading', { name: 'olena, your cabinet is ready' }).waitFor({ timeout: 15000 });
    await page.getByRole('tab', { name: 'CFO' }).click();
    await page.getByRole('heading', { name: 'Reverse funnel' }).waitFor();
    await page.getByText('benchmark').first().waitFor();
    await page.screenshot({ path: join(OUT, 'cabinet-en-cfo.png'), fullPage: true });
    // Повторне відкриття без параметра лишається англійською (мова з localStorage, як на лендінгу)
    await page.goto(BASE + '/app/');
    await page.getByRole('button', { name: 'Run analysis again' }).waitFor();
    await ctx.close();
  }

  // 4д. Персональне посилання на англомовного ліда: кабінет англійською
  {
    const db = { leads: [Object.assign(lead(), { lang: 'en' })], reports: [TEPLO_REPORT], overrides: [] };
    const { page, log, ctx } = await pageWith(db);
    await page.goto(BASE + '/r/#' + TOKEN);
    await page.getByRole('heading', { name: 'Олена, your cabinet is ready' }).waitFor();
    await page.getByRole('button', { name: 'Save cabinet' }).click();
    await page.getByRole('dialog').getByRole('heading', { name: 'Save your cabinet' }).waitFor();
    await page.screenshot({ path: join(OUT, 'cabinet-en-gate.png') });
    // Лист входу веде на чисту адресу /app/ (Supabase пускає лише точні Redirect URLs), мова лишається в браузері
    await page.getByLabel('Email').fill('olena@teplo.test');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await page.getByText('Done. Open the email in this same browser').waitFor();
    const otp = log.find((r) => r.path === '/auth/v1/otp');
    assert.ok(otp, 'запит на лист входу');
    assert.equal(new URLSearchParams(otp.query).get('redirect_to'), BASE + '/app/', 'redirect_to без ?lang=');
    assert.equal(await page.evaluate(() => localStorage.getItem('vt_lang')), '"en"', 'мова запамʼятована перед листом');
    await ctx.close();
  }

  // 5. Фаундер увійшов, маючи токен: claim_lead, згода на бенчмарки, свої цифри, PDF
  {
    const db = { leads: [lead()], reports: [TEPLO_REPORT], overrides: [] };
    const { page, log, ctx } = await pageWith(db, {}, undefined, FOUNDER);
    await ctx.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('zlit_insights_consent', '1'); } });
    await page.goto(BASE + '/r/#' + TOKEN);
    await page.getByRole('heading', { name: 'Олена, ваш кабінет готовий' }).waitFor();
    const claim = log.find((r) => r.path === '/rest/v1/rpc/claim_lead');
    assert.equal(claim && claim.body.p_token, TOKEN, 'claim_lead з токеном');
    assert.equal(await page.evaluate(() => localStorage.getItem('zlit_insights_token')), null, 'токен видалено після claim');
    assert.ok(log.some((r) => r.path === '/auth/v1/user' && r.method === 'PUT' && r.body.data.benchmark_consent === true), 'згода збережена');
    assert.ok(events(log).some((e) => e.p_name === 'signed_up' && e.p_lead === TEPLO_REPORT.lead_id), 'signed_up');
    await page.getByText('Кабінет збережено у вашому акаунті').waitFor();
    await page.locator('#v-report p', { hasText: 'збережено у вашому акаунті' }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Зберегти кабінет' }).count(), 0);

    await page.getByRole('tab', { name: 'CFO' }).click();
    await page.getByRole('button', { name: 'Внести свої цифри' }).click();
    await page.getByLabel('ARPU').fill('60');
    await page.getByLabel('Відтік').fill('4');
    await page.getByRole('button', { name: 'Зберегти цифри' }).click();
    await page.getByText('2 / 6 цифр від вас').waitFor();
    const up = log.find((r) => r.path === '/rest/v1/assumption_overrides' && r.method === 'POST');
    assert.deepEqual(up.body.map((x) => [x.key, x.value]).sort(), [['arpu', 60], ['churn', 4]]);
    assert.match(up.query, /on_conflict=lead_id%2Ckey|on_conflict=lead_id,key/);
    assert.ok(events(log).some((e) => e.p_name === 'assumption_edited'), 'assumption_edited');
    assert.equal(await page.locator('.pill.g', { hasText: 'ваші дані' }).count(), 2);
    await page.screenshot({ path: join(OUT, 'cabinet-owner-cfo.png'), fullPage: true });

    // Повернути бенчмарк: очистити поле
    await page.getByRole('button', { name: 'Внести свої цифри' }).click();
    await page.getByLabel('Відтік').fill('');
    await page.getByRole('button', { name: 'Зберегти цифри' }).click();
    await page.getByText('1 / 6 цифр від вас').waitFor();
    assert.ok(log.some((r) => r.path === '/rest/v1/assumption_overrides' && r.method === 'DELETE' && /key=in\.%28churn%29|key=in\.\(churn\)/.test(r.query)), 'delete override');

    await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
    await page.getByRole('button', { name: 'Завантажити PDF' }).click();
    assert.equal(await page.evaluate(() => window.__printed), true);
    assert.ok(events(log).some((e) => e.p_name === 'pdf_exported'), 'pdf_exported');
    await page.emulateMedia({ media: 'print' });
    await page.pdf({ path: join(OUT, 'cabinet.pdf'), format: 'A4', printBackground: true });
    await page.emulateMedia({ media: 'screen' });
    await ctx.close();
  }

  // 6. Фаундер повертається пізніше (без токена): звіт через RLS
  {
    const db = { leads: [Object.assign(lead(), { user_id: FOUNDER.id, status: 'active' })], reports: [TEPLO_REPORT],
      overrides: [{ lead_id: TEPLO_REPORT.lead_id, key: 'arpu', value: '60' }] };
    const { page, log, ctx } = await pageWith(db, {}, undefined, FOUNDER);
    await page.goto(BASE + '/app/');
    await page.getByText('1 / 6 цифр від вас').waitFor();
    assert.equal(log.some((r) => r.path === '/rest/v1/rpc/claim_lead'), false);
    assert.equal(log.some((r) => r.path === '/rest/v1/rpc/get_report_by_token'), false);
    await ctx.close();
  }

  assert.deepEqual(errors, [], 'JS-помилки на сторінці');
  console.log('cabinet e2e: OK');
} finally {
  await browser.close();
  server.close();
}
