// Supabase Edge Function «analyze»: аналіз лендінгу ліда для кабінету Zlit Insights (етап 3 плану).
//
// Запит (POST, JSON, з токеном входу користувача в заголовку Authorization):
//   { "lead_id": "<uuid>" }
// Запускати може адмін (будь-який лід) або фаундер (свій лід, до 3 аналізів на добу).
// Відповідь одразу: 202 { "report_id": "<uuid>", "version": N }. Аналіз іде у фоні до ~60 секунд:
//   1) завантажує головну сторінку і сторінку з цінами (посилання з головної або /pricing);
//   2) знаходить ціни, трекінг, CTA, соцмережі й блог;
//   3) просить Claude визначити профіль стартапу, оцінити Messaging і Funnel та скласти Top-3 дії;
//   4) записує результат у reports (status ready або failed), лід переходить у статус review.
// Health Score і юніт-економіку рахує сторінка кабінету (assets/app/calc.js) з бенчмарків і цифр фаундера.
//
// Розгортання й секрети: supabase/insights.md, розділ «Етап 3».
// Чисті функції нижче (extractPage, arpuFromPlans, trackingSignal, …) не залежать від Deno і перевіряються
// тестами в Node: tools/tests/analyze.test.mjs.

export const MODEL = "claude-opus-5-5";
const PAGE_TIMEOUT_MS = 10_000;
const MAX_PAGE_BYTES = 1_500_000;
const MAX_TEXT = 12_000;
const ALLOWED_ORIGINS = [/^https:\/\/(www\.)?zlit\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

// ========= Чисті функції =========

export function siteUrl(raw: string): URL | null {
  const s = (raw || "").trim();
  if (!s || s.length > 300) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
    if (!/^https?:$/.test(u.protocol)) return null;
    if (!/\.[a-z]{2,}$/i.test(u.hostname) || /^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(u.hostname)) return null; // тільки публічні домени
    return u;
  } catch { return null; }
}

