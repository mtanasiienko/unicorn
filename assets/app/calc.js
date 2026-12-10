// Розрахунки кабінету Zlit Insights: юніт-економіка, reverse funnel, Health Score.
// Формули — з PRD, розділ 5. Модуль без залежностей: працює в браузері (<script type="module">) і в Node (тести).
// Відсотки (gm, churn, v2s, s2p) передаються як числа у відсотках: 80 означає 80%.

export const ASSUMPTION_KEYS = ['arpu', 'gm', 'churn', 'v2s', 's2p', 'cac'];
export const TARGETS = [5000, 10000, 25000, 50000];

// Ваги сигналів Health Score, у відсотках (сума 100).
export const HEALTH_WEIGHTS = { unit: 30, messaging: 20, funnel: 20, tracking: 15, channels: 15 };
const POINTS = { g: 100, y: 50, r: 0 };

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : Number(x));

// Бенчмарки з таблиці benchmarks: рядок конкретної категорії має пріоритет над '*'.
// Повертає { gm: {p25, median, p75, source}, ... } для моделі.
export function pickBenchmarks(rows, model, category) {
  const out = {};
  for (const r of rows || []) {
    if (r.model !== model) continue;
    const exact = r.category === category;
    if (!exact && r.category !== '*') continue;
    if (out[r.key] && !exact) continue;
    out[r.key] = { p25: num(r.p25), median: num(r.median), p75: num(r.p75), source: r.source || 'бенчмарк' };
  }
  return out;
}

// Припущення для моделі: база (з лендінгу або медіана бенчмарку), поверх — цифри фаундера.
// base: { arpu: {value, range, src}, gm: {...}, ... }; overrides: { arpu: 52, ... }.
// Повертає { values: {arpu, gm, ...}, rows: [{key, value, range, src, founder}], edited }.
export function resolveAssumptions(base, overrides = {}) {
  const values = {};
  const rows = [];
  let edited = 0;
  for (const key of ASSUMPTION_KEYS) {
    const b = base[key] || {};
    const has = overrides[key] !== undefined && overrides[key] !== null && Number.isFinite(num(overrides[key]));
    const value = has ? num(overrides[key]) : num(b.value);
    if (has) edited += 1;
    values[key] = value;
    rows.push({ key, value, range: b.range || '', src: has ? 'дані фаундера' : (b.src || 'бенчмарк'), founder: has });
  }
  return { values, rows, edited };
}

// Будує базу припущень з бенчмарків і знайденого на лендінгу ARPU.
export function baseFromBenchmarks(bench, arpu) {
  const fmt = (k, x) => (k === 'cac' ? '$' + x : x + '%');
  const base = {};
  for (const k of ['gm', 'churn', 'v2s', 's2p', 'cac']) {
    const b = bench[k];
    if (b) base[k] = { value: b.median, range: fmt(k, b.p25) + '–' + fmt(k, b.p75), src: 'бенчмарк' };
  }
  if (arpu && Number.isFinite(num(arpu.value))) {
    base.arpu = { value: num(arpu.value), range: arpu.range || '', src: arpu.src || 'з лендінгу' };
  }
  return base;
}

// ARPU з тарифів лендінгу: зважено 60 / 30 / 10 від найдешевшого (решта тарифів ігнорується).
export function arpuFromPlans(prices) {
  const p = (prices || []).map(num).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b).slice(0, 3);
  if (!p.length) return null;
  const w = [[1], [0.7, 0.3], [0.6, 0.3, 0.1]][p.length - 1];
  return Math.round(p.reduce((s, x, i) => s + x * w[i], 0));
}

export function unitEconomics(v) {
  const gp = v.arpu * v.gm / 100;                 // валовий прибуток на клієнта за місяць
  const ltv = v.churn > 0 ? gp / (v.churn / 100) : 0;
  const cacMax = ltv / 3;
  const ratio = v.cac > 0 ? ltv / v.cac : 0;
  const payback = gp > 0 ? v.cac / gp : Infinity; // місяців
  return { gp, ltv, cacMax, ratio, payback };
}

export const ratioSignal = (ratio) => (ratio >= 3 ? 'g' : ratio >= 1 ? 'y' : 'r');
export const paybackSignal = (m) => (m <= 12 ? 'g' : m <= 18 ? 'y' : 'r');
export function unitSignal(ue) {
  if (ue.ratio >= 3 && ue.payback <= 12) return 'g';
  if (ue.ratio >= 1 && ue.payback <= 18) return 'y';
  return 'r';
}

// Що потрібно щомісяця, щоб дійти до цілі MRR за 12 місяців з урахуванням відтоку.
export function reverseFunnel(target, v) {
  const customers = Math.ceil(target / Math.max(v.arpu, 1));
  const newPaid = Math.ceil(customers / 12 + customers * v.churn / 100 / 2);
  const signups = Math.ceil(newPaid / Math.max(v.s2p / 100, 0.001));
  const visitors = Math.ceil(signups / Math.max(v.v2s / 100, 0.001));
  const budget = newPaid * v.cac;
  return { customers, newPaid, signups, visitors, budget };
}

// signals: { unit: 'g'|'y'|'r', messaging: ..., funnel: ..., tracking: ..., channels: ... }.
// Відсутній сигнал рахується як жовтий (немає даних — середня оцінка).
export function healthScore(signals) {
  let total = 0;
  for (const [k, w] of Object.entries(HEALTH_WEIGHTS)) {
    const s = POINTS[signals[k]] !== undefined ? signals[k] : 'y';
    total += POINTS[s] * w / 100;
  }
  return Math.round(total);
}

// Усе разом: те, що показує звіт.
export function computeReport({ base, overrides, target, signals }) {
  const a = resolveAssumptions(base, overrides);
  const ue = unitEconomics(a.values);
  const unit = unitSignal(ue);
  const allSignals = Object.assign({}, signals, { unit });
  return {
    assumptions: a.rows,
    accuracy: a.edited + ' / ' + ASSUMPTION_KEYS.length,
    ue,
    signals: allSignals,
    health: healthScore(allSignals),
    funnel: reverseFunnel(target, a.values),
  };
}
