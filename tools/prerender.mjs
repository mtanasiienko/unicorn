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
// Сторінки, які мають потрапити в sitemap.xml (крім головних мовних версій).
const EXTRA_PAGES = [];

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
  const img = `${SITE}/assets/og-image.jpg`;
  return [
    `<title>${text(L.docTitle)}</title>`,
    `<meta name="description" content="${attr(L.metaDesc)}">`,
    `<link rel="canonical" href="${url}">`,
    ...Object.entries(LANGS).map(([k, v]) => `<link rel="alternate" hreflang="${k}" href="${SITE}${v.path}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}/">`,
    `<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">`,
    `<link rel="icon" href="/assets/favicon-32.png" type="image/png" sizes="32x32">`,
    `<link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">`,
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
  const ctx = { sameAs: w.eval('SAME_AS'), email: w.eval('CONTACT_EMAIL'), startups };
  const app = w.document.getElementById('app').innerHTML
    .replace(/^\s*<!-- seo:app:start[\s\S]*?seo:app:end -->\s*/, '').trim();
  w.close();
  let out = html;
  out = fill(out, 'head', headBlock(lang, L, ctx));
  out = fill(out, 'noscript', `<noscript><div class="noscript"><p>${text(L.about)}</p><p>${text(L.noscript)}</p></div></noscript>`);
  out = fill(out, 'app', app);
  return { out, startups: startups.length };
}

function sitemap() {
  const alts = Object.entries(LANGS).map(([k, v]) => `    <xhtml:link rel="alternate" hreflang="${k}" href="${SITE}${v.path}"/>`).join('\n');
  const home = Object.values(LANGS).map((v) => `  <url>\n    <loc>${SITE}${v.path}</loc>\n${alts}\n  </url>`);
  const extra = EXTRA_PAGES.map((p) => `  <url>\n    <loc>${SITE}${p}</loc>\n  </url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${home.concat(extra).join('\n')}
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

writeFileSync(join(ROOT, 'sitemap.xml'), sitemap());
console.log(`Готово: index.html, en/index.html, sitemap.xml. Справжніх стартапів у каталозі: ${uk.startups}${OFFLINE ? ' (офлайн-режим)' : ''}.`);
