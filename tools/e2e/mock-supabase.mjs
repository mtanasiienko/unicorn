// Мок Supabase для e2e-перевірок кабінету в Playwright: auth-сесія в localStorage + відповіді REST/RPC/функцій.
export const REF = 'mjdamwkevwkqtlfukcev';
export const ADMIN = { id: '00000000-0000-0000-0000-00000000000a', email: 'admin@zlit.test' };

export function seedSession(user = ADMIN) {
  const now = Math.floor(Date.now() / 1000);
  return { key: `sb-${REF}-auth-token`, value: JSON.stringify({
    access_token: 'test-access-token', refresh_token: 'test-refresh', token_type: 'bearer',
    expires_in: 3600, expires_at: now + 3600,
    user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
  }) };
}

export const TEPLO_REPORT = {
  id: 'rrrrrrrr-0000-0000-0000-000000000001', lead_id: '11111111-1111-1111-1111-111111111111', version: 1, status: 'ready',
  finished_at: '2026-12-10T09:00:00Z', error: null,
  profile: { category: 'Дім і енергетика', category_conf: 'середня', model: 'B2C', model_conf: 'висока', gtm: 'PLG', gtm_conf: 'середня',
    segment: 'Consumer', segment_conf: 'низька', summary: 'Розумне опалення для квартир і будинків.' },
  findings: { url: 'https://teplo.app/', arpu: 47, prices: [29, 59, 119], currency: 'USD', trial: false,
    trackers: [{ name: 'GA4', kind: 'analytics' }], socials: ['Instagram', 'Telegram'], blog: false, ctas: ['Почати'] },
  signals: {
    messaging: { signal: 'y', score: 63, checks: [
      { label: 'H1 називає результат для клієнта, а не продукт', pass: false, note: 'H1 «Розумний термостат» описує продукт.' },
      { label: 'Зрозуміло, для кого продукт', pass: true, note: 'Квартири й приватні будинки.' },
      { label: 'Основний CTA видно на першому екрані', pass: true, note: 'Кнопка «Почати» вгорі.' },
    ] },
    funnel: { signal: 'y', primary_cta: 'Почати безкоштовно', steps_to_pay: 4, friction: ['Немає trial'], summary: '' },
    recommendations: { messaging: [{ advice: 'Замініть H1 на результат: «Тепло в домі на 20% дешевше»', next_step: 'Протестуйте 2 варіанти H1 на 5 людях' }] },
    tracking: { signal: 'y', found: ['GA4'] }, channels: { signal: 'y', socials: ['Instagram', 'Telegram'], blog: false },
  },
  actions: [
    { title: 'Додайте trial на 14 днів', why: 'У конкурентів він є.', area: 'funnel' },
    { title: 'Поставте Meta Pixel', why: 'Без пікселя CAC не порахувати.', area: 'tracking' },
    { title: 'Перепишіть H1 під вигоду', why: 'Messaging 63/100.', area: 'messaging' },
  ],
};

export const BENCH = [
  ['gm', 70, 80, 85], ['churn', 3, 5, 7], ['v2s', 2, 3.5, 5], ['s2p', 2, 3.5, 5], ['cac', 120, 180, 260],
].map(([key, p25, median, p75]) => ({ model: 'B2C', category: '*', key, p25, median, p75, source: 'seed' }));

