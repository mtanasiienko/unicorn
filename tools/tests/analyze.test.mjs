// Тести чистих функцій Edge Function analyze (Node сам прибирає типи з .ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as a from '../../supabase/functions/analyze/index.ts';
import { arpuFromPlans as calcArpu } from '../../assets/app/calc.js';

const HTML = `<!doctype html><html><head><title>Teplo — розумне опалення &amp; економія</title>
<meta name="description" content="Економте до 30% на опаленні">
<script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC1234XYZ"></script>
<script>console.log("$999 should not count")</script></head>
<body><h1>Тепло вдома <b>без переплат</b></h1><h2>Як це працює</h2>
<a href="/pricing">Ціни</a><a href="https://instagram.com/teplo">IG</a><a href="https://t.me/teplo">TG</a>
<a href="/signup" class="btn">Почати безкоштовно</a><button>Get started</button>
<p>Start $29 / міс, Home 59 $, Pro €119. 14 днів безкоштовно.</p>${'<p>текст </p>'.repeat(60)}</body></html>`;

test('extractPage: заголовки, CTA, трекінг, соцмережі, ціни', () => {
  const p = a.extractPage(HTML, 'https://teplo.app/');
  assert.equal(p.title, 'Teplo — розумне опалення & економія');
  assert.equal(p.description, 'Економте до 30% на опаленні');
  assert.deepEqual(p.h1, ['Тепло вдома без переплат']);
  assert.ok(p.ctas.includes('Почати безкоштовно') && p.ctas.includes('Get started'));
  assert.deepEqual(p.trackers.map((t) => t.name), ['GA4']);
  assert.deepEqual(p.socials, ['Instagram', 'Telegram']);
  assert.equal(p.blog, false);
  assert.equal(p.pricingHref, 'https://teplo.app/pricing');
  assert.deepEqual(p.prices, [29, 59, 119]);
  assert.equal(p.currency, 'USD');
  assert.equal(p.trial, true);
  assert.ok(!p.text.includes('999'), 'скрипти не потрапляють у текст');
});

test('ARPU у функції збігається з calc.js', () => {
  for (const prices of [[29, 59, 119], [10], [5, 50], [200, 20, 2000, 1]]) {
    assert.equal(a.arpuFromPlans(prices), calcArpu(prices));
  }
});

test('сигнали трекінгу й каналів', () => {
  assert.equal(a.trackingSignal([]), 'r');
  assert.equal(a.trackingSignal([{ name: 'GA4', kind: 'analytics' }]), 'y');
  assert.equal(a.trackingSignal([{ name: 'GA4', kind: 'analytics' }, { name: 'Meta Pixel', kind: 'ads' }]), 'g');
  assert.equal(a.channelsSignal([], false), 'r');
  assert.equal(a.channelsSignal(['Instagram'], false), 'y');
  assert.equal(a.channelsSignal(['Instagram', 'X'], true), 'g');
});

test('messaging: бал і колір', () => {
  const c = (n) => Array.from({ length: 8 }, (_, i) => ({ pass: i < n }));
  assert.deepEqual(a.messagingSignal(c(5)), { score: 63, signal: 'y' });
  assert.deepEqual(a.messagingSignal(c(6)), { score: 75, signal: 'g' });
  assert.deepEqual(a.messagingSignal(c(3)), { score: 38, signal: 'r' });
});

test('siteUrl відсікає приватні адреси', () => {
  assert.equal(a.siteUrl('teplo.app')?.toString(), 'https://teplo.app/');
  assert.equal(a.siteUrl('http://localhost:3000'), null);
  assert.equal(a.siteUrl('http://10.0.0.1'), null);
  assert.equal(a.siteUrl('ftp://teplo.app'), null);
});

test('buildReport збирає поля для reports', () => {
  const home = a.extractPage(HTML, 'https://teplo.app/');
  const llm = {
    profile: { category: 'Дім і енергетика', model: 'B2C' },
    messaging: { checks: a.MESSAGING_CHECKS.map((label, i) => ({ label, pass: i < 5, note: '' })) },
    funnel: { primary_cta: 'Почати безкоштовно', steps_to_pay: 3, friction: [], signal: 'y', summary: '' },
    actions: [{ title: 'a' }, { title: 'b' }, { title: 'c' }, { title: 'd' }],
  };
  const r = a.buildReport('https://teplo.app/', home, null, llm);
  assert.equal(r.findings.arpu, 47);
  assert.equal(r.signals.messaging.score, 63);
  assert.equal(r.signals.tracking.signal, 'y');
  assert.equal(r.signals.channels.signal, 'y');
  assert.equal(r.actions.length, 3);
  assert.deepEqual(Object.keys(r.signals.recommendations), [...a.REC_AREAS]);
  assert.deepEqual(r.signals.recommendations.tracking, []); // Claude не дав — порожньо, кабінет покаже правила
});

test('cleanRecs: до 3 на блок, без порожніх', () => {
  const r = a.cleanRecs({ messaging: [{ advice: ' a ', next_step: 'x' }, { advice: '' }, { advice: 'b' }, { advice: 'c' }, { advice: 'd' }] });
  assert.deepEqual(r.messaging, [{ advice: 'a', next_step: 'x' }, { advice: 'b', next_step: '' }, { advice: 'c', next_step: '' }]);
  assert.deepEqual(r.unit, []);
});

test('промпт містить 8 пунктів чек-листа і схема їх вимагає', () => {
  assert.equal(a.MESSAGING_CHECKS.length, 8);
  for (const c of a.MESSAGING_CHECKS) assert.ok(a.SYSTEM_PROMPT.includes(c));
  assert.deepEqual(a.LLM_SCHEMA.required, ['profile', 'messaging', 'funnel', 'actions', 'recommendations']);
  assert.deepEqual(a.LLM_SCHEMA.properties.recommendations.required, [...a.REC_AREAS]);
  assert.equal(a.MODEL, 'claude-opus-5-5');
});

test('cors: preflight дозволяє заголовки, які шле supabase-js', () => {
  const req = new Request('https://x.supabase.co/functions/v1/analyze', { method: 'OPTIONS', headers: { origin: 'https://zlit.io' } });
  const h = a.cors(req);
  assert.equal(h['access-control-allow-origin'], 'https://zlit.io');
  const allowed = h['access-control-allow-headers'].split(',').map((s) => s.trim());
  for (const name of ['authorization', 'apikey', 'content-type', 'x-client-info']) assert.ok(allowed.includes(name), name);
  assert.deepEqual(a.cors(new Request('https://x', { headers: { origin: 'https://evil.example' } })), {});
});

test('systemPrompt: англійська мова звіту підставляє англійські чек-лісти', () => {
  assert.equal(a.systemPrompt('uk'), a.SYSTEM_PROMPT);
  const en = a.systemPrompt('en');
  assert.ok(en.includes('англійською'));
  for (const c of a.MESSAGING_CHECKS_EN) assert.ok(en.includes(c));
  for (const c of a.MESSAGING_CHECKS) assert.ok(!en.includes(c));
  assert.equal(a.MESSAGING_CHECKS_EN.length, a.MESSAGING_CHECKS.length);
});
