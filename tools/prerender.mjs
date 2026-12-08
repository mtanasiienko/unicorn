// Пре-рендер лендінгу Zlit для пошукових систем і соцмереж.
//
// Що робить: запускає index.html у jsdom (як браузер без екрана), бере готовий HTML
// головної сторінки й вписує його між маркерами <!-- seo:...:start/end -->.
// Так краулери одразу бачать H1, тексти, каталог і FAQ без виконання JavaScript.
// Після завантаження JS перемальовує сторінку тим самим вмістом.
//
// Генерує:
//   index.html     — українська версія (маркери оновлюються на місці)
//   en/index.html  — англійська версія (повна копія, не редагуйте її вручну)
//   privacy/, terms/, en/privacy/, en/terms/ — політика й умови окремими сторінками (з LEGAL в index.html)
//   404.html
//   sitemap.xml
//
// Запуск: npm install && npm run build
//   --offline  не звертатися до Supabase (у каталозі будуть лише демо-картки)
//
// Тексти, title і description редагуйте в об'єкті T в index.html, потім запустіть build.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://zlit.io';
const OFFLINE = process.argv.includes('--offline');
const LANGS = {
  uk: { path: '/', locale: 'uk_UA', alt: 'en_US' },
  en: { path: '/en/', locale: 'en_US', alt: 'uk_UA' },
};
const LEGAL_PAGES = {
  privacy: { uk: ['Політика конфіденційності — Zlit', 'Які дані збирає каталог стартапів Zlit, навіщо і як ними керувати.'],
             en: ['Privacy Policy — Zlit', 'What data the Zlit startup catalog collects, why, and how you can control it.'] },
  terms:   { uk: ['Умови використання — Zlit', 'Умови додавання стартапу до каталогу Zlit.'],
             en: ['Terms of Use — Zlit', 'Terms for listing a startup in the Zlit catalog.'] },
};
const pathOf = (lang, page) => LANGS[lang].path + (page ? page + '/' : '');

const BLOCKS = ['head', 'noscript', 'app'];
const marker = (name) => new RegExp(`(<!-- seo:${name}:start[^>]*-->)[\\s\\S]*?(<!-- seo:${name}:end -->)`);
const fill = (html, name, content) => {
  if (!marker(name).test(html)) throw new Error(`Маркер seo:${name} не знайдено в index.html`);
  return html.replace(marker(name), (_, a, b) => `${a}\n${content}\n${b}`);
};
const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const text = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const jsonLd = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