// db: { leads: [], reports: [], overrides: [] }; повертає журнал запитів.
export async function mockSupabase(page, db, opts = {}) {
  const log = [];
  await page.route('https://fonts.googleapis.com/**', (r) => r.abort());
  await page.route('https://fonts.gstatic.com/**', (r) => r.abort());
  await page.route(`https://${REF}.supabase.co/**`, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const path = u.pathname;
    const body = req.postData() ? JSON.parse(req.postData()) : null;
    log.push({ method: req.method(), path, query: u.search, body });
    const json = (data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const one = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
    // Фільтри PostgREST виду col=eq.value і limit=N.
    const rows = (arr) => {
      let out = arr;
      for (const [k, v] of u.searchParams) if (v.startsWith('eq.')) out = out.filter((x) => String(x[k]) === v.slice(3));
      if (u.searchParams.get('limit')) out = out.slice(0, Number(u.searchParams.get('limit')));
      return json(one ? (out[0] ?? null) : out);
    };

    if (path.startsWith('/auth/v1/user')) return json(Object.assign(seedUser(opts.user), body && body.data ? { user_metadata: body.data } : {}));
    if (path.startsWith('/auth/v1/')) return json({});
    if (path === '/rest/v1/rpc/is_insights_admin') return json(opts.admin !== false);
    if (path === '/rest/v1/rpc/issue_lead_link') return json('tok_' + 'x'.repeat(30));
    if (path === '/rest/v1/rpc/get_report_by_token') return json(opts.byToken ? opts.byToken(body.p_token) : null);
    if (path === '/rest/v1/rpc/claim_lead') {
      if (opts.claimFails) return json({ message: 'invalid or expired link' }, 400);
      if (db.leads[0]) { db.leads[0].user_id = (opts.user || ADMIN).id; db.leads[0].status = 'active'; }
      return json(db.leads[0]?.id);
    }
    if (path === '/rest/v1/rpc/log_event') return json(null);
    if (path === '/rest/v1/rpc/start_self_lead') {
      if (opts.startError) return json({ message: opts.startError }, 400);
      const u = new URL(body.p_url);
      const lead = { id: '33333333-3333-3333-3333-333333333333', founder_name: body.p_name || 'olena', url: body.p_url,
        domain: u.hostname.replace(/^www\./, ''), user_id: (opts.user || ADMIN).id, status: 'active', source: 'self', target_mrr: 10000,
        created_at: new Date().toISOString() };
      db.leads.unshift(lead);
      return json(lead.id);
    }
    if (path === '/functions/v1/analyze') {
      if (opts.analyzeDeny) return json({ error: opts.analyzeDeny.text, code: opts.analyzeDeny.code }, 429);
      const lead = db.leads.find((l) => l.id === body.lead_id);
      if (lead && lead.source !== 'self') lead.status = 'analyzing';
      const version = db.reports.filter((r) => r.lead_id === body.lead_id).length + 1;
      // Перший запит статусу бачить running, наступний — результат (ready або failed).
      db.reports.unshift(Object.assign({}, TEPLO_REPORT, { id: 'r-new-' + version, lead_id: body.lead_id, version,
        status: opts.slow ? 'running' : (opts.failWith ? 'failed' : 'ready'), error: opts.failWith || null, _final: opts.failWith ? 'failed' : 'ready' }));
      return json({ report_id: 'r-new', version: 1 }, 202);
    }
    if (path === '/rest/v1/benchmarks') return json(BENCH);
    if (path === '/rest/v1/assumption_overrides') {
      if (req.method() === 'GET') return rows(db.overrides || []);
      if (req.method() === 'DELETE') return route.fulfill({ status: 204, body: '' });
      return json(Array.isArray(body) ? body : [body], 201);
    }
    if (path === '/rest/v1/waitlist') return json([], 201);
    if (path === '/rest/v1/leads') {
      if (req.method() === 'GET') return rows(db.leads);
      if (req.method() === 'POST') {
        const lead = Object.assign({ id: '22222222-2222-2222-2222-222222222222', status: 'new', created_at: new Date().toISOString(),
          domain: new URL(body.url).hostname.replace(/^www\./, '') }, body);
        db.leads.unshift(lead);
        return json(one ? { id: lead.id } : [{ id: lead.id }], 201);
      }
      if (req.method() === 'PATCH') return route.fulfill({ status: 204, body: '' });
    }
    if (path === '/rest/v1/reports') {
      if (req.method() === 'GET') {
        const res = rows(db.reports);
        for (const r of db.reports) if (r.status === 'running' && r._final) { r.status = r._final; if (r._final === 'failed') r.error = opts.failWith; }
        return res;
      }
      if (req.method() === 'PATCH') { Object.assign(db.reports[0], body); return route.fulfill({ status: 204, body: '' }); }
    }
    return json({ message: 'not mocked: ' + path }, 404);
  });
  return log;
}

function seedUser(user = ADMIN) {
  return { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} };
}
