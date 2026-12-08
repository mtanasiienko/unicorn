// Supabase Edge Function «logo»: знаходить лого стартапу за адресою сайту або приймає завантажений файл,
// зводить його до 256×256 PNG на білому тлі з відступами й зберігає копію в Storage (бакет logos).
// Сайт отримує посилання на копію з ?v=<час>, а файл віддається з Cache-Control: immutable.
//
// Запити (POST, JSON):
//   { "site": "veritess.com" }          → шукає лого на сайті (apple-touch-icon, <link rel=icon>, /favicon через Google)
//   { "image": "data:image/png;base64,…" } → нормалізує завантажений файл (PNG/JPEG/GIF до 2 МБ)
//   { "startup_id": "<uuid>" }           → для вже схвалених стартапів без лого: знаходить і записує startups.logo
// Відповідь: { "logo": "https://…/logos/<hash>.png?v=…", "source": "…" } або { "logo": null }.
//
// Розгортання: Supabase → Edge Functions → Deploy a new function → Via Editor, назва logo,
// вставити цей файл, у налаштуваннях функції вимкнути «Enforce JWT verification». Деталі: supabase/logos.md.
import { decode, Image } from "jsr:@matmen/imagescript@1.3.1";
import { createClient } from "npm:@supabase/supabase-js@2";

export const SIZE = 256;          // розмір плитки
export const PAD = 0.14;          // відступ з кожного боку, частка від SIZE
const MIN_SRC = 32;               // менші за 32 px іконки (зокрема сірий «глобус» Google 16 px) не беремо
const MAX_BYTES = 2_000_000;
const BUCKET = "logos";
const CACHE = "public, max-age=31536000, immutable";
const ALLOWED_ORIGINS = [/^https:\/\/(www\.)?zlit\.io$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

type Deps = {
  fetch: typeof fetch;
  upload: (path: string, bytes: Uint8Array) => Promise<string>; // повертає публічний URL
  startups?: { get: (id: string) => Promise<{ site: string; logo: string | null } | null>; setLogo: (id: string, logo: string) => Promise<void> };
  now?: () => number;
};

export function siteUrl(raw: string): URL | null {
  const s = (raw || "").trim();
  if (!s || s.length > 300) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : "https://" + s);
    if (!/\.[a-z]{2,}$/i.test(u.hostname) || /^(localhost|\d+\.\d+\.\d+\.\d+)$/.test(u.hostname)) return null; // тільки публічні домени
    return u;
  } catch { return null; }
}

async function fetchLimited(f: typeof fetch, url: string, ms = 6000): Promise<Response | null> {
  try {
    const r = await f(url, { redirect: "follow", signal: AbortSignal.timeout(ms), headers: { "user-agent": "Mozilla/5.0 (compatible; ZlitLogoBot/1.0; +https://zlit.io)" } });
    if (!r.ok) return null;
    const len = Number(r.headers.get("content-length") || 0);
    if (len > MAX_BYTES) return null;
    return r;
  } catch { return null; }
}

