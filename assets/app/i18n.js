// Мова кабінету Zlit Insights (UA/EN). Береться з лендінгу, з якого прийшов користувач:
//   1) ?lang=uk|en в адресі (кнопка «Зареєструватися» на лендінгу додає його);
//   2) інакше мова, яку лендінг запамʼятав у localStorage (vt_lang);
//   3) інакше мова ліда з персонального посилання (leads.lang), якщо її передали в setLang;
//   4) інакше українська.
// Обрана мова зберігається у vt_lang, тож лендінг і кабінет лишаються однією мовою.
const SUPPORTED = ['uk', 'en'];

function fromUrl() {
  try { const v = new URLSearchParams(location.search).get('lang'); return SUPPORTED.includes(v) ? v : null; } catch { return null; }
}
function fromStore() {
  try { const v = JSON.parse(localStorage.getItem('vt_lang')); return SUPPORTED.includes(v) ? v : null; } catch { return null; }
}
function save(v) { try { localStorage.setItem('vt_lang', JSON.stringify(v)); } catch { /* немає сховища */ } }

const urlLang = fromUrl();
export let LANG = urlLang || fromStore() || 'uk';
export const LANG_EXPLICIT = !!(urlLang || fromStore());
if (urlLang) {
  save(urlLang);
  try { const u = new URL(location.href); u.searchParams.delete('lang'); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch { /* старий браузер */ }
}

const D = {
  uk: {
    title: 'Zlit Insights: ваш кабінет',
    signin: 'Увійти', signout: 'Вийти', loading: 'Готуємо ваш кабінет…',
    expiredH: 'Посилання більше не діє',
    expiredP: 'Персональне посилання діє 30 днів і лише до першого входу. Якщо ви вже входили, увійдіть тим самим акаунтом. Або напишіть нам, і ми надішлемо нове.',
    expiredAsk: 'Попросити нове посилання', expiredSubject: 'Нове посилання в Zlit Insights',
    startH: 'Подивіться на свій стартап очима CFO і CMO',
    startP: 'Вставте адресу лендінгу. За хвилину покажемо Health Score, юніт-економіку і три дії, які варто зробити цього тижня.',
    startLabel: 'Адреса лендінгу', startGo: 'Отримати звіт',
    startNote: 'Безкоштовно. Аналізуємо лише публічну сторінку, нічого не треба підключати.', startHave: 'Уже маєте кабінет?',
    badUrl: 'Перевірте адресу, наприклад teplo.app',
    anH: 'Аналізуємо', anP: 'Зазвичай це займає до хвилини. Сторінку можна не оновлювати.',
    an1: 'Відкриваємо лендінг і сторінку з цінами', an2: 'Шукаємо трекінг, CTA, соцмережі й блог',
    an3: 'CMO і CFO оцінюють messaging, воронку і ціни', an4: 'Рахуємо Health Score і юніт-економіку',
    failH: 'Не вдалося проаналізувати сайт', failRetry: 'Спробувати ще раз', failOther: 'Вказати іншу адресу',
    failUnknown: 'Невідома помилка', failSlow: 'Аналіз триває задовго. Оновіть сторінку за кілька хвилин.',
    startFail: 'Не вдалося почати: ', errUrl: 'адреса не схожа на сайт', errTooMany: 'у кабінеті вже 10 стартапів',
    deny: { 'forbidden': 'Немає доступу до цього стартапу', 'already running': 'Аналіз уже йде, зачекайте хвилину',
      'daily limit': 'Ліміт: 3 аналізи на добу. Спробуйте завтра', 'global limit': 'Сьогодні забагато запитів. Спробуйте завтра або напишіть нам' },
    gateSaveH: 'Збережіть кабінет', gateStartH: 'Увійдіть, щоб отримати звіт', gateSigninH: 'Вхід у кабінет',
    gateWhy: {
      save: 'Збережіть кабінет, щоб повертатися до звіту будь-коли, навіть коли посилання перестане діяти.',
      edit: 'Щоб внести свої цифри і перерахувати економіку, увійдіть. Звіт привʼяжеться до вашого акаунта.',
      pdf: 'PDF доступний після входу. Це безкоштовно, звіт привʼяжеться до вашого акаунта.',
      start: 'Увійдіть, і аналіз почнеться одразу. Це безкоштовно, звіт збережеться у вашому кабінеті.',
      expired: 'Увійдіть акаунтом, до якого привʼязали кабінет.', none: 'Увійдіть акаунтом, до якого привʼязали кабінет.',
    },
    gateSend: 'Надіслати посилання для входу',
    gateConsent: 'Дозволяю використовувати мої цифри анонімно для бенчмарків Zlit (за бажанням)',
    gateLater: 'Не зараз', gateSent: 'Готово. Відкрийте лист у цьому ж браузері і перейдіть за посиланням.',
    sendFail: 'Не вдалося надіслати: ',
    rateLimit: 'забагато листів за короткий час. Спробуйте через годину або відкрийте посилання з попереднього листа',
    linkDead: 'Посилання вже не діє. Показуємо звіти вашого акаунта', claimed: 'Кабінет збережено у вашому акаунті',
    hello: (first) => (first ? first + ', ваш кабінет готовий' : 'Ваш кабінет готовий'),
    helloP: (d) => 'Ми проаналізували ' + d + ' так, як це зробили б ваші CFO і CMO. Нижче те, що видно з лендінгу, і цифри, з яких варто почати.',
    s1: ['1. Перевірте профіль', 'Модель і категорія визначають бенчмарки.'],
    s2: ['2. Внесіть свої цифри', 'Хоча б ARPU, відтік і CAC: точність зросте.'],
    s3: ['3. Візьміть 3 дії в роботу', 'Вони дадуть найбільший приріст Health Score.'],
    reportFrom: (d, acc) => 'Звіт від ' + d + ' · точність ' + acc + ' цифр від вас', savedInAccount: ' · збережено у вашому акаунті',
    saveCab: 'Зберегти кабінет', rerun: 'Оновити аналіз', pdf: 'Завантажити PDF',
    lastErr: (e) => 'Останній повторний аналіз не вдався: ' + e + ' Показуємо попередній звіт.',
    unit: 'Юніт-економіка', funnelCta: 'Воронка і CTA', channels: 'Канали', prices: 'Ціни',
    stepsToPay: (n) => n + ' кроки до оплати', nothingFound: 'нічого не знайдено', foundN: (n) => n + ' знайдено',
    howScore: 'Як рахується',
    howScoreP: 'Пʼять сигналів з вагами: юніт-економіка 30, messaging 20, воронка 20, tracking 15, канали 15. Зелений дає 100 балів, жовтий 50, червоний 0.',
    actionsH: 'Три дії на цей тиждень',
    area: { messaging: 'Messaging', funnel: 'Воронка', tracking: 'Tracking', channels: 'Канали', pricing: 'Ціни', unit: 'Юніт-економіка' },
    profileH: 'Як ми вас бачимо', profileOk: 'Профіль підтверджено', profileYes: 'Так, усе вірно', profileNo: 'Щось не так',
    profileSubject: (d) => 'Виправити профіль: ' + d, tabsLabel: 'Розділи звіту', printFoot: (d) => 'Zlit Insights · zlit.io · звіт для ' + d,
    signal: { g: 'Зелений', y: 'Жовтий', r: 'Червоний', n: 'Немає даних' },
    msgP: (s) => 'Перший екран і тексти лендінгу: ' + s + ' / 100.', noChecks: 'Перевірок немає.',
    mainCta: 'Головний CTA: ', notFound: 'не знайдено', stepsLabel: ' · кроків до оплати: ',
    trackFound: 'Знайдено: ', trackNone: 'На лендінгу не знайдено жодного трекера.',
    adsYes: 'Рекламний піксель є, CAC можна рахувати по каналах.',
    adsNo: 'Немає рекламного пікселя (Meta, Google Ads, LinkedIn): без нього не порахувати CAC по каналах.',
    socials: 'Соцмережі: ', socialsNone: 'Посилань на соцмережі не знайдено.', blogYes: ' · є блог', blogNo: ' · блогу не знайдено',
    plans: 'Тарифи на сайті: ', arpuNote: ' (60/30/10 від найдешевшого)',
    noPrices: 'Цін на сайті не знайдено. ARPU взято з бенчмарку, впишіть свій на вкладці CFO.',
    trialYes: 'Є безкоштовний trial.', trialNo: 'Trial не знайдено.',
    unitTxt: { g: 'Економіка сходиться: LTV втричі більший за CAC і окупність до року.', y: 'Економіка на межі: або LTV:CAC нижче 3×, або окупність довша за рік.', r: 'Економіка не сходиться: клієнт коштує більше, ніж приносить.' },
    cacMax: 'Допустимий CAC', payback: 'Окупність CAC', months: ' міс',
    howLtv: 'ARPU × маржа ÷ відтік', howRatio: 'норма від 3×', howPayback: 'CAC ÷ (ARPU × маржа), норма до 12',
    assumH: 'Припущення',
    assumP: (edited, model) => (edited ? 'Де немає ваших цифр, беремо' : 'Поки ви не внесли свої цифри, беремо') + ' медіану бенчмарку для вашої моделі (' + model + ').',
    thMetric: 'Показник', thValue: 'Значення', thRange: 'Діапазон ринку', thSrc: 'Джерело',
    yourData: 'ваші дані', src: { 'бенчмарк': 'бенчмарк', 'з лендінгу': 'з лендінгу', 'дані фаундера': 'ваші дані' },
    saveNums: 'Зберегти цифри', cancel: 'Скасувати', emptyBack: 'Порожнє поле повертає бенчмарк.', enterNums: 'Внести свої цифри',
    a: { arpu: ['ARPU', 'середній дохід з клієнта за місяць'], gm: ['Валова маржа', 'GM'], churn: ['Відтік', 'churn на місяць'],
      v2s: ['Візит → реєстрація', 'конверсія лендінгу'], s2p: ['Реєстрація → оплата', 'конверсія в платних'], cac: ['CAC', 'вартість залучення клієнта'] },
    rfH: 'Зворотна воронка', rfTarget: 'Ціль MRR',
    rfP: (t) => 'Що потрібно щомісяця, щоб за 12 місяців вийти на <b>' + t + ' MRR</b> з урахуванням відтоку.',
    visitors: 'Відвідувачів на місяць', signups: 'Реєстрацій на місяць', newPaid: 'Нових платних на місяць', budget: 'Бюджет на залучення',
    perMonth: '/міс', howVisitors: 'реєстрації ÷ конверсія лендінгу', howSignups: 'нові платні ÷ конверсія в оплату',
    howNewPaid: 'приріст плюс заміна відтоку', howBudget: 'нові платні × CAC',
    rfNeed: (c, a) => 'Потрібно ' + c + ' платних клієнтів при ARPU ' + a + '.', howCalc: 'Як пораховано',
    recsH: 'Рекомендації та наступні кроки', nextStep: 'Наступний крок: ',
    checkVal: (n) => 'Перевірте значення: ' + n, saveFail: 'Не вдалося зберегти: ', numsSaved: 'Цифри збережено, звіт перераховано',
  },
  en: {
    title: 'Zlit Insights: your cabinet',
    signin: 'Sign in', signout: 'Sign out', loading: 'Preparing your cabinet…',
    expiredH: 'This link no longer works',
    expiredP: 'A personal link works for 30 days and only until the first sign-in. If you have signed in before, use the same account. Or write to us and we will send a new one.',
    expiredAsk: 'Ask for a new link', expiredSubject: 'New Zlit Insights link',
    startH: 'See your startup through the eyes of a CFO and a CMO',
    startP: 'Paste your landing page address. In about a minute you get a Health Score, unit economics and three actions worth doing this week.',
    startLabel: 'Landing page address', startGo: 'Get my report',
    startNote: 'Free. We only analyse the public page, nothing to connect.', startHave: 'Already have a cabinet?',
    badUrl: 'Check the address, for example teplo.app',
    anH: 'Analysing', anP: 'This usually takes up to a minute. No need to refresh the page.',
    an1: 'Opening the landing page and the pricing page', an2: 'Looking for tracking, CTAs, social links and a blog',
    an3: 'The CMO and CFO review messaging, funnel and pricing', an4: 'Calculating the Health Score and unit economics',
    failH: 'We could not analyse the site', failRetry: 'Try again', failOther: 'Use another address',
    failUnknown: 'Unknown error', failSlow: 'The analysis is taking too long. Refresh the page in a few minutes.',
    startFail: 'Could not start: ', errUrl: 'this does not look like a website address', errTooMany: 'you already have 10 startups in your cabinet',
    deny: { 'forbidden': 'You have no access to this startup', 'already running': 'The analysis is already running, give it a minute',
      'daily limit': 'Limit: 3 analyses a day. Try again tomorrow', 'global limit': 'Too many requests today. Try tomorrow or write to us' },
    gateSaveH: 'Save your cabinet', gateStartH: 'Sign in to get your report', gateSigninH: 'Sign in to your cabinet',
    gateWhy: {
      save: 'Save your cabinet to come back to the report any time, even after the link expires.',
      edit: 'Sign in to enter your own numbers and recalculate the economics. The report will be linked to your account.',
      pdf: 'PDF is available after signing in. It is free, and the report will be linked to your account.',
      start: 'Sign in and the analysis starts right away. It is free, and the report stays in your cabinet.',
      expired: 'Sign in with the account your cabinet is linked to.', none: 'Sign in with the account your cabinet is linked to.',
    },
    gateSend: 'Email me a sign-in link',
    gateConsent: 'I allow Zlit to use my numbers anonymously for benchmarks (optional)',
    gateLater: 'Not now', gateSent: 'Done. Open the email in this same browser and follow the link.',
    sendFail: 'Could not send: ',
    rateLimit: 'too many emails in a short time. Try again in an hour or use the link from the previous email',
    linkDead: 'The link no longer works. Showing the reports in your account', claimed: 'Your cabinet is saved to your account',
    hello: (first) => (first ? first + ', your cabinet is ready' : 'Your cabinet is ready'),
    helloP: (d) => 'We analysed ' + d + ' the way your CFO and CMO would. Below is what the landing page shows and the numbers to start with.',
    s1: ['1. Check the profile', 'The model and category decide the benchmarks.'],
    s2: ['2. Enter your numbers', 'At least ARPU, churn and CAC: accuracy goes up.'],
    s3: ['3. Take on the 3 actions', 'They raise your Health Score the most.'],
    reportFrom: (d, acc) => 'Report of ' + d + ' · accuracy ' + acc + ' numbers from you', savedInAccount: ' · saved to your account',
    saveCab: 'Save cabinet', rerun: 'Run analysis again', pdf: 'Download PDF',
    lastErr: (e) => 'The latest re-analysis failed: ' + e + ' Showing the previous report.',
    unit: 'Unit economics', funnelCta: 'Funnel and CTA', channels: 'Channels', prices: 'Pricing',
    stepsToPay: (n) => n + ' steps to pay', nothingFound: 'nothing found', foundN: (n) => n + ' found',
    howScore: 'How it is scored',
    howScoreP: 'Five weighted signals: unit economics 30, messaging 20, funnel 20, tracking 15, channels 15. Green scores 100, yellow 50, red 0.',
    actionsH: 'Three actions for this week',
    area: { messaging: 'Messaging', funnel: 'Funnel', tracking: 'Tracking', channels: 'Channels', pricing: 'Pricing', unit: 'Unit economics' },
    profileH: 'How we see you', profileOk: 'Profile confirmed', profileYes: 'Yes, that is right', profileNo: 'Something is off',
    profileSubject: (d) => 'Fix profile: ' + d, tabsLabel: 'Report sections', printFoot: (d) => 'Zlit Insights · zlit.io · report for ' + d,
    signal: { g: 'Green', y: 'Yellow', r: 'Red', n: 'No data' },
    msgP: (s) => 'First screen and landing copy: ' + s + ' / 100.', noChecks: 'No checks.',
    mainCta: 'Main CTA: ', notFound: 'not found', stepsLabel: ' · steps to pay: ',
    trackFound: 'Found: ', trackNone: 'No trackers found on the landing page.',
    adsYes: 'There is an ad pixel, so CAC can be measured per channel.',
    adsNo: 'No ad pixel (Meta, Google Ads, LinkedIn): without it you cannot measure CAC per channel.',
    socials: 'Social: ', socialsNone: 'No social links found.', blogYes: ' · has a blog', blogNo: ' · no blog found',
    plans: 'Plans on the site: ', arpuNote: ' (60/30/10 from the cheapest)',
    noPrices: 'No prices found on the site. ARPU comes from the benchmark; enter yours on the CFO tab.',
    trialYes: 'There is a free trial.', trialNo: 'No trial found.',
    unitTxt: { g: 'The economics work: LTV is three times CAC and payback is under a year.', y: 'The economics are borderline: either LTV:CAC is below 3× or payback is over a year.', r: 'The economics do not work: a customer costs more than they bring.' },
    cacMax: 'Affordable CAC', payback: 'CAC payback', months: ' mo',
    howLtv: 'ARPU × margin ÷ churn', howRatio: 'healthy from 3×', howPayback: 'CAC ÷ (ARPU × margin), healthy up to 12',
    assumH: 'Assumptions',
    assumP: (edited, model) => (edited ? 'Where you have not entered numbers, we use' : 'Until you enter your numbers, we use') + ' the benchmark median for your model (' + model + ').',
    thMetric: 'Metric', thValue: 'Value', thRange: 'Market range', thSrc: 'Source',
    yourData: 'your data', src: { 'бенчмарк': 'benchmark', 'з лендінгу': 'from landing', 'дані фаундера': 'your data' },
    saveNums: 'Save numbers', cancel: 'Cancel', emptyBack: 'An empty field brings back the benchmark.', enterNums: 'Enter your numbers',
    a: { arpu: ['ARPU', 'average monthly revenue per customer'], gm: ['Gross margin', 'GM'], churn: ['Churn', 'monthly churn'],
      v2s: ['Visit → signup', 'landing conversion'], s2p: ['Signup → paid', 'paid conversion'], cac: ['CAC', 'customer acquisition cost'] },
    rfH: 'Reverse funnel', rfTarget: 'MRR target',
    rfP: (t) => 'What you need each month to reach <b>' + t + ' MRR</b> in 12 months, accounting for churn.',
    visitors: 'Visitors a month', signups: 'Signups a month', newPaid: 'New paying a month', budget: 'Acquisition budget',
    perMonth: '/mo', howVisitors: 'signups ÷ landing conversion', howSignups: 'new paying ÷ paid conversion',
    howNewPaid: 'growth plus churn replacement', howBudget: 'new paying × CAC',
    rfNeed: (c, a) => 'You need ' + c + ' paying customers at ARPU ' + a + '.', howCalc: 'How it is calculated',
    recsH: 'Recommendations and next steps', nextStep: 'Next step: ',
    checkVal: (n) => 'Check the value: ' + n, saveFail: 'Could not save: ', numsSaved: 'Numbers saved, report recalculated',
  },
};

export let T = D[LANG];
export const LOCALE = () => (LANG === 'en' ? 'en-GB' : 'uk-UA');

// Перед відправкою листа входу: запамʼятати поточну мову в цьому браузері. Посилання з листа веде на чисту
// адресу /app/ (без ?lang=, бо Supabase пускає лише точні Redirect URLs), і мова береться з localStorage.
// Якщо лист відкрили на іншому пристрої, там буде мова за замовчуванням.
export function rememberLang() { save(LANG); }

// Мова ліда з персонального посилання діє, лише якщо користувач не обрав мову сам.
export function setLang(v) {
  if (!SUPPORTED.includes(v) || v === LANG) return false;
  LANG = v; T = D[v];
  applyStatic();
  return true;
}

// Статичні тексти сторінки: елементи з data-i18n="ключ" (текст) і data-i18n-attr="атрибут:ключ".
export function applyStatic(root = document) {
  document.documentElement.lang = LANG;
  document.title = T.title;
  root.querySelectorAll('[data-i18n]').forEach((el) => { const v = T[el.dataset.i18n]; if (typeof v === 'string') el.textContent = v; });
  root.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    const [attr, key] = el.dataset.i18nAttr.split(':'); if (typeof T[key] === 'string') el.setAttribute(attr, T[key]);
  });
}