const decodeEntities = (s: string) => s
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
const clean = (s: string) => decodeEntities(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

const TRACKERS: [string, RegExp, "analytics" | "ads"][] = [
  ["GA4", /gtag\(|googletagmanager\.com\/gtag\/js|\bG-[A-Z0-9]{6,}/, "analytics"],
  ["Google Tag Manager", /googletagmanager\.com\/gtm\.js|\bGTM-[A-Z0-9]{4,}/, "analytics"],
  ["PostHog", /posthog/i, "analytics"],
  ["Mixpanel", /mixpanel/i, "analytics"],
  ["Amplitude", /amplitude\.com|amplitude\.getInstance|@amplitude/i, "analytics"],
  ["Segment", /cdn\.segment\.com|analytics\.load\(/, "analytics"],
  ["Plausible", /plausible\.io/i, "analytics"],
  ["Microsoft Clarity", /clarity\.ms/i, "analytics"],
  ["Hotjar", /hotjar/i, "analytics"],
  ["Meta Pixel", /connect\.facebook\.net\/[^"']*fbevents|fbq\(/, "ads"],
  ["TikTok Pixel", /analytics\.tiktok\.com|ttq\.load/, "ads"],
  ["LinkedIn Insight", /snap\.licdn\.com|_linkedin_partner_id/, "ads"],
  ["Google Ads", /googleadservices\.com|\bAW-\d{6,}/, "ads"],
];

const SOCIALS: [string, RegExp][] = [
  ["Instagram", /instagram\.com\//i], ["Facebook", /facebook\.com\/(?!tr\b|sharer)/i], ["LinkedIn", /linkedin\.com\/(company|in)\//i],
  ["X", /(twitter|x)\.com\/(?!intent|share)/i], ["TikTok", /tiktok\.com\/@/i], ["YouTube", /youtube\.com\/(@|c\/|channel\/)/i],
  ["Telegram", /t\.me\//i], ["Product Hunt", /producthunt\.com\//i],
];

const CTA_WORDS = /(почати|спробувати|зареєстр|купити|замовити|отримати|підписатися|записатися|demo|демо|start|try|sign ?up|get started|buy|subscribe|book|join|free trial|request)/i;
const PRICING_HREF = /(pricing|prices|price|plans|tarif|ціни|тариф)/i;
const TRIAL = /(free trial|trial|безкоштовн\w* (період|пробн)|пробн\w* період|\d+\s*(днів|days?)\s*(безкоштовно|free))/i;

export type Page = {
  title: string; description: string; h1: string[]; h2: string[]; ctas: string[];
  trackers: { name: string; kind: "analytics" | "ads" }[]; socials: string[]; blog: boolean;
  pricingHref: string | null; prices: number[]; currency: string | null; trial: boolean; text: string;
};

export function extractPrices(text: string): { prices: number[]; currency: string | null } {
  const found: number[] = [];
  let currency: string | null = null;
  const re = /(?:(\$|€|£|USD|EUR)\s?(\d{1,5}(?:[.,]\d{1,2})?))|(?:(\d{1,5}(?:[.,]\d{1,2})?)\s?(\$|€|£|грн|₴|USD|EUR|UAH))/g;
  for (const m of text.matchAll(re)) {
    const cur = m[1] || m[4];
    const val = Number((m[2] || m[3]).replace(",", "."));
    if (!(val > 0 && val <= 10000)) continue;
    currency = currency || ({ "$": "USD", "€": "EUR", "£": "GBP", "грн": "UAH", "₴": "UAH" } as Record<string, string>)[cur] || cur;
    if (!found.includes(val)) found.push(val);
  }
  return { prices: found.slice(0, 12), currency };
}

export function extractPage(html: string, base: string): Page {
  const src = html.slice(0, MAX_PAGE_BYTES);
  const pick = (re: RegExp, max: number) => [...src.matchAll(re)].map((m) => clean(m[1])).filter(Boolean).slice(0, max);
  const title = pick(/<title[^>]*>([\s\S]*?)<\/title>/gi, 1)[0] || "";
  const description = (src.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)
    || src.match(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i) || [])[1] || "";
  const hrefs = [...src.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({ href: m[1], text: clean(m[2]) }));
  const buttons = pick(/<button\b[^>]*>([\s\S]*?)<\/button>/gi, 40);
  const ctas = [...new Set([...hrefs.map((a) => a.text), ...buttons].filter((t) => t.length <= 40 && CTA_WORDS.test(t)))].slice(0, 8);
  const pricing = hrefs.find((a) => PRICING_HREF.test(a.href) || PRICING_HREF.test(a.text));
  let pricingHref: string | null = null;
  if (pricing) { try { pricingHref = new URL(pricing.href, base).toString(); } catch { /* пропускаємо */ } }
  const text = clean(src.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")).slice(0, MAX_TEXT);
  const { prices, currency } = extractPrices(text);
  return {
    title: decodeEntities(title), description: decodeEntities(description),
    h1: pick(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, 3), h2: pick(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, 8), ctas,
    trackers: TRACKERS.filter(([, re]) => re.test(src)).map(([name, , kind]) => ({ name, kind })),
    socials: SOCIALS.filter(([, re]) => hrefs.some((a) => re.test(a.href))).map(([n]) => n),
    blog: hrefs.some((a) => /\/(blog|news|articles|insights|блог|статті)(\/|$)/i.test(a.href) || /^(blog|блог)$/i.test(a.text)),
    pricingHref, prices, currency, trial: TRIAL.test(text), text,
  };
}

// Та сама формула, що в assets/app/calc.js: зважено 60 / 30 / 10 від найдешевшого тарифу.
export function arpuFromPlans(prices: number[]): number | null {
  const p = (prices || []).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b).slice(0, 3);
  if (!p.length) return null;
  const w = [[1], [0.7, 0.3], [0.6, 0.3, 0.1]][p.length - 1];
  return Math.round(p.reduce((s, x, i) => s + x * w[i], 0));
}

// Трекінг: зелений — є і аналітика, і рекламний піксель; жовтий — щось одне; червоний — нічого.
export function trackingSignal(trackers: Page["trackers"]): "g" | "y" | "r" {
  const a = trackers.some((t) => t.kind === "analytics"), ads = trackers.some((t) => t.kind === "ads");
  return a && ads ? "g" : a || ads ? "y" : "r";
}

// Канали: зелений — блог і щонайменше 2 соцмережі; жовтий — хоч один канал; червоний — нічого.
export function channelsSignal(socials: string[], blog: boolean): "g" | "y" | "r" {
  if (blog && socials.length >= 2) return "g";
  return socials.length || blog ? "y" : "r";
}

export const MESSAGING_CHECKS = [
  "H1 називає результат для клієнта, а не продукт",
  "Зрозуміло, для кого продукт",
  "Є підзаголовок, що пояснює, як це працює",
  "Основний CTA видно на першому екрані",
  "Є соціальний доказ: відгуки, логотипи, цифри",
  "Вигоди сформульовано через результат, а не функції",
  "Є відповідь на головні заперечення (ціна, ризик, FAQ)",
  "Ціни або наступний крок зрозумілі без звернення до продажів",
];

export function messagingSignal(checks: { pass: boolean }[]): { score: number; signal: "g" | "y" | "r" } {
  const n = checks.length || 1;
  const score = Math.round(checks.filter((c) => c.pass).length / n * 100);
  return { score, signal: score >= 75 ? "g" : score >= 45 ? "y" : "r" };
}

// Блоки звіту, для яких Claude дає рекомендації й наступні кроки.
export const REC_AREAS = ["messaging", "funnel", "tracking", "channels", "pricing", "unit"] as const;

// JSON-схема відповіді Claude (structured outputs).
export const LLM_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["profile", "messaging", "funnel", "actions", "recommendations"],
  properties: {
    profile: {
      type: "object", additionalProperties: false,
      required: ["category", "category_conf", "model", "model_conf", "gtm", "gtm_conf", "segment", "segment_conf", "summary"],
      properties: {
        category: { type: "string" }, category_conf: { enum: ["висока", "середня", "низька"] },
        model: { enum: ["B2C", "B2B-SMB", "B2B-MM"] }, model_conf: { enum: ["висока", "середня", "низька"] },
        gtm: { enum: ["PLG", "Sales-led", "Hybrid"] }, gtm_conf: { enum: ["висока", "середня", "низька"] },
        segment: { enum: ["Consumer", "SMB", "Mid-market"] }, segment_conf: { enum: ["висока", "середня", "низька"] },
        summary: { type: "string" },
      },
    },
    messaging: {
      type: "object", additionalProperties: false, required: ["checks"],
      properties: {
        checks: {
          type: "array",
          items: { type: "object", additionalProperties: false, required: ["label", "pass", "note"],
            properties: { label: { type: "string" }, pass: { type: "boolean" }, note: { type: "string" } } },
        },
      },
    },
    funnel: {
      type: "object", additionalProperties: false, required: ["primary_cta", "steps_to_pay", "friction", "signal", "summary"],
      properties: {
        primary_cta: { type: "string" }, steps_to_pay: { type: "integer" },
        friction: { type: "array", items: { type: "string" } },
        signal: { enum: ["g", "y", "r"] }, summary: { type: "string" },
      },
    },
    recommendations: {
      type: "object", additionalProperties: false, required: [...REC_AREAS],
      properties: Object.fromEntries(REC_AREAS.map((k) => [k, {
        type: "array",
        items: { type: "object", additionalProperties: false, required: ["advice", "next_step"],
          properties: { advice: { type: "string" }, next_step: { type: "string" } } },
      }])),
    },
    actions: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["title", "why", "area"],
        properties: { title: { type: "string" }, why: { type: "string" }, area: { enum: ["messaging", "funnel", "tracking", "channels", "pricing", "unit"] } } },
    },
  },
} as const;

export const MESSAGING_CHECKS_EN = [
  "The H1 names an outcome for the customer, not the product",
  "It is clear who the product is for",
  "A subheading explains how it works",
  "The main CTA is visible on the first screen",
  "There is social proof: reviews, logos, numbers",
  "Benefits are phrased as outcomes, not features",
  "The main objections are answered (price, risk, FAQ)",
  "Pricing or the next step is clear without talking to sales",
];

// Мова звіту = мова кабінету ліда (leads.lang). Інструкції лишаються українською, змінюється лише мова відповіді.
export function systemPrompt(lang: string = "uk"): string {
  if (lang !== "en") return SYSTEM_PROMPT;
  return SYSTEM_PROMPT
    .replace("Пиши українською, коротко і конкретно, звертайся до фаундера на «ви».",
      "Усі текстові поля відповіді пиши англійською (English), коротко і конкретно, звертайся до фаундера на «you».")
    .replace(MESSAGING_CHECKS.map((c, i) => `  ${i + 1}. ${c}`).join("\n"),
      MESSAGING_CHECKS_EN.map((c, i) => `  ${i + 1}. ${c}`).join("\n"));
}

const FAIL_TEXT: Record<string, Record<string, string>> = {
  uk: { site: "Сайт не відкрився або віддав не HTML", js: "На сторінці майже немає тексту без JavaScript. Потрібен рендер (етап NEXT)", err: "Помилка аналізу: " },
  en: { site: "The site did not open or did not return HTML", js: "The page has almost no text without JavaScript, so it cannot be analysed yet", err: "Analysis error: " },
};

export const SYSTEM_PROMPT = `Ти — fractional CMO і CFO для стартапів ранньої стадії в кабінеті Zlit Insights.
Тобі дають лише те, що видно на публічному лендінгу стартапу. Фаундер нічого не заповнював.
Пиши українською, коротко і конкретно, звертайся до фаундера на «ви».
Спирайся тільки на знайдене на сторінці. Якщо чогось не видно, так і скажи і знизь впевненість, не вигадуй.
Не пиши і не пропонуй текстів постів чи контенту: кабінет дає аналітику й поради, а не контент.

Що повернути:
- profile: категорія ринку (1–3 слова), модель (B2C, B2B-SMB — малий і середній бізнес, B2B-MM — mid-market і більші),
  GTM (PLG — реєстрація або покупка без продажника, Sales-led — через демо чи продажника, Hybrid), сегмент,
  впевненість для кожного поля і summary: одне речення, що продає стартап і кому.
- messaging.checks: рівно ці 8 пунктів у цьому порядку, для кожного pass і note (до 15 слів, що саме видно або чого бракує):
${MESSAGING_CHECKS.map((c, i) => `  ${i + 1}. ${c}`).join("\n")}
- funnel: основний CTA, скільки кроків від лендінгу до оплати (оцінка), до 4 точок тертя, signal (g — шлях до оплати короткий
  і зрозумілий, y — є тертя, r — шляху до оплати не видно) і summary одним реченням.
- recommendations: для кожного блоку (messaging, funnel, tracking, channels, pricing, unit) 2–3 рекомендації саме для цього стартапу.
  advice — що змінити і чому, з опорою на знайдене (до 20 слів); next_step — конкретна дія, яку фаундер може зробити
  цього тижня (до 15 слів, починай з дієслова). Не повторюй дослівно actions. Для unit фаундер ще не дав цифр,
  тож спирайся на ціни, модель і сегмент (ціноутворення, річні плани, утримання, канали з низьким CAC).
- actions: рівно 3 дії, відсортовані за впливом на зростання MRR. title — дієслово і конкретика (до 10 слів),
  why — чому це важливо саме для цього стартапу, з посиланням на знайдене (до 30 слів), area — до якого блоку звіту належить.`;

export function userPrompt(url: string, home: Page, pricing: Page | null, signals: Record<string, string>): string {
  const p = (pg: Page) => ({
    title: pg.title, description: pg.description, h1: pg.h1, h2: pg.h2, ctas: pg.ctas,
    prices: pg.prices, currency: pg.currency, trial: pg.trial,
  });
  return [
    `Лендінг: ${url}`,
    `Знайдено автоматично: ${JSON.stringify({ home: p(home), pricing: pricing ? p(pricing) : null,
      trackers: home.trackers.map((t) => t.name), socials: home.socials, blog: home.blog, signals })}`,
    `Текст головної сторінки:\n${home.text}`,
    pricing ? `Текст сторінки з цінами:\n${pricing.text.slice(0, 6000)}` : "Окремої сторінки з цінами не знайдено.",
  ].join("\n\n");
}

// Рекомендації по блоках: не більше 3 на блок, без порожніх.
export function cleanRecs(r: any): Record<string, { advice: string; next_step: string }[]> {
  const out: Record<string, { advice: string; next_step: string }[]> = {};
  for (const k of REC_AREAS) {
    out[k] = (Array.isArray(r?.[k]) ? r[k] : [])
      .filter((x: any) => x && String(x.advice || "").trim())
      .slice(0, 3)
      .map((x: any) => ({ advice: String(x.advice).trim(), next_step: String(x.next_step || "").trim() }));
  }
  return out;
}

// Збирає те, що зберігається в reports, із знахідок і відповіді Claude.
export function buildReport(url: string, home: Page, pricing: Page | null, llm: any) {
  const prices = [...new Set([...(pricing?.prices || []), ...home.prices])];
  const arpu = arpuFromPlans(prices);
  const tracking = trackingSignal(home.trackers);
  const channels = channelsSignal(home.socials, home.blog);
  const msg = messagingSignal(llm.messaging.checks);
  return {
    profile: llm.profile,
    findings: {
      url, title: home.title, h1: home.h1, ctas: home.ctas, pricing_url: pricing ? home.pricingHref : null,
      prices, currency: pricing?.currency || home.currency, arpu, trial: home.trial || !!pricing?.trial,
      trackers: home.trackers, socials: home.socials, blog: home.blog,
    },
    signals: {
      messaging: { signal: msg.signal, score: msg.score, checks: llm.messaging.checks },
      funnel: llm.funnel,
      tracking: { signal: tracking, found: home.trackers.map((t) => t.name) },
      channels: { signal: channels, socials: home.socials, blog: home.blog },
      recommendations: cleanRecs(llm.recommendations),
    },
    actions: (llm.actions || []).slice(0, 3),
  };
}

// ========= Мережа і Supabase (лише в Deno) =========

async function fetchPage(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, {
      redirect: "follow", signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
      headers: { "user-agent": "Mozilla/5.0 (compatible; ZlitInsightsBot/1.0; +https://zlit.io)", "accept": "text/html" },
    });
    if (!r.ok || !/text\/html/i.test(r.headers.get("content-type") || "")) return null;
    const final = siteUrl(r.url);
    if (!final) return null; // редірект на приватну адресу
    return (await r.text()).slice(0, MAX_PAGE_BYTES);
  } catch { return null; }
}

async function askClaude(prompt: string, lang: string) {
  const { default: Anthropic } = await import("npm:@anthropic-ai/sdk");
  const client = new Anthropic(); // ANTHROPIC_API_KEY із секретів функції
  const res: any = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // якщо запит відхилено фільтром безпеки, API сам повторить його на іншій моделі
    output_config: { effort: "medium", format: { type: "json_schema", schema: LLM_SCHEMA } },
    system: systemPrompt(lang),
    messages: [{ role: "user", content: prompt }],
  } as any);
  if (res.stop_reason === "refusal") throw new Error("Claude відхилив запит");
  if (res.stop_reason === "max_tokens") throw new Error("Відповідь Claude обрізано");
  const text = res.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
  return JSON.parse(text);
}

