import { timingSafeEqual } from 'node:crypto'
import { guard, audit, Denied, MAX_SESSION_HOURS, db } from './_lib/guard.js'
import { runChecks, SERVICES } from './_lib/status.js'

// The ops console's one server function. /api/<route> is rewritten to /api/ops?route=<route>.
//   GET  config   public Supabase address and key, for the sign-in page (nothing secret)
//   GET  health   whether the server's keys are set (yes/no only)
//   POST session  checks the sign-in; logs "sign_in" once per sign-in
//   GET  audit    the latest audit log rows
//   GET  dashboard  counts by plan, sign-ups over time, nightly snapshots
//   GET  reports    first-week progress, retention, at-risk, upgrade candidates, weekly, imports, Terms
//   POST people     look up accounts by email or name (logged)
//   GET  status     each service's state and the last 24 hours of checks
//   POST status     run the checks now
//   GET  email-delivery  recent emails and how each ended (Resend)
//   POST cron-status  the 5-minute job (from the database's scheduler, with its key; no sign-in)

// A missing database function means the phase 1 database update hasn't been run yet.
function needsUpdate(error) {
  if (/function .* does not exist|could not find the function|relation .* does not exist|schema cache/i.test(error.message || '')) {
    return Object.assign(new Error('Run supabase/migrations/2026-12-30_ops_phase1.sql in the Supabase SQL Editor first.'), { status: 500 })
  }
  return error
}

export default async function handler(req, res) {
  const route = String(req.query.route || '')
  res.setHeader('Cache-Control', 'no-store')
  try {
    if (route === 'config' && req.method === 'GET') {
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) return res.status(500).json({ error: 'The ops server is missing SUPABASE_URL or SUPABASE_ANON_KEY.' })
      return res.json({ supabaseUrl: process.env.SUPABASE_URL, anonKey: process.env.SUPABASE_ANON_KEY })
    }
    if (route === 'health' && req.method === 'GET') {
      return res.json({
        supabaseUrl: !!process.env.SUPABASE_URL,
        anonKey: !!process.env.SUPABASE_ANON_KEY,
        serviceKey: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
        resendKey: !!process.env.RESEND_API_KEY,
      })
    }

    if (route === 'cron-status' && req.method === 'POST') {
      const { data } = await db().from('ops_settings').select('value').eq('key', 'cron_key').maybeSingle()
      const sent = String(req.headers['x-cron-key'] || '')
      if (!data?.value || sent.length !== data.value.length || !timingSafeEqual(Buffer.from(sent), Buffer.from(data.value))) {
        return res.status(403).json({ error: 'Forbidden' })
      }
      const out = await runChecks()
      return res.json({ ok: true, alerts: out.alerts })
    }

    const ctx = await guard(req)

    if (route === 'session' && req.method === 'POST') {
      if (req.body?.fresh) await audit(ctx, 'sign_in', null, { userAgent: String(req.headers['user-agent'] || '').slice(0, 200) })
      return res.json({
        email: ctx.email,
        role: ctx.role,
        signedInAt: new Date(ctx.signedInAt * 1000).toISOString(),
        expiresAt: new Date((ctx.signedInAt + MAX_SESSION_HOURS * 3600) * 1000).toISOString(),
      })
    }

    if (route === 'audit' && req.method === 'GET') {
      const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500)
      const { data, error } = await ctx.sb.from('admin_audit').select('id, at, actor_email, action, target, detail, ip')
        .order('at', { ascending: false }).limit(limit)
      if (error) throw error
      return res.json({ rows: data })
    }

    if (route === 'dashboard' && req.method === 'GET') {
      const { data, error } = await ctx.sb.rpc('ops_dashboard')
      if (error) throw needsUpdate(error)
      return res.json(data)
    }

    if (route === 'reports' && req.method === 'GET') {
      const { data, error } = await ctx.sb.rpc('ops_reports')
      if (error) throw needsUpdate(error)
      return res.json(data)
    }

    if (route === 'people' && req.method === 'POST') {
      const q = String(req.body?.q || '').trim().slice(0, 100)
      if (q.length < 2) return res.json({ people: [] })
      const { data, error } = await ctx.sb.rpc('ops_people', { p_query: q })
      if (error) throw needsUpdate(error)
      await audit(ctx, 'look_up_people', q, { results: (data || []).length })
      return res.json({ people: data || [] })
    }

    if (route === 'status' && req.method === 'POST') {
      await runChecks()
      await audit(ctx, 'run_status_checks')
    }
    if (route === 'status' && (req.method === 'GET' || req.method === 'POST')) {
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
      const [{ data: state }, { data: checks, error }] = await Promise.all([
        ctx.sb.from('status_state').select('*'),
        ctx.sb.from('status_checks').select('at, service, ok, ms, detail').gte('at', since).order('at', { ascending: true }).limit(5000),
      ])
      if (error) throw needsUpdate(error)
      return res.json({ services: SERVICES.map(s => ({ id: s.id, label: s.label })), state: state || [], checks: checks || [] })
    }

    if (route === 'email-delivery' && req.method === 'GET') {
      if (!process.env.RESEND_API_KEY) return res.json({ unavailable: 'Add RESEND_API_KEY to the ops project to see email delivery.' })
      const r = await fetch('https://api.resend.com/emails?limit=100', { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(10000) })
      if (!r.ok) return res.json({ unavailable: `Resend answered ${r.status}. The key may not have permission to list emails.` })
      const j = await r.json()
      const emails = (j.data || []).map(e => ({ at: e.created_at, subject: e.subject, to: (e.to || []).length, status: e.last_event || 'sent' }))
      return res.json({ emails })
    }

    if (route === 'sign-out' && req.method === 'POST') {
      await audit(ctx, 'sign_out', null, { reason: String(req.body?.reason || 'button').slice(0, 40) })
      return res.json({ ok: true })
    }

    return res.status(404).json({ error: 'Not found' })
  } catch (e) {
    if (e instanceof Denied) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error(route, e)
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong on the ops server.' })
  }
}
