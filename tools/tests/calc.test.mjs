// Тести модуля розрахунків на демо-даних Teplo (ті самі цифри, що в прототипі).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../../assets/app/calc.js';

const rows = [
  { model: 'B2C', category: '*', key: 'gm', p25: 70, median: 80, p75: 85 },
  { model: 'B2C', category: '*', key: 'churn', p25: 3, median: 5, p75: 7 },
  { model: 'B2C', category: '*', key: 'v2s', p25: 2, median: 3.5, p75: 5 },
  { model: 'B2C', category: '*', key: 's2p', p25: 2, median: 3.5, p75: 5 },
  { model: 'B2C', category: '*', key: 'cac', p25: 120, median: 180, p75: 260 },
  { model: 'B2C', category: 'Proptech', key: 'cac', p25: 200, median: 300, p75: 400 },
  { model: 'B2B-SMB', category: '*', key: 'cac', p25: 1, median: 2, p75: 3 },
];
const teplo = () => c.baseFromBenchmarks(c.pickBenchmarks(rows, 'B2C', 'Дім і енергетика'), { value: c.arpuFromPlans([59, 29, 119]), range: '$41–53' });

test('ARPU з тарифів: 60/30/10 від найдешевшого', () => {
  assert.equal(c.arpuFromPlans([29, 59, 119]), 47);
  assert.equal(c.arpuFromPlans([10]), 10);
  assert.equal(c.arpuFromPlans([]), null);
});

test('бенчмарки: категорія має пріоритет над *', () => {
  assert.equal(c.pickBenchmarks(rows, 'B2C', 'Proptech').cac.median, 300);
  assert.equal(c.pickBenchmarks(rows, 'B2C', 'Інше').cac.median, 180);
  assert.equal(c.pickBenchmarks(rows, 'B2B-SMB', '*').gm, undefined);
});

test('юніт-економіка Teplo збігається з прототипом', () => {
  const r = c.computeReport({ base: teplo(), overrides: {}, target: 10000, signals: { messaging: 'y', funnel: 'y', tracking: 'y', channels: 'y' } });
  assert.equal(Math.round(r.ue.ltv), 752);       // 47 × 80% ÷ 5%
  assert.equal(Math.round(r.ue.cacMax), 251);
  assert.equal(r.ue.ratio.toFixed(1), '4.2');
  assert.equal(r.ue.payback.toFixed(1), '4.8');
  assert.equal(r.signals.unit, 'g');
  assert.equal(r.health, 65);                    // 30 + 4 × 50% від ваг
  assert.equal(r.accuracy, '0 / 6');
});

test('reverse funnel до $10K MRR', () => {
  const f = c.reverseFunnel(10000, { arpu: 47, gm: 80, churn: 5, v2s: 3.5, s2p: 3.5, cac: 180 });
  assert.deepEqual(f, { customers: 213, newPaid: 24, signups: 686, visitors: 19600, budget: 4320 });
});

test('цифри фаундера мають пріоритет і рахуються в точності', () => {
  const r = c.computeReport({ base: teplo(), overrides: { churn: 10, cac: 400, gm: null }, target: 10000, signals: {} });
  assert.equal(r.accuracy, '2 / 6');
  assert.equal(r.assumptions.find((x) => x.key === 'churn').src, 'дані фаундера');
  assert.equal(r.assumptions.find((x) => x.key === 'gm').src, 'бенчмарк');
  assert.equal(r.signals.unit, 'r');             // LTV 376 ÷ 400 < 1
});

test('Health Score: межі і відсутні сигнали', () => {
  assert.equal(c.healthScore({ unit: 'g', messaging: 'g', funnel: 'g', tracking: 'g', channels: 'g' }), 100);
  assert.equal(c.healthScore({ unit: 'r', messaging: 'r', funnel: 'r', tracking: 'r', channels: 'r' }), 0);
  assert.equal(c.healthScore({}), 50);
});

test('порогові сигнали', () => {
  assert.equal(c.ratioSignal(3), 'g');
  assert.equal(c.ratioSignal(1), 'y');
  assert.equal(c.ratioSignal(0.9), 'r');
  assert.equal(c.paybackSignal(12), 'g');
  assert.equal(c.paybackSignal(18), 'y');
  assert.equal(c.paybackSignal(18.1), 'r');
  assert.equal(c.unitEconomics({ arpu: 10, gm: 0, churn: 5, cac: 100 }).payback, Infinity);
});

import { reportModel, esc } from '../../assets/app/report.js';

test('reportModel: звіт Teplo з бази дає ті самі цифри', () => {
  const rep = { profile: { model: 'B2C', category: 'Дім і енергетика' }, findings: { arpu: 47 },
    signals: { messaging: { signal: 'y' }, funnel: { signal: 'y' }, tracking: { signal: 'y' }, channels: { signal: 'y' } } };
  const m = reportModel(rep, rows, {}, 10000);
  assert.equal(m.health, 65);
  assert.equal(Math.round(m.ue.ltv), 752);
  assert.equal(m.assumptions.find((x) => x.key === 'arpu').range, '$41–53');
});

test('reportModel: без цін і моделі бере дефолти', () => {
  const m = reportModel({ profile: {}, findings: {}, signals: {} }, rows, {}, 10000);
  assert.equal(m.model, 'B2C');
  assert.equal(m.arpuFound, false);
  assert.equal(m.assumptions.find((x) => x.key === 'arpu').value, 30);
  assert.ok(Number.isFinite(m.health));
});

test('esc екранує HTML', () => {
  assert.equal(esc('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
});

test('reportModel: бракує бенчмарків моделі, беремо B2C', () => {
  const m = reportModel({ profile: { model: 'B2B-SMB' }, findings: { arpu: 100 }, signals: {} }, rows, {}, 10000);
  assert.equal(m.assumptions.find((x) => x.key === 'gm').value, 80);
  assert.equal(m.assumptions.find((x) => x.key === 'cac').value, 2); // B2B-SMB має свій cac
  assert.ok(Number.isFinite(m.ue.ratio) && m.ue.ratio > 0);
});