async function analyze(sb: any, leadId: string, reportId: string, url: string, lang: string) {
  const F = FAIL_TEXT[lang] || FAIL_TEXT.uk;
  const fail = async (msg: string) => {
    await sb.from("reports").update({ status: "failed", error: msg, finished_at: new Date().toISOString() }).eq("id", reportId);
    await sb.from("leads").update({ status: "new" }).eq("id", leadId).eq("status", "analyzing");
  };
  try {
    const homeHtml = await fetchPage(url);
    if (!homeHtml) return fail(F.site);
    const home = extractPage(homeHtml, url);
    if (home.text.length < 200) return fail(F.js);
    let pricing: Page | null = null;
    for (const p of [home.pricingHref, new URL("/pricing", url).toString()]) {
      if (!p || siteUrl(p)?.hostname !== siteUrl(url)?.hostname || p === url) continue;
      const html = await fetchPage(p);
      if (html) { pricing = extractPage(html, p); break; }
    }
    const llm = await askClaude(userPrompt(url, home, pricing, {
      tracking: trackingSignal(home.trackers), channels: channelsSignal(home.socials, home.blog),
    }), lang);
    const report = buildReport(url, home, pricing, llm);
    await sb.from("reports").update({ status: "ready", ...report, finished_at: new Date().toISOString() }).eq("id", reportId);
    await sb.from("leads").update({ status: "review" }).eq("id", leadId).in("status", ["new", "analyzing"]);
  } catch (e) {
    await fail(F.err + String((e as Error)?.message || e).slice(0, 300));
  }
}