function headBlock(lang, L, ctx) {
  const url = SITE + LANGS[lang].path;
  const img = `${SITE}/assets/og-image.jpg?v=2`;
  return [
    `<title>${text(L.docTitle)}</title>`,
    `<meta name="description" content="${attr(L.metaDesc)}">`,
    `<link rel="canonical" href="${url}">`,
    ...Object.entries(LANGS).map(([k, v]) => `<link rel="alternate" hreflang="${k}" href="${SITE}${v.path}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}/">`,
    `<link rel="icon" href="/favicon.ico" sizes="48x48">`,
    `<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">`,
    `<link rel="icon" href="/assets/favicon-96.png" type="image/png" sizes="96x96">`,
    `<link rel="icon" href="/assets/favicon-32.png" type="image/png" sizes="32x32">`,
    `<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">`,
    `<link rel="manifest" href="/site.webmanifest">`,
    `<meta name="theme-color" content="#2D2DE0">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="Zlit">`,
    `<meta property="og:title" content="${attr(L.docTitle)}">`,
    `<meta property="og:description" content="${attr(L.metaDesc)}">`,
    `<meta property="og:locale" content="${LANGS[lang].locale}">`,
    `<meta property="og:locale:alternate" content="${LANGS[lang].alt}">`,
    `<meta property="og:url" content="${url}">`,
    `<meta property="og:image" content="${img}">`,
    `<meta property="og:image:secure_url" content="${img}">`,
    `<meta property="og:image:type" content="image/jpeg">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    `<meta property="og:image:alt" content="${attr(L.ogAlt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${attr(L.docTitle)}">`,
    `<meta name="twitter:description" content="${attr(L.metaDesc)}">`,
    `<meta name="twitter:image" content="${img}">`,
    `<meta name="twitter:image:alt" content="${attr(L.ogAlt)}">`,
    jsonLd(structuredData(lang, L, ctx)),
  ].join('\n');
}

function structuredData(lang, L, { sameAs, email, startups }) {
  const url = SITE + LANGS[lang].path;
  const org = {
    '@type': 'Organization', '@id': `${SITE}/#organization`, name: 'Zlit', url: `${SITE}/`,
    logo: { '@type': 'ImageObject', url: `${SITE}/assets/zlit-logo.png` },
    email, description: L.about,
  };
  if (sameAs.length) org.sameAs = sameAs;
  const graph = [
    org,
    { '@type': 'WebSite', '@id': `${SITE}/#website`, url: `${SITE}/`, name: 'Zlit', inLanguage: ['uk', 'en'], publisher: { '@id': `${SITE}/#organization` } },
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: L.docTitle, description: L.metaDesc, inLanguage: lang, isPartOf: { '@id': `${SITE}/#website` }, about: { '@id': `${SITE}/#organization` } },
    { '@type': 'FAQPage', '@id': `${url}#faq`, inLanguage: lang, mainEntity: L.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ];
  // ItemList — лише справжні схвалені стартапи з бази. Демо-картки сюди не потрапляють.
  if (startups.length) {
    graph.push({
      '@type': 'ItemList', '@id': `${url}#catalog`, name: L.catalogTitle, numberOfItems: startups.length,
      itemListElement: startups.map((x, i) => ({
        '@type': 'ListItem', position: i + 1,
        item: { '@type': 'Organization', name: x.name, url: x.site, description: x[lang] || x.uk },
      })),
    });
  }
  return { '@context': 'https://schema.org', '@graph': graph };
}

async function render(source, lang) {
  const html = source.replace(/<html lang="[^"]*">/, `<html lang="${lang}">`);
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('error', (e) => console.error('[page]', e));
  virtualConsole.on('jsdomError', (e) => console.error('[page]', e.message));
  const dom = new JSDOM(html, {
    url: SITE + LANGS[lang].path,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(w) {
      // Каталог тягнемо з Supabase так само, як у браузері. Офлайн — fetch немає, лишаються демо-картки.
      if (!OFFLINE) w.fetch = (...a) => fetch(...a);
      w.scrollTo = () => {};
    },
  });
  const w = dom.window;
  await w.eval('loadCatalog()');
  const L = w.eval('T')[lang];
  const startups = w.eval('STARTUPS').filter((x) => x.db);
  const legal = w.eval('LEGAL');
  const ctx = { sameAs: w.eval('SAME_AS'), email: w.eval('CONTACT_EMAIL'), startups };
  const app = w.document.getElementById('app').innerHTML
    .replace(/^\s*<!-- seo:app:start[\s\S]*?seo:app:end -->\s*/, '').trim();
  w.close();
  let out = html;
  out = fill(out, 'head', headBlock(lang, L, ctx));
  out = fill(out, 'noscript', `<noscript><div class="noscript"><p>${text(L.about)}</p><p>${text(L.noscript)}</p></div></noscript>`);
  out = fill(out, 'app', app);
  return { out, startups: startups.length, L, legal, email: ctx.email };
}

function pageShell({ lang, title, desc, page, css, body, noindex }) {
  const alternates = page === null ? '' : Object.keys(LANGS).map((k) => `<link rel="alternate" hreflang="${k}" href="${SITE}${pathOf(k, page)}">`).join('\n') + `\n<link rel="alternate" hreflang="x-default" href="${SITE}${pathOf('uk', page)}">\n<link rel="canonical" href="${SITE}${pathOf(lang, page)}">`;
  return `<!doctype html>
<html lang="${lang}">
<head>
<!-- Згенеровано командою npm run build (tools/prerender.mjs). Не редагуйте цей файл вручну. -->
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(title)}</title>
<meta name="description" content="${attr(desc)}">
${noindex ? '<meta name="robots" content="noindex">' : alternates}
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/assets/favicon-96.png" type="image/png" sizes="96x96">
<link rel="icon" href="/assets/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#2D2DE0">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>${css}
.lp-top{background:var(--ink)}.lp-top .wrap{display:flex;align-items:center;gap:20px;flex-wrap:wrap;padding-top:16px;padding-bottom:16px}
.lp-top a{color:#fff;text-decoration:none;font-weight:600;font-size:15px}.lp-top a:hover{color:var(--yolk)}
.lp-main{padding-top:40px;padding-bottom:72px}.lp-card{background:#fff;border-radius:16px;padding:32px;max-width:760px;box-shadow:0 0 0 1.5px var(--line)}
.legal h1{font-family:var(--head);font-weight:800;letter-spacing:-.02em;font-size:32px;line-height:1.15;margin:0 0 6px}
@media (max-width:640px){.wrap{padding-left:20px;padding-right:20px}.lp-card{padding:22px}.legal h1{font-size:26px}}
</style>
</head>
<body>
${body}
</body>
</html>
`;
}

function legalPage(lang, page, L, legal, css, email) {
  const other = lang === 'uk' ? 'en' : 'uk';
  const home = LANGS[lang].path;
  const content = legal[lang][page].replace(/^<h2>([\s\S]*?)<\/h2>/, '<h1>$1</h1>');
  const body = `<div class="lp-top" role="banner"><div class="wrap">
<a href="${home}"><img src="/assets/zlit-logo-on-dark.svg" alt="Zlit" width="64" height="29" style="display:block;height:29px;width:auto"></a>
<a href="${home}" style="margin-left:auto">${text(L.navCatalog)}</a>
<a href="${pathOf(other, page)}" hreflang="${other}" lang="${other}">${other === 'uk' ? 'UA' : 'EN'}</a>
</div></div>
<main class="wrap lp-main"><article class="legal lp-card">
${content}
</article></main>
<footer><div class="wrap" style="padding-top:28px;padding-bottom:28px;display:flex;gap:24px;flex-wrap:wrap;align-items:center;font-size:14px">
<img src="/assets/zlit-logo-on-dark.svg" alt="Zlit" width="57" height="26" style="display:block;height:26px;width:auto"><span>${text(L.footerNote)}</span>
<a href="${pathOf(lang, 'privacy')}" style="margin-left:auto">Privacy Policy</a><a href="${pathOf(lang, 'terms')}">Terms</a><a href="mailto:${email}">${email}</a>
</div></footer>`;
  const [title, desc] = LEGAL_PAGES[page][lang];
  return pageShell({ lang, title, desc, page, css, body });
}

function notFoundPage(css) {
  const body = `<main class="wrap lp-main"><div class="lp-card" style="margin:0 auto;text-align:center">
<a href="/"><img src="/assets/zlit-mark.svg" alt="Zlit" width="72" height="72" style="height:72px;width:auto"></a>
<h1 class="h" style="font-size:30px;margin:16px 0 8px">Сторінку не знайдено</h1>
<p style="margin:0 0 20px;color:var(--text);font-size:16px">Можливо, посилання застаріло. Page not found.</p>
<p style="display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin:0"><a class="primary" style="padding:0 24px" href="/">До каталогу</a><a class="primary" style="padding:0 24px;background:var(--ink)" href="/en/" lang="en">Go to catalog</a></p>
</div></main>`;
  return pageShell({ lang: 'uk', title: 'Сторінку не знайдено — Zlit', desc: 'Сторінку не знайдено.', page: null, css, body, noindex: true });
}

function sitemap() {
  const urls = [null, ...Object.keys(LEGAL_PAGES)].flatMap((page) => {
    const alts = Object.keys(LANGS).map((k) => `    <xhtml:link rel="alternate" hreflang="${k}" href="${SITE}${pathOf(k, page)}"/>`).join('\n');
    return Object.keys(LANGS).map((lang) => `  <url>\n    <loc>${SITE}${pathOf(lang, page)}</loc>\n${alts}\n  </url>`);
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${urls.join('\n')}
</urlset>
`;
}

// Беремо index.html і очищаємо згенеровані блоки, щоб старий знімок не потрапив у новий.
let source = readFileSync(join(ROOT, 'index.html'), 'utf8');
for (const b of BLOCKS) source = fill(source, b, '').replace(marker(b), (_, a, z) => `${a}\n${z}`);

const uk = await render(source, 'uk');
writeFileSync(join(ROOT, 'index.html'), uk.out);

const en = await render(source, 'en');
mkdirSync(join(ROOT, 'en'), { recursive: true });
writeFileSync(join(ROOT, 'en', 'index.html'), en.out.replace('<head>', '<head>\n<!-- Згенеровано з index.html командою npm run build. Не редагуйте цей файл вручну. -->'));

const css = source.match(/<style>([\s\S]*?)<\/style>/)[1].trim();
for (const [lang, r] of Object.entries({ uk, en })) {
  for (const page of Object.keys(LEGAL_PAGES)) {
    const dir = join(ROOT, ...pathOf(lang, page).split('/').filter(Boolean));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), legalPage(lang, page, r.L, r.legal, css, r.email));
  }
}
writeFileSync(join(ROOT, '404.html'), notFoundPage(css));

writeFileSync(join(ROOT, 'sitemap.xml'), sitemap());
console.log(`Готово: index.html, en/index.html, privacy/, terms/, en/privacy/, en/terms/, 404.html, sitemap.xml. Справжніх стартапів у каталозі: ${uk.startups}${OFFLINE ? ' (офлайн-режим)' : ''}.`);
