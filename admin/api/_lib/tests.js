import { db } from './guard.js'

// Smoke checks, run from the Tests page. Each one tries something a customer or the apps rely on
// and reports pass or fail. None of them change data or cost anything (no AI calls, no emails).

const SITE = 'https://stafflist.app'

async function get(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(12000) })
  return res
}
const must = (cond, msg) => { if (!cond) throw new Error(msg) }
const anonHeaders = () => ({ apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${process.env.SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' })

export const TESTS = [
  { id: 'home', group: 'Website', label: 'Home page loads', run: async () => {
      const r = await get(`${SITE}/welcome`); must(r.ok, `answered ${r.status}`)
      must((await r.text()).includes('<div id="root"'), 'page is missing the app')
    } },
  { id: 'pages', group: 'Website', label: 'Support, Terms and Privacy pages load', run: async () => {
      for (const p of ['/support', '/terms', '/privacy']) { const r = await get(SITE + p); must(r.ok, `${p} answered ${r.status}`) }
    } },
  { id: 'assets', group: 'Website', label: 'App code and styles load', run: async () => {
      const html = await (await get(`${SITE}/`)).text()
      const files = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map(m => m[1])
      must(files.length, 'no app files found in the page')
      for (const f of files) { const r = await get(SITE + f, { method: 'HEAD' }); must(r.ok, `${f} answered ${r.status}`) }
      return `${files.length} files`
    } },
  { id: 'api', group: 'API', label: 'API answers with its route list', run: async () => {
      const r = await get(`${SITE}/api/v1`); must(r.ok, `answered ${r.status}`)
      const j = await r.json(); must(Array.isArray(j.routes) && j.routes.length > 10, 'route list missing')
      return `${j.routes.length} routes`
    } },
  { id: 'api-thought', group: 'API', label: 'Worship thought of the week', run: async () => {
      const r = await get(`${SITE}/api/v1/thoughts/week`); must(r.ok, `answered ${r.status}`)
      const j = await r.json(); must(j.title && j.ref, 'no thought returned')
    } },
  { id: 'api-auth', group: 'API', label: 'Signed-in routes refuse a call with no sign-in', run: async () => {
      const r = await get(`${SITE}/api/v1/songs/parse`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      must(r.status === 401, `expected 401, got ${r.status}`)
    } },
  { id: 'api-calendar', group: 'API', label: 'Calendar feed with a wrong link fails safely', run: async () => {
      const r = await get(`${SITE}/api/v1/calendar/not-a-real-token.ics`)
      must(r.status >= 400 && r.status < 500, `expected a 4xx answer, got ${r.status}`)
    } },
  { id: 'signin', group: 'Sign-in and data', label: 'Sign-in service is healthy', run: async () => {
      const r = await get(`${process.env.SUPABASE_URL}/auth/v1/health`, { headers: { apikey: process.env.SUPABASE_ANON_KEY } })
      must(r.ok, `answered ${r.status}`)
    } },
  { id: 'google', group: 'Sign-in and data', label: 'Continue with Google is turned on', run: async () => {
      const r = await get(`${process.env.SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: process.env.SUPABASE_ANON_KEY } })
      must(r.ok, `answered ${r.status}`)
      const j = await r.json(); must(j.external?.google, 'Google sign-in is off')
    } },
  { id: 'share-link', group: 'Sign-in and data', label: 'Share Link with a wrong code shows nothing', run: async () => {
      const r = await get(`${process.env.SUPABASE_URL}/rest/v1/rpc/shared_set`, { method: 'POST', headers: anonHeaders(), body: JSON.stringify({ p_token: 'smoke-test-not-real' }) })
      must(r.ok, `answered ${r.status}`)
      const j = await r.json(); must(!j || j.set == null || (Array.isArray(j) && !j.length), 'returned a set for a fake code')
    } },
  { id: 'rls', group: 'Sign-in and data', label: 'Songs are private without a sign-in', run: async () => {
      const r = await get(`${process.env.SUPABASE_URL}/rest/v1/songs?select=id&limit=1`, { headers: anonHeaders() })
      must(r.ok || r.status === 401, `answered ${r.status}`)
      if (r.ok) { const j = await r.json(); must(Array.isArray(j) && j.length === 0, 'songs were readable with no sign-in') }
    } },
  { id: 'ops-db', group: 'Sign-in and data', label: 'Ops reports run', run: async () => {
      const { error } = await db().rpc('ops_limits'); if (error) throw error
    } },
  { id: 'email', group: 'Services', label: 'Email domain verified (Resend)', run: async () => {
      must(process.env.RESEND_API_KEY, 'RESEND_API_KEY is not set on the ops project')
      const r = await get('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } })
      must(r.ok, `answered ${r.status}`)
      const j = await r.json()
      const d = (j.data || []).find(x => /stafflist\.app$/.test(x.name))
      must(d, 'stafflist.app is not set up in Resend'); must(d.status === 'verified', `stafflist.app is ${d.status}`)
    } },
  { id: 'cron', group: 'Services', label: 'Status checks ran in the last 15 minutes', run: async () => {
      const { data, error } = await db().from('status_checks').select('at').order('at', { ascending: false }).limit(1)
      if (error) throw error
      must(data?.[0] && Date.now() - new Date(data[0].at) < 15 * 60 * 1000, 'no status check in the last 15 minutes')
    } },
  { id: 'snapshot', group: 'Services', label: 'Nightly snapshot ran in the last 2 days', run: async () => {
      const { data, error } = await db().from('metrics_daily').select('day').order('day', { ascending: false }).limit(1)
      if (error) throw error
      must(data?.[0] && Date.now() - new Date(data[0].day) < 2.2 * 86400000, 'no snapshot in the last 2 days')
    } },
]

export async function runTests() {
  const results = await Promise.all(TESTS.map(async t => {
    const start = Date.now()
    try {
      const detail = await t.run()
      return { id: t.id, group: t.group, label: t.label, ok: true, ms: Date.now() - start, detail: detail || null }
    } catch (e) {
      return { id: t.id, group: t.group, label: t.label, ok: false, ms: Date.now() - start, detail: String(e.message || e).slice(0, 300) }
    }
  }))
  return results
}
