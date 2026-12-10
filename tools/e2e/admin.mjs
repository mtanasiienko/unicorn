// E2E-перевірка адмінки кабінету на моках Supabase.
// Запуск: npm i --no-save playwright && node tools/e2e/admin.mjs   (потрібен Google Chrome)
// Скріншоти: tools/e2e/out/ (не комітяться).
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import assert from 'node:assert/strict';
import { mockSupabase, seedSession, TEPLO_REPORT } from './mock-supabase.mjs';

const ROOT = new URL('../..', import.meta.url).pathname;
const OUT = join(ROOT, 'tools/e2e/out');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

export function serve() {
  return new Promise((res) => {
    const s = createServer(async (req, rsp) => {
      let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (p.endsWith('/')) p += 'index.html';
      try { rsp.writeHead(200, { 'content-type': TYPES[extname(p)] || 'application/octet-stream' }); rsp.end(await readFile(join(ROOT, p))); }
      catch { rsp.writeHead(404); rsp.end('nf'); }
    }).listen(0, '127.0.0.1', () => res(s));
  });
}

const server = await serve();
const BASE = `http://127.0.0.1:${server.address().port}`;
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const errors = [];

async function pageWith(db, opts = {}, viewport = { width: 1280, height: 900 }, session = true) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const log = await mockSupabase(page, db, opts);
  if (session) { const s = seedSession(); await ctx.addInitScript(([k, v]) => localStorage.setItem(k, v), [s.key, s.value]); }
  return { page, log, ctx };
}

try {
  // 1. Без сесії — форма входу
  {
    const { page, ctx } = await pageWith({ leads: [], reports: [] }, {}, undefined, false);
    await page.goto(BASE + '/app/admin/');
    await page.getByRole('heading', { name: 'Вхід в адмінку' }).waitFor();
    await ctx.close();
  }
  // 2. Не адмін — «Немає доступу»
  {
    const { page, ctx } = await pageWith({ leads: [], reports: [] }, { admin: false });
    await page.goto(BASE + '/app/admin/');
    await page.getByRole('heading', { name: 'Немає доступу' }).waitFor();
    await ctx.close();
  }
  // 3. Адмін: список, Health, додавання ліда, аналіз, панель, посилання
  {
    const db = { leads: [{ id: TEPLO_REPORT.lead_id, founder_name: 'Олена', email: 'olena@teplo.test', url: 'https://teplo.app', domain: 'teplo.app',
      status: 'review', target_mrr: 10000, created_at: '2026-12-10T08:00:00Z' }], reports: [TEPLO_REPORT], overrides: [] };
    const { page, log, ctx } = await pageWith(db);
    await page.goto(BASE + '/app/admin/');
    await page.getByRole('heading', { name: 'Ліди та персональні кабінети' }).waitFor();
    const row = page.locator('tr', { hasText: 'Олена' });
    await assert.equal(await row.locator('td').nth(2).innerText(), '65 / 100');
    await page.screenshot({ path: join(OUT, 'admin-list.png'), fullPage: true });

    await page.getByLabel('Імʼя фаундера').fill('Максим');
    await page.getByLabel('Лендінг').fill('agro.example.com');
    await page.getByRole('button', { name: 'Згенерувати звіт' }).click();
    await page.locator('tr', { hasText: 'Максим' }).waitFor();
    await page.waitForTimeout(300);
    assert.ok(log.some((l) => l.path === '/functions/v1/analyze' && l.body.lead_id === '22222222-2222-2222-2222-222222222222'), 'analyze викликано');
    const ins = log.find((l) => l.path === '/rest/v1/leads' && l.method === 'POST');
    assert.equal(ins.body.url, 'https://agro.example.com');
    try { await page.locator('tr', { hasText: 'Максим' }).getByRole('button', { name: 'Звіт і посилання' }).waitFor({ timeout: 8000 }); } catch (e) { console.log(JSON.stringify(log.slice(-8)), errors); await page.screenshot({ path: join(OUT, 'dbg.png') }); throw e; }

    await row.getByRole('button', { name: 'Звіт і посилання' }).click();
    const panel = page.getByRole('dialog');
    await panel.getByText('Health Score').waitFor();
    assert.ok((await panel.innerText()).includes('Додайте trial на 14 днів'));
    await panel.getByLabel('model').selectOption('B2B-SMB');
    await panel.getByRole('button', { name: 'Зберегти профіль' }).click();
    await page.waitForTimeout(300);
    const patch = log.find((l) => l.path === '/rest/v1/reports' && l.method === 'PATCH');
    assert.equal(patch.body.profile.model, 'B2B-SMB');
    assert.equal(patch.body.profile.model_conf, 'висока');

    await page.getByRole('dialog').getByRole('button', { name: /посилання/ }).click();
    const url = await page.getByLabel('Персональне посилання').inputValue();
    assert.ok(url.startsWith(BASE + '/r/#tok_'), url);
    assert.ok(await page.getByRole('link', { name: 'Надіслати листом' }).getAttribute('href').then((h) => h.startsWith('mailto:olena%40teplo.test')));
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Копіювати' }).click();
    await page.waitForTimeout(300);
    const sent = log.find((l) => l.path === '/rest/v1/leads' && l.method === 'PATCH' && l.body.status === 'sent');
    assert.ok(sent, 'статус sent');
    await page.screenshot({ path: join(OUT, 'admin-panel.png') });
    await ctx.close();
  }
  // 4. Телефон
  {
    const db = { leads: [{ id: TEPLO_REPORT.lead_id, founder_name: 'Олена', email: '', url: 'https://teplo.app', domain: 'teplo.app',
      status: 'sent', target_mrr: 10000, created_at: '2026-12-10T08:00:00Z' }], reports: [TEPLO_REPORT] };
    const { page, ctx } = await pageWith(db, {}, { width: 375, height: 800 });
    await page.goto(BASE + '/app/admin/');
    await page.locator('tr', { hasText: 'Олена' }).waitFor();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, 'немає горизонтального скролу сторінки: ' + overflow);
    await page.screenshot({ path: join(OUT, 'admin-mobile.png'), fullPage: true });
    await ctx.close();
  }
  assert.deepEqual(errors, [], 'помилки JS на сторінці');
  console.log('admin e2e: OK');
} finally {
  await browser.close();
  server.close();
}