export const DENY_TEXT: Record<string, string> = {
  "forbidden": "Немає доступу до цього стартапу",
  "already running": "Аналіз уже йде, зачекайте хвилину",
  "daily limit": "Ліміт: 3 аналізи на добу. Спробуйте завтра",
  "global limit": "Сьогодні забагато запитів. Спробуйте завтра або напишіть нам",
};

// supabase-js (functions.invoke) додає x-client-info, а за потреби x-region: без них у списку браузер зупиняється на preflight.
export function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") || "";
  return ALLOWED_ORIGINS.some((re) => re.test(o))
    ? {
      "access-control-allow-origin": o,
      "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-region",
      "access-control-allow-methods": "POST, OPTIONS",
      "vary": "origin",
    }
    : {};
}

async function handle(req: Request): Promise<Response> {
  const h = cors(req);
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...h, "content-type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  const { createClient } = await import("npm:@supabase/supabase-js@2");
  const SB_URL = Deno.env.get("SUPABASE_URL")!;
  const asUser = createClient(SB_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("authorization") || "" } }, auth: { persistSession: false },
  });
  let body: any = {};
  try { body = await req.json(); } catch { /* порожнє тіло */ }
  const leadId = String(body?.lead_id || "");
  if (!/^[0-9a-f-]{36}$/i.test(leadId)) return json(400, { error: "lead_id required" });

  // Адмін — без обмежень; фаундер — лише свій лід і в межах лімітів (insights_can_analyze у insights.sql).
  const { data: deny, error: denyErr } = await asUser.rpc("insights_can_analyze", { p_lead: leadId });
  if (denyErr) return json(401, { error: "Увійдіть, щоб запустити аналіз" });
  if (deny) return json(deny === "forbidden" ? 403 : 429, { error: DENY_TEXT[deny] || deny, code: deny });
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json(500, { error: "ANTHROPIC_API_KEY не задано в секретах функції" });

  const sb = createClient(SB_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: lead } = await sb.from("leads").select("id, url, status, lang").eq("id", leadId).maybeSingle();
  if (!lead) return json(404, { error: "lead not found" });
  const url = siteUrl(lead.url);
  if (!url) return json(400, { error: "URL ліда не схожий на публічний сайт" });

  const { data: last } = await sb.from("reports").select("version").eq("lead_id", leadId).order("version", { ascending: false }).limit(1).maybeSingle();
  const version = (last?.version || 0) + 1;
  const { data: rep, error } = await sb.from("reports").insert({ lead_id: leadId, version, status: "running" }).select("id").single();
  if (error) return json(500, { error: error.message });
  await sb.from("leads").update({ status: "analyzing" }).eq("id", leadId).in("status", ["new", "review"]);

  const job = analyze(sb, leadId, rep.id, url.toString(), lead.lang === "en" ? "en" : "uk");
  // @ts-ignore EdgeRuntime є в Supabase Edge Functions: дає завершити роботу після відповіді.
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(job); else await job;
  return json(202, { report_id: rep.id, version });
}

// @ts-ignore Deno є лише в Edge Functions; у тестах Node цей рядок не виконується.
if (typeof Deno !== "undefined") Deno.serve(handle);