// Кандидати в лого з HTML сторінки: apple-touch-icon і <link rel="icon"> (найбільші спершу).
export function iconLinks(html: string, base: URL): string[] {
  const out: { href: string; score: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const rel = (tag.match(/\brel\s*=\s*["']?([^"'>]+)/i) || [])[1]?.toLowerCase() || "";
    if (!/\bicon\b|apple-touch-icon/.test(rel)) continue;
    const href = (tag.match(/\bhref\s*=\s*["']?([^"'\s>]+)/i) || [])[1];
    if (!href || /\.svg(\?|$)/i.test(href) || /^data:/i.test(href)) continue; // SVG і data: не декодуємо
    const sizes = (tag.match(/\bsizes\s*=\s*["']?(\d+)/i) || [])[1];
    const score = (rel.includes("apple-touch-icon") ? 180 : 0) + Number(sizes || 0);
    try { out.push({ href: new URL(href, base).href, score }); } catch { /* ignore */ }
  }
  return out.sort((a, b) => b.score - a.score).map((x) => x.href);
}

export async function decodeImage(bytes: Uint8Array): Promise<Image | null> {
  try { const img = await decode(bytes, true); return img instanceof Image ? img : null; } catch { return null; }
}

// 256×256, біле тло, лого вписане в центр з відступами, тож усі плитки однакові незалежно від розміру оригіналу.
export function normalize(src: Image): Image {
  const box = Math.round(SIZE * (1 - 2 * PAD));
  const scale = Math.min(box / src.width, box / src.height);
  const w = Math.max(1, Math.round(src.width * scale)), h = Math.max(1, Math.round(src.height * scale));
  const fitted = src.clone().resize(w, h);
  const out = new Image(SIZE, SIZE).fill(0xffffffff);
  out.composite(fitted, Math.round((SIZE - w) / 2), Math.round((SIZE - h) / 2));
  return out;
}

async function sha(bytes: Uint8Array) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes)));
  return Array.from(d.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function store(deps: Deps, img: Image) {
  const png = await normalize(img).encode(1);
  const url = await deps.upload(`${await sha(png)}.png`, png);
  return url + "?v=" + (deps.now ? deps.now() : Date.now());
}

export async function logoFromSite(deps: Deps, raw: string): Promise<{ logo: string | null; source?: string }> {
  const u = siteUrl(raw);
  if (!u) return { logo: null };
  const cands: string[] = [];
  const page = await fetchLimited(deps.fetch, u.href);
  if (page && /html/i.test(page.headers.get("content-type") || "")) {
    const html = (await page.text()).slice(0, 300_000);
    cands.push(...iconLinks(html, new URL(page.url || u.href)));
  }
  cands.push(new URL("/apple-touch-icon.png", u).href);
  cands.push(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(u.hostname)}&sz=256`); // перетворює .ico на PNG
  let best: { img: Image; src: string } | null = null;
  for (const c of [...new Set(cands)].slice(0, 6)) {
    if (!siteUrl(c)) continue; // лише публічні адреси
    const r = await fetchLimited(deps.fetch, c);
    if (!r) continue;
    const img = await decodeImage(new Uint8Array(await r.arrayBuffer()));
    if (!img || Math.min(img.width, img.height) < MIN_SRC) continue;
    if (!best || img.width > best.img.width) best = { img, src: c };
    if (best.img.width >= 128) break;
  }
  if (!best) return { logo: null };
  return { logo: await store(deps, best.img), source: best.src };
}

export async function logoFromUpload(deps: Deps, dataUrl: string): Promise<{ logo: string | null }> {
  const m = /^data:image\/(png|jpe?g|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || "");
  if (!m || m[2].length > MAX_BYTES * 1.37) return { logo: null };
  const img = await decodeImage(Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)));
  if (!img || Math.min(img.width, img.height) < 16) return { logo: null };
  return { logo: await store(deps, img) };
}

const json = (body: unknown, status: number, origin: string | null) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json",
    "access-control-allow-origin": origin && ALLOWED_ORIGINS.some((r) => r.test(origin)) ? origin : "https://zlit.io",
    "access-control-allow-headers": "content-type, apikey, authorization, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
    "vary": "origin",
  },
});

export async function handle(req: Request, deps: Deps): Promise<Response> {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return json({}, 200, origin);
  if (req.method !== "POST") return json({ error: "POST only" }, 405, origin);
  let body: Record<string, string>;
  try { body = await req.json(); } catch { return json({ error: "bad json" }, 400, origin); }
  try {
    if (body.image) return json(await logoFromUpload(deps, body.image), 200, origin);
    if (body.site) return json(await logoFromSite(deps, body.site), 200, origin);
    if (body.startup_id && deps.startups) {
      const s = await deps.startups.get(body.startup_id);
      if (!s || s.logo) return json({ logo: s?.logo ?? null }, 200, origin); // уже є лого — не чіпаємо
      const r = await logoFromSite(deps, s.site);
      if (r.logo) await deps.startups.setLogo(body.startup_id, r.logo);
      return json(r, 200, origin);
    }
    return json({ error: "site, image or startup_id required" }, 400, origin);
  } catch (e) {
    console.error(e);
    return json({ logo: null, error: "failed" }, 200, origin);
  }
}

if (import.meta.main) {
  const URL_ = Deno.env.get("SUPABASE_URL")!, KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
  const deps: Deps = {
    fetch,
    // Завантажуємо напряму через Storage API, щоб передати повний Cache-Control з immutable
    // (supabase-js уміє задати лише max-age).
    upload: async (path, bytes) => {
      const r = await fetch(`${URL_}/storage/v1/object/${BUCKET}/${path}`, { method: "POST", body: new Uint8Array(bytes), headers: {
        authorization: `Bearer ${KEY}`, apikey: KEY, "content-type": "image/png", "cache-control": CACHE, "x-upsert": "true" } });
      if (!r.ok) throw new Error(`storage ${r.status} ${await r.text()}`);
      return `${URL_}/storage/v1/object/public/${BUCKET}/${path}`;
    },
    startups: {
      get: async (id) => (await sb.from("startups").select("site, logo").eq("id", id).eq("status", "approved").maybeSingle()).data,
      setLogo: async (id, logo) => { await sb.from("startups").update({ logo }).eq("id", id).is("logo", null); },
    },
  };
  Deno.serve((req) => handle(req, deps));
}
