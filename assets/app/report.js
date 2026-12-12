// Зводить звіт із бази (reports), бенчмарки й цифри фаундера в те, що показує кабінет і адмінка.
import * as calc from './calc.js';

// ARPU за замовчуванням, якщо на лендінгу не знайшли цін (з позначкою «бенчмарк»).
export const DEFAULT_ARPU = { 'B2C': 30, 'B2B-SMB': 100, 'B2B-MM': 500 };

export function reportModel(report, benchRows, overrides = {}, target = 10000) {
  const prof = (report && report.profile) || {};
  const model = DEFAULT_ARPU[prof.model] ? prof.model : 'B2C';
  // Якщо для моделі бракує якогось бенчмарку, беремо його з B2C, щоб розрахунок не ламався.
  const bench = Object.assign({}, calc.pickBenchmarks(benchRows, 'B2C', '*'), calc.pickBenchmarks(benchRows, model, prof.category || '*'));
  const found = report && report.findings && Number(report.findings.arpu);
  const arpu = found > 0
    ? { value: found, range: '$' + Math.round(found * 0.87) + '–' + Math.round(found * 1.13), src: 'з лендінгу' }
    : { value: DEFAULT_ARPU[model], range: '', src: 'бенчмарк' };
  const base = calc.baseFromBenchmarks(bench, arpu);
  const s = (report && report.signals) || {};
  const signals = {
    messaging: s.messaging && s.messaging.signal, funnel: s.funnel && s.funnel.signal,
    tracking: s.tracking && s.tracking.signal, channels: s.channels && s.channels.signal,
  };
  const out = calc.computeReport({ base, overrides, target, signals });
  const values = Object.fromEntries(out.assumptions.map((r) => [r.key, r.value]));
  return Object.assign(out, { model, arpuFound: found > 0, bench, values, edited: out.assumptions.some((r) => r.founder) });
}

export const SIGNAL_LABEL = { g: 'Зелений', y: 'Жовтий', r: 'Червоний' };
export const money = (x) => (Number.isFinite(x) ? '$' + Math.round(x).toLocaleString('en-US') : '—');
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
