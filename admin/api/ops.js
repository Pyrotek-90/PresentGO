import { timingSafeEqual } from 'node:crypto'
import { guard, audit, Denied, MAX_SESSION_HOURS, db } from './_lib/guard.js'
import { runChecks, SERVICES } from './_lib/status.js'
import { usageRows, saveLimits, checkLimits } from './_lib/limits.js'
import { runTests, TESTS } from './_lib/tests.js'
import { stripe, stripeKey, testMode, setupStripe } from './_lib/stripe.js'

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
//   POST cron-limits  the daily limit check (same key)
//   GET/POST limits   use against each limit / save new limits (logged)
//   GET  trends       songs, sets, storage and AI use by plan and month
//   GET  usage        feature use, errors and slow functions, devices and versions, privacy requests
//   GET/POST tests    test history / run the smoke checks (logged)
//   POST privacy      add or update a privacy request (logged)
//   GET  revenue      Stripe revenue, upgrades, cancellations, failed payments, refunds, cost per plan
//   GET  billing      whether Stripe is set up and in test mode
//   POST stripe-setup create the Stripe products, prices and webhook (logged)
//   POST team-billing billing rows for the teams on a People result
//   POST billing-action  refund the last payment, cancel or resume a subscription (logged)

// A missing database function means the phase 1 database update hasn't been run yet.
function needsUpdate(error, file = '2026-12-30_ops_phase1.sql') {
  if (/function .* does not exist|could not find the function|relation .* does not exist|schema cache|Could not find the table/i.test(error.message || '')) {
    return Object.assign(new Error(`Run supabase/migrations/${file} in the Supabase SQL Editor first.`), { status: 500 })
  }
  return error
}
const P2 = '2026-12-31_ops_phase2.sql'

