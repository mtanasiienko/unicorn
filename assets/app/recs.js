// Рекомендації й наступні кроки для кожного блоку звіту кабінету.
// Джерела:
//   1) Claude під час аналізу (reports.signals.recommendations[блок]) — для messaging, funnel, tracking, channels, pricing, unit;
//   2) правила з цифр і знахідок — для юніт-економіки та зворотної воронки завжди (цифри змінює фаундер),
//      а для решти блоків — якщо Claude нічого не дав (старі звіти).
// Повертає [{ advice, next }], не більше MAX на блок.
const MAX = 3;

const pct = (x) => Math.round(x * 10) / 10;

// Правила для кожної мови. ctx: { checks, funnel, trackers, socials, blog, prices, trial, ue, v, bench, fu, target, money, num }.
const RULES = {
  uk: {
    messaging: (c) => c.checks.filter((x) => !x.pass).slice(0, MAX)
      .map((x) => ({ advice: x.label, next: x.note || 'Перепишіть цей елемент першого екрана і покажіть 5 людям з вашої аудиторії.' })),
    funnel: (c) => [
      ...(c.funnel.steps_to_pay > 3 ? [{ advice: 'Шлях до оплати задовгий: ' + c.funnel.steps_to_pay + ' кроки. Кожен крок втрачає частину людей.', next: 'Пройдіть шлях від лендінгу до оплати самі і приберіть хоча б один крок.' }] : []),
      ...(c.funnel.friction || []).map((f) => ({ advice: f, next: 'Перевірте цю точку тертя на 5 нових користувачах і зніміть її.' })),
      ...(c.funnel.primary_cta ? [] : [{ advice: 'Немає одного головного CTA на першому екрані.', next: 'Залиште одну головну кнопку з дієсловом і результатом.' }]),
    ],
    tracking: (c) => [
      ...(c.hasAnalytics ? [] : [{ advice: 'Без аналітики ви не бачите, звідки люди приходять і де відпадають.', next: 'Поставте GA4 або Plausible і перевірте, що рахуються візити.' }]),
      ...(c.hasAds ? [] : [{ advice: 'Без рекламного пікселя не порахувати CAC по каналах.', next: 'Поставте Meta Pixel і тег Google Ads, навіть якщо реклами ще немає.' }]),
      { advice: 'Воронку видно лише тоді, коли реєстрація й оплата позначені як події.', next: 'Налаштуйте події sign_up і purchase як конверсії в аналітиці.' },
    ],
    channels: (c) => [
      ...(c.blog ? [] : [{ advice: 'Немає блогу: органічний пошук і AI-видача не мають за що зачепитися.', next: 'Опублікуйте одну статтю на тему головного болю вашого клієнта.' }]),
      ...(c.socials.length >= 2 ? [] : [{ advice: 'Мало каналів, де вас можна знайти й перевірити.', next: 'Додайте на сайт посилання на LinkedIn або Telegram, де ви реально активні.' }]),
      { advice: 'Найдешевший перший канал зазвичай там, де вже є ваша аудиторія.', next: 'Випишіть 3 спільноти вашого клієнта і зайдіть в одну з корисним постом.' },
    ],
    pricing: (c) => [
      ...(c.prices.length ? [] : [{ advice: 'Цін на сайті немає: частина людей іде, не дізнавшись вартість.', next: 'Опублікуйте хоча б стартову ціну або «від $…».' }]),
      ...(c.trial ? [] : [{ advice: 'Немає trial: людям важче спробувати без ризику.', next: 'Додайте trial на 7–14 днів або гарантію повернення грошей.' }]),
      ...(c.prices.length === 1 ? [{ advice: 'Один тариф не дає вибору і не росте з клієнтом.', next: 'Додайте дорожчий тариф з додатковою цінністю для активних клієнтів.' }] : []),
    ],
    unit: (c) => {
      const out = [];
      if (c.ue.ratio < 3) out.push({ advice: 'LTV:CAC ' + c.num(c.ue.ratio) + '×, нижче норми 3×: кожен новий клієнт окупається погано.', next: 'Підніміть ARPU (річний план, дорожчий тариф) або знизьте CAC до ' + c.money(c.ue.cacMax) + '.' });
      if (c.ue.payback > 12) out.push({ advice: 'Окупність CAC ' + c.num(c.ue.payback) + ' міс, довше за рік: росте потреба в грошах.', next: 'Запропонуйте річну оплату наперед зі знижкою 15–20%.' });
      if (c.bench.churn && c.v.churn > c.bench.churn.median) out.push({ advice: 'Відтік ' + pct(c.v.churn) + '% вищий за медіану ринку ' + c.bench.churn.median + '%.', next: 'Поговоріть з 3 клієнтами, які пішли, і виправте головну причину.' });
      if (!c.edited) out.push({ advice: 'Розрахунок поки на бенчмарках, а не на ваших цифрах.', next: 'Внесіть свої ARPU, відтік і CAC у таблиці припущень нижче.' });
      if (!out.length) out.push({ advice: 'Економіка сходиться: можна сміливіше вкладати в залучення.', next: 'Збільшуйте бюджет на канал з найнижчим CAC, поки CAC до ' + c.money(c.ue.cacMax) + '.' });
      return out;
    },
    rfunnel: (c) => [
      { advice: 'Щоб вийти на ' + c.money(c.target) + ' MRR за рік, потрібно ~' + c.fmt(c.fu.visitors) + ' відвідувачів на місяць.', next: 'Подивіться поточний трафік в аналітиці і порахуйте, скільки бракує.' },
      { advice: 'На залучення потрібно ~' + c.money(c.fu.budget) + ' на місяць при CAC ' + c.money(c.v.cac) + '.', next: 'Закладіть цю суму в план або знайдіть канал з нижчим CAC.' },
      ...(c.bench.s2p && c.v.s2p < c.bench.s2p.median ? [{ advice: 'Конверсія в оплату ' + pct(c.v.s2p) + '% нижча за медіану ' + c.bench.s2p.median + '%: потрібно більше трафіку.', next: 'Покращіть онбординг до першої цінності за 5 хвилин.' }] : []),
    ],
  },
  en: {
    messaging: (c) => c.checks.filter((x) => !x.pass).slice(0, MAX)
      .map((x) => ({ advice: x.label, next: x.note || 'Rewrite this part of the first screen and show it to 5 people from your audience.' })),
    funnel: (c) => [
      ...(c.funnel.steps_to_pay > 3 ? [{ advice: 'The path to payment is long: ' + c.funnel.steps_to_pay + ' steps. Each step loses people.', next: 'Walk the path from landing to payment yourself and remove at least one step.' }] : []),
      ...(c.funnel.friction || []).map((f) => ({ advice: f, next: 'Test this friction point with 5 new users and remove it.' })),
      ...(c.funnel.primary_cta ? [] : [{ advice: 'There is no single main CTA on the first screen.', next: 'Keep one main button with a verb and an outcome.' }]),
    ],
    tracking: (c) => [
      ...(c.hasAnalytics ? [] : [{ advice: 'Without analytics you cannot see where people come from or where they drop off.', next: 'Install GA4 or Plausible and check that visits are counted.' }]),
      ...(c.hasAds ? [] : [{ advice: 'Without an ad pixel you cannot measure CAC per channel.', next: 'Install the Meta Pixel and the Google Ads tag, even before running ads.' }]),
      { advice: 'The funnel is visible only when signup and payment are tracked as events.', next: 'Set up sign_up and purchase events as conversions in analytics.' },
    ],
    channels: (c) => [
      ...(c.blog ? [] : [{ advice: 'No blog: organic search and AI answers have nothing to pick up.', next: 'Publish one article about your customer’s main pain.' }]),
      ...(c.socials.length >= 2 ? [] : [{ advice: 'Few places where people can find and check you.', next: 'Link your LinkedIn or Telegram where you are actually active.' }]),
      { advice: 'The cheapest first channel is usually where your audience already gathers.', next: 'List 3 communities of your customers and join one with a useful post.' },
    ],
    pricing: (c) => [
      ...(c.prices.length ? [] : [{ advice: 'No prices on the site: some people leave without learning the cost.', next: 'Publish at least a starting price or “from $…”.' }]),
      ...(c.trial ? [] : [{ advice: 'No trial: it is harder to try without risk.', next: 'Add a 7–14 day trial or a money-back guarantee.' }]),
      ...(c.prices.length === 1 ? [{ advice: 'One plan gives no choice and does not grow with the customer.', next: 'Add a higher plan with extra value for active customers.' }] : []),
    ],
    unit: (c) => {
      const out = [];
      if (c.ue.ratio < 3) out.push({ advice: 'LTV:CAC is ' + c.num(c.ue.ratio) + '×, below the healthy 3×: new customers pay back poorly.', next: 'Raise ARPU (annual plan, higher tier) or bring CAC down to ' + c.money(c.ue.cacMax) + '.' });
      if (c.ue.payback > 12) out.push({ advice: 'CAC payback is ' + c.num(c.ue.payback) + ' months, over a year: you need more cash to grow.', next: 'Offer annual prepayment with a 15–20% discount.' });
      if (c.bench.churn && c.v.churn > c.bench.churn.median) out.push({ advice: 'Churn of ' + pct(c.v.churn) + '% is above the market median of ' + c.bench.churn.median + '%.', next: 'Talk to 3 customers who left and fix the main reason.' });
      if (!c.edited) out.push({ advice: 'The calculation still uses benchmarks, not your numbers.', next: 'Enter your ARPU, churn and CAC in the assumptions table below.' });
      if (!out.length) out.push({ advice: 'The economics work: you can invest in acquisition more boldly.', next: 'Grow the budget of your lowest-CAC channel while CAC stays under ' + c.money(c.ue.cacMax) + '.' });
      return out;
    },
    rfunnel: (c) => [
      { advice: 'To reach ' + c.money(c.target) + ' MRR in a year you need ~' + c.fmt(c.fu.visitors) + ' visitors a month.', next: 'Check your current traffic in analytics and work out the gap.' },
      { advice: 'Acquisition needs ~' + c.money(c.fu.budget) + ' a month at a CAC of ' + c.money(c.v.cac) + '.', next: 'Put this amount in your plan or find a channel with lower CAC.' },
      ...(c.bench.s2p && c.v.s2p < c.bench.s2p.median ? [{ advice: 'Paid conversion of ' + pct(c.v.s2p) + '% is below the median of ' + c.bench.s2p.median + '%: you need more traffic.', next: 'Improve onboarding so users reach first value in 5 minutes.' }] : []),
    ],
  },
};

// area: messaging | funnel | tracking | channels | pricing | unit | rfunnel.
export function blockRecs(area, lang, fromClaude, ctx) {
  const rules = (RULES[lang] || RULES.uk)[area];
  const ai = (fromClaude || []).filter((x) => x && x.advice).map((x) => ({ advice: x.advice, next: x.next_step || '' }));
  if (area === 'unit' || area === 'rfunnel') return [...rules(ctx), ...ai].slice(0, MAX); // цифри фаундера важливіші
  return (ai.length ? ai : rules(ctx)).slice(0, MAX);
}