async function cronKeyOk(req) {
  const { data } = await db().from('ops_settings').select('value').eq('key', 'cron_key').maybeSingle()
  const sent = String(req.headers['x-cron-key'] || '')
  return !!data?.value && sent.length === data.value.length && timingSafeEqual(Buffer.from(sent), Buffer.from(data.value))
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
      if (!(await cronKeyOk(req))) return res.status(403).json({ error: 'Forbidden' })
      const out = await runChecks()
      return res.json({ ok: true, alerts: out.alerts })
    }
    if (route === 'cron-limits' && req.method === 'POST') {
      if (!(await cronKeyOk(req))) return res.status(403).json({ error: 'Forbidden' })
      return res.json({ ok: true, warned: await checkLimits() })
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

    if (route === 'limits' && req.method === 'POST') {
      await saveLimits(ctx.sb, req.body?.limits)
      await audit(ctx, 'change_limits', null, { limits: req.body?.limits })
    }
    if (route === 'limits' && (req.method === 'GET' || req.method === 'POST')) {
      try { return res.json(await usageRows(ctx.sb)) } catch (e) { throw needsUpdate(e, P2) }
    }

    if (route === 'trends' && req.method === 'GET') {
      const { data, error } = await ctx.sb.rpc('ops_trends')
      if (error) throw needsUpdate(error, P2)
      return res.json(data)
    }

    if (route === 'usage' && req.method === 'GET') {
      const { data, error } = await ctx.sb.rpc('ops_usage_reports')
      if (error) throw needsUpdate(error, P2)
      return res.json(data)
    }

    if (route === 'tests' && req.method === 'POST') {
      const results = await runTests()
      const passed = results.filter(r => r.ok).length
      const { error } = await ctx.sb.from('test_runs').insert({ by_email: ctx.email, passed, failed: results.length - passed, results })
      if (error) throw needsUpdate(error, P2)
      await audit(ctx, 'run_tests', null, { passed, failed: results.length - passed })
    }
    if (route === 'tests' && (req.method === 'GET' || req.method === 'POST')) {
      const { data, error } = await ctx.sb.from('test_runs').select('id, at, by_email, passed, failed, results').order('at', { ascending: false }).limit(30)
      if (error) throw needsUpdate(error, P2)
      return res.json({ tests: TESTS.map(t => ({ id: t.id, group: t.group, label: t.label })), runs: data })
    }

    if (route === 'privacy' && req.method === 'POST') {
      const b = req.body || {}
      if (b.id) {
        const status = ['open', 'done', 'declined'].includes(b.status) ? b.status : 'open'
        const patch = { status, notes: b.notes != null ? String(b.notes).slice(0, 2000) : undefined,
          done_at: status === 'open' ? null : new Date().toISOString(), done_by: status === 'open' ? null : ctx.email }
        const { error } = await ctx.sb.from('privacy_requests').update(patch).eq('id', b.id)
        if (error) throw needsUpdate(error, P2)
        await audit(ctx, 'update_privacy_request', String(b.id), { status })
      } else {
        const email = String(b.email || '').trim().toLowerCase().slice(0, 200)
        if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter the email address the request came from.' })
        const kind = ['delete', 'export', 'correct', 'other'].includes(b.kind) ? b.kind : 'other'
        const { error } = await ctx.sb.from('privacy_requests').insert({ email, kind, received_via: String(b.via || '').slice(0, 60) || null, notes: String(b.notes || '').slice(0, 2000) || null })
        if (error) throw needsUpdate(error, P2)
        await audit(ctx, 'add_privacy_request', email, { kind })
      }
      return res.json({ ok: true })
    }

    if (route === 'billing' && req.method === 'GET') {
      const { data } = await ctx.sb.from('ops_settings').select('value').eq('key', 'stripe_webhook_secret').maybeSingle()
      return res.json({ key: !!stripeKey(), testMode: testMode(), webhook: !!data?.value })
    }

    if (route === 'stripe-setup' && req.method === 'POST') {
      const made = await setupStripe(ctx.sb)
      await audit(ctx, 'stripe_setup', null, { made, testMode: testMode() })
      return res.json({ made })
    }

    if (route === 'revenue' && req.method === 'GET') {
      const { data, error } = await ctx.sb.rpc('ops_revenue')
      if (error) throw needsUpdate(error, P2)
      return res.json({ ...data, testMode: testMode(), configured: !!stripeKey() })
    }

    if (route === 'team-billing' && req.method === 'POST') {
      const ids = (Array.isArray(req.body?.churchIds) ? req.body.churchIds : []).slice(0, 50).map(String)
      if (!ids.length) return res.json({ billing: [] })
      const { data, error } = await ctx.sb.from('church_billing').select('*').in('church_id', ids)
      if (error) throw needsUpdate(error, P2)
      return res.json({ billing: data || [] })
    }

    if (route === 'billing-action' && req.method === 'POST') {
      const { churchId, action } = req.body || {}
      const { data: b, error } = await ctx.sb.from('church_billing').select('*').eq('church_id', churchId).maybeSingle()
      if (error) throw needsUpdate(error, P2)
      if (!b?.subscription_id) return res.status(400).json({ error: 'This team has no Stripe subscription.' })
      let detail = {}
      if (action === 'cancel_end') {
        await stripe('POST', `subscriptions/${b.subscription_id}`, { cancel_at_period_end: true })
      } else if (action === 'resume') {
        await stripe('POST', `subscriptions/${b.subscription_id}`, { cancel_at_period_end: false })
      } else if (action === 'cancel_now') {
        await stripe('DELETE', `subscriptions/${b.subscription_id}`)
      } else if (action === 'refund_last') {
        const inv = await stripe('GET', 'invoices', { subscription: b.subscription_id, status: 'paid', limit: 1 })
        const last = inv.data?.[0]
        if (!last) return res.status(400).json({ error: 'No paid invoice to refund.' })
        const pi = last.payment_intent || last.payments?.data?.[0]?.payment?.payment_intent
        const charge = last.charge
        if (!pi && !charge) return res.status(400).json({ error: 'Could not find the payment for the last invoice.' })
        const refund = await stripe('POST', 'refunds', pi ? { payment_intent: pi } : { charge })
        detail = { invoice: last.id, amount: refund.amount, currency: refund.currency }
      } else {
        return res.status(400).json({ error: 'Unknown action.' })
      }
      await audit(ctx, `billing_${action}`, churchId, { ...detail, testMode: testMode() })
      return res.json({ ok: true, ...detail })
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
