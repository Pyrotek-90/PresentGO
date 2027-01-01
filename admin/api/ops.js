import { timingSafeEqual } from 'node:crypto'
import { guard, audit, Denied, MAX_SESSION_HOURS, db } from './_lib/guard.js'
import { runChecks, SERVICES } from './_lib/status.js'
import { usageRows, saveLimits, checkLimits, loadLimits } from './_lib/limits.js'
import { runTests, TESTS } from './_lib/tests.js'
import { stripe, stripeKey, testMode, setupStripe } from './_lib/stripe.js'
import { draftPending, groupFeatures, reproposeGroup } from './_lib/agents.js'
import { agentBudget } from './_lib/claude.js'
import { sendReply } from './_lib/mail.js'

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
//   POST set-plan    set a team's plan by hand (test accounts, friends), optional end date (owner, logged)
//   POST billing-action  refund the last payment, cancel or resume a subscription (logged)
//   POST cron-agents  every 5 minutes: draft replies; nightly: group feature requests (cron key)
//   GET  agents       agent setup, budget and recent runs;  POST agent-budget (logged)
//   POST inbound-setup  create the Resend webhook for received email (logged)
//   GET  inbox        support and feature threads;  GET thread (logged)
//   POST draft-send / draft-discard / redraft / thread-status  (logged)
//   GET  features     feature groups;  POST feature-run, feature-decide, feature-repropose (logged)
//   GET  support-report
//   GET  costs        operational costs: fixed rows plus this month's usage costs;  POST cost-save,
//                     cost-delete, stripe-fee (logged)
//   GET  ai-credits   Claude API spending by month and day, credit log, balance estimate;
//                     POST ai-credit-save, ai-credit-delete (logged)

// A missing database function means the phase 1 database update hasn't been run yet.
function needsUpdate(error, file = '2026-12-30_ops_phase1.sql') {
  if (/function .* does not exist|could not find the function|relation .* does not exist|schema cache|Could not find the table/i.test(error.message || '')) {
    return Object.assign(new Error(`Run supabase/migrations/${file} in the Supabase SQL Editor first.`), { status: 500 })
  }
  return error
}
const P2 = '2026-12-31_ops_phase2.sql'
const P3 = '2027-01-01_ops_phase3.sql'
const REPO = 'Pyrotek-90/PresentGO'
const PC = '2027-01-01_ops_costs.sql'
const PA = '2027-01-01_ops_ai_credits.sql'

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
        anthropicKey: !!process.env.ANTHROPIC_API_KEY,
        githubToken: !!process.env.GITHUB_TOKEN,
      })
    }

    if (route === 'cron-status' && req.method === 'POST') {
      if (!(await cronKeyOk(req))) return res.status(403).json({ error: 'Forbidden' })
      const out = await runChecks()
      return res.json({ ok: true, alerts: out.alerts })
    }
    if (route === 'cron-agents' && req.method === 'POST') {
      if (!(await cronKeyOk(req))) return res.status(403).json({ error: 'Forbidden' })
      if (!process.env.ANTHROPIC_API_KEY) return res.json({ ok: true, skipped: 'no ANTHROPIC_API_KEY' })
      const job = req.body?.job === 'features' ? 'features' : 'email'
      try { return res.json({ ok: true, job, ...(job === 'features' ? await groupFeatures() : await draftPending()) }) }
      catch (e) { return res.json({ ok: false, job, error: e.message }) }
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

    if (route === 'set-plan' && req.method === 'POST') {
      if (ctx.role !== 'owner') return res.status(403).json({ error: 'Only an Owner can change a plan.' })
      const { churchId, plan, until, note } = req.body || {}
      if (!['free', 'solo', 'pro', 'ultimate'].includes(plan)) return res.status(400).json({ error: 'Pick a plan.' })
      const end = until ? new Date(`${until}T23:59:59-06:00`) : null
      if (end && (isNaN(end) || end < new Date())) return res.status(400).json({ error: 'The end date must be in the future.' })
      const { data: before, error: e1 } = await ctx.sb.from('churches').select('id, name, plan').eq('id', churchId).maybeSingle()
      if (e1) throw e1
      if (!before) return res.status(404).json({ error: 'Team not found.' })
      const { data: b } = await ctx.sb.from('church_billing').select('status').eq('church_id', churchId).maybeSingle()
      const paying = ['active', 'trialing', 'past_due'].includes(b?.status)
      const given = plan !== 'free'
      const row = { plan, comp_by: given ? ctx.email : null, comp_until: given && end ? end.toISOString() : null, comp_note: given ? String(note || '').slice(0, 200) || null : null }
      const { error: e2 } = await ctx.sb.from('churches').update(row).eq('id', churchId)
      if (e2) throw needsUpdate(e2, '2027-01-01_ops_plan_override.sql')
      await audit(ctx, 'set_plan', churchId, { team: before.name, from: before.plan, to: plan, until: row.comp_until, note: row.comp_note, stripeSubscription: paying })
      return res.json({ ok: true, paying })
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

    if (route === 'agents' && req.method === 'GET') {
      const [b, { data: secret }, { data: runs, error }] = await Promise.all([
        agentBudget(ctx.sb),
        ctx.sb.from('ops_settings').select('value').eq('key', 'resend_inbound_secret').maybeSingle(),
        ctx.sb.from('agent_runs').select('at, agent, ok, tokens_in, tokens_out, cost_usd, detail').order('at', { ascending: false }).limit(20),
      ])
      if (error) throw needsUpdate(error, P3)
      return res.json({ anthropic: !!process.env.ANTHROPIC_API_KEY, github: !!process.env.GITHUB_TOKEN, inbound: !!secret?.value, budget: b, runs })
    }

    if (route === 'agent-budget' && req.method === 'POST') {
      const usd = Number(req.body?.usd)
      if (!(usd > 0 && usd <= 1000)) return res.status(400).json({ error: 'Enter a budget between $1 and $1,000.' })
      await ctx.sb.from('ops_settings').upsert({ key: 'agent_budget_usd', value: String(usd) })
      await audit(ctx, 'change_agent_budget', null, { usd })
      return res.json({ ok: true })
    }

    if (route === 'inbound-setup' && req.method === 'POST') {
      if (!process.env.RESEND_API_KEY) return res.status(400).json({ error: 'RESEND_API_KEY is not set on the ops project.' })
      const endpoint = 'https://ops.stafflist.app/api/resend-inbound'
      const H = { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' }
      const list = await (await fetch('https://api.resend.com/webhooks', { headers: H })).json().catch(() => ({}))
      for (const w of (list.data || []).filter(w => w.endpoint === endpoint)) await fetch(`https://api.resend.com/webhooks/${w.id}`, { method: 'DELETE', headers: H })
      const r = await fetch('https://api.resend.com/webhooks', { method: 'POST', headers: H, body: JSON.stringify({ endpoint, events: ['email.received'] }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.signing_secret) return res.status(502).json({ error: `Resend: ${j.message || r.status}. The API key needs Full access.` })
      await ctx.sb.from('ops_settings').upsert({ key: 'resend_inbound_secret', value: j.signing_secret })
      await audit(ctx, 'inbound_setup', null, { webhook: j.id })
      return res.json({ ok: true })
    }

    if (route === 'inbox' && req.method === 'GET') {
      const view = String(req.query.view || 'open')
      let q = ctx.sb.from('support_threads').select('id, created_at, last_message_at, kind, source, email, name, subject, status, topic, first_reply_at').order('last_message_at', { ascending: false }).limit(200)
      if (view === 'open') q = q.in('status', ['new', 'drafted'])
      else if (view !== 'all') q = q.eq('status', view)
      if (req.query.kind) q = q.eq('kind', String(req.query.kind))
      const { data, error } = await q
      if (error) throw needsUpdate(error, P3)
      const { count: open } = await ctx.sb.from('support_threads').select('id', { count: 'exact', head: true }).in('status', ['new', 'drafted'])
      return res.json({ threads: data || [], open: open || 0 })
    }

    if (route === 'thread' && req.method === 'GET') {
      const id = Number(req.query.id)
      const [{ data: thread, error }, { data: messages }, { data: drafts }] = await Promise.all([
        ctx.sb.from('support_threads').select('*').eq('id', id).single(),
        ctx.sb.from('support_messages').select('id, created_at, direction, from_email, subject, body, sent_by').eq('thread_id', id).order('created_at'),
        ctx.sb.from('support_drafts').select('*').eq('thread_id', id).order('created_at', { ascending: false }).limit(5),
      ])
      if (error) throw needsUpdate(error, P3)
      const { data: people } = await ctx.sb.rpc('ops_people', { p_query: thread.email })
      await audit(ctx, 'read_support_thread', String(id))
      return res.json({ thread, messages: messages || [], drafts: drafts || [], person: (people || []).find(p => (p.email || '').toLowerCase() === thread.email.toLowerCase()) || null })
    }

    if (route === 'draft-send' && req.method === 'POST') {
      const { threadId, draftId } = req.body || {}
      const body = String(req.body?.body || '').trim()
      if (!body) return res.status(400).json({ error: 'The reply is empty.' })
      const { data: thread } = await ctx.sb.from('support_threads').select('*').eq('id', threadId).single()
      if (!thread) return res.status(404).json({ error: 'Thread not found.' })
      const { data: lastIn } = await ctx.sb.from('support_messages').select('message_id').eq('thread_id', threadId).eq('direction', 'in').order('created_at', { ascending: false }).limit(1).maybeSingle()
      await sendReply({ sb: ctx.sb, thread, body, by: ctx.email, lastIn })
      if (draftId) await ctx.sb.from('support_drafts').update({ status: 'sent' }).eq('id', draftId)
      await audit(ctx, 'send_support_reply', String(threadId), { to: thread.email, edited: req.body?.edited ? true : false })
      return res.json({ ok: true })
    }

    if (route === 'draft-discard' && req.method === 'POST') {
      await ctx.sb.from('support_drafts').update({ status: 'discarded' }).eq('id', req.body?.draftId)
      await audit(ctx, 'discard_support_draft', String(req.body?.draftId))
      return res.json({ ok: true })
    }

    if (route === 'redraft' && req.method === 'POST') {
      const threadId = Number(req.body?.threadId)
      await ctx.sb.from('support_drafts').update({ status: 'discarded' }).eq('thread_id', threadId).eq('status', 'pending')
      await ctx.sb.from('support_threads').update({ status: 'new' }).eq('id', threadId)
      const out = await draftPending({ threadId, limit: 1 })
      await audit(ctx, 'redraft_support_reply', String(threadId))
      if (out.stopped) return res.status(400).json({ error: out.stopped })
      return res.json(out)
    }

    if (route === 'thread-status' && req.method === 'POST') {
      const status = ['closed', 'drafted', 'replied'].includes(req.body?.status) ? req.body.status : 'closed'
      await ctx.sb.from('support_threads').update({ status }).eq('id', req.body?.threadId)
      await audit(ctx, `thread_${status}`, String(req.body?.threadId))
      return res.json({ ok: true })
    }

    if (route === 'features' && req.method === 'GET') {
      const [{ data: groups, error }, { data: threads }, { count: waiting }] = await Promise.all([
        ctx.sb.from('feature_groups').select('*').order('request_count', { ascending: false }).limit(200),
        ctx.sb.from('support_threads').select('id, created_at, subject, feature_group_id, source').eq('kind', 'feature').not('feature_group_id', 'is', null).order('created_at', { ascending: false }).limit(1000),
        ctx.sb.from('support_threads').select('id', { count: 'exact', head: true }).eq('kind', 'feature').is('grouped_at', null),
      ])
      if (error) throw needsUpdate(error, P3)
      return res.json({ groups: groups || [], threads: threads || [], waiting: waiting || 0 })
    }

    if (route === 'feature-run' && req.method === 'POST') {
      const out = await groupFeatures()
      await audit(ctx, 'run_feature_agent', null, out)
      return res.json(out)
    }

    if (route === 'feature-repropose' && req.method === 'POST') {
      await reproposeGroup(req.body?.id)
      await audit(ctx, 'repropose_feature', String(req.body?.id))
      return res.json({ ok: true })
    }

    if (route === 'feature-decide' && req.method === 'POST') {
      const { id, action } = req.body || {}
      const status = { approve: 'approved', decline: 'declined', reopen: 'open', done: 'done' }[action]
      if (!status) return res.status(400).json({ error: 'Unknown action.' })
      const { data: g } = await ctx.sb.from('feature_groups').select('*').eq('id', id).single()
      if (!g) return res.status(404).json({ error: 'Not found.' })
      let github_url = g.github_url
      if (action === 'approve' && !github_url) {
        if (!process.env.GITHUB_TOKEN) return res.status(400).json({ error: 'Add GITHUB_TOKEN to the ops project to open GitHub issues.' })
        // Counts and the summary only: no customer names, emails or message text go to GitHub.
        const r = await fetch(`https://api.github.com/repos/${REPO}/issues`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: g.title,
            body: `**Requested by ${g.request_count} ${g.request_count === 1 ? 'person' : 'people'}** (feature requests in the ops console, group #${g.id}).\n\n${g.summary || ''}\n\n### Proposal${g.effort ? ` (size ${g.effort})` : ''}\n\n${g.proposal || 'No proposal yet.'}\n\n---\nApproved by ${ctx.email} in ops.stafflist.app.`,
            labels: ['feature request'],
          }),
        })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) return res.status(502).json({ error: `GitHub: ${j.message || r.status}` })
        github_url = j.html_url
      }
      await ctx.sb.from('feature_groups').update({ status, github_url, decided_by: ctx.email, decided_at: new Date().toISOString() }).eq('id', id)
      await audit(ctx, `feature_${action}`, String(id), { github_url })
      return res.json({ ok: true, github_url })
    }

    if (route === 'support-report' && req.method === 'GET') {
      const { data, error } = await ctx.sb.rpc('ops_support_report')
      if (error) throw needsUpdate(error, P3)
      return res.json(data)
    }

    if (route === 'costs' && req.method === 'GET') {
      const { data: rows, error } = await ctx.sb.from('ops_costs').select('*').order('sort').order('id')
      if (error) throw needsUpdate(error, PC)
      const monthStart = new Date(new Date().toISOString().slice(0, 7) + '-01T00:00:00Z').toISOString()
      const [L, { data: lim }, { data: runs }, { data: paid }, { data: active }, { data: fee }] = await Promise.all([
        loadLimits(ctx.sb),
        ctx.sb.rpc('ops_limits'),
        ctx.sb.from('agent_runs').select('cost_usd').gte('at', monthStart),
        ctx.sb.from('billing_events').select('amount_cents').eq('type', 'invoice.paid').gte('at', monthStart),
        ctx.sb.from('church_billing').select('amount_cents, interval').in('status', ['active', 'trialing', 'past_due']),
        ctx.sb.from('ops_settings').select('value').eq('key', 'stripe_fee').maybeSingle(),
      ])
      // Last month, for the "Last month" tab: AI from the monthly spending summary, Stripe fees from paid invoices.
      const lastStart = new Date(monthStart); lastStart.setUTCMonth(lastStart.getUTCMonth() - 1)
      const lastKey = lastStart.toISOString().slice(0, 7)
      const [{ data: spend }, { data: paidLast }] = await Promise.all([
        ctx.sb.rpc('ops_ai_spend', { p_in: L.ai_price_in, p_out: L.ai_price_out }),
        ctx.sb.from('billing_events').select('amount_cents').eq('type', 'invoice.paid').gte('at', lastStart.toISOString()).lt('at', monthStart),
      ])
      let stripeFee = { pct: 2.9, fixed: 0.30 }
      try { if (fee?.value) stripeFee = { ...stripeFee, ...JSON.parse(fee.value) } } catch { /* default */ }
      const paidCents = (paid || []).reduce((a, r) => a + (r.amount_cents || 0), 0)
      const usage = {
        anthropic_app: lim ? (lim.tokens_in_month * L.ai_price_in + lim.tokens_out_month * L.ai_price_out) / 1e6 : 0,
        anthropic_agents: (runs || []).reduce((a, r) => a + Number(r.cost_usd || 0), 0),
        stripe: (paidCents / 100) * stripeFee.pct / 100 + (paid || []).length * stripeFee.fixed,
      }
      const lm = (spend?.months || []).find(m => m.m === lastKey) || {}
      const paidLastCents = (paidLast || []).reduce((a, r) => a + (r.amount_cents || 0), 0)
      const usageLast = {
        anthropic_app: Number(lm.app || 0),
        anthropic_agents: Number(lm.agents || 0),
        stripe: (paidLastCents / 100) * stripeFee.pct / 100 + (paidLast || []).length * stripeFee.fixed,
      }
      const mrr = (active || []).reduce((a, b) => a + (b.interval === 'year' ? (b.amount_cents || 0) / 12 : (b.amount_cents || 0)), 0) / 100
      return res.json({ rows: rows || [], usage, usageLast, lastMonth: lastKey, stripeFee, payments: (paid || []).length, mrr, monthStart })
    }

    if (route === 'ai-credits' && req.method === 'GET') {
      const L = await loadLimits(ctx.sb)
      const [{ data: spend, error: e1 }, { data: log, error: e2 }, b] = await Promise.all([
        ctx.sb.rpc('ops_ai_spend', { p_in: L.ai_price_in, p_out: L.ai_price_out }),
        ctx.sb.from('ops_ai_credits').select('*').order('day', { ascending: false }).order('id', { ascending: false }),
        agentBudget(ctx.sb),
      ])
      if (e1) throw needsUpdate(e1, PA)
      if (e2) throw needsUpdate(e2, PA)
      return res.json({ ...spend, log: log || [], appBudget: L.ai_budget_usd, agentBudget: b.budget, priceIn: L.ai_price_in, priceOut: L.ai_price_out,
        keys: { ops: !!process.env.ANTHROPIC_API_KEY } })
    }

    if (route === 'ai-credit-save' && req.method === 'POST') {
      const r = req.body || {}
      const row = { day: /^\d{4}-\d{2}-\d{2}$/.test(r.day || '') ? r.day : null, kind: r.kind === 'balance' ? 'balance' : 'purchase',
        amount_usd: Number(r.amount_usd), note: String(r.note || '').slice(0, 200) || null, created_by: ctx.email }
      if (!row.day) return res.status(400).json({ error: 'Pick a date.' })
      if (!(row.amount_usd >= 0 && row.amount_usd <= 100000)) return res.status(400).json({ error: 'Enter an amount in dollars.' })
      const { error } = await ctx.sb.from('ops_ai_credits').insert(row)
      if (error) throw needsUpdate(error, PA)
      await audit(ctx, 'ai_credit_add', null, { kind: row.kind, day: row.day, usd: row.amount_usd })
      return res.json({ ok: true })
    }

    if (route === 'ai-credit-delete' && req.method === 'POST') {
      const id = Number(req.body?.id)
      const { error } = await ctx.sb.from('ops_ai_credits').delete().eq('id', id)
      if (error) throw error
      await audit(ctx, 'ai_credit_delete', null, { id })
      return res.json({ ok: true })
    }

    if (route === 'cost-save' && req.method === 'POST') {
      const r = req.body?.row || {}
      const row = {
        service: String(r.service || '').trim().slice(0, 80),
        what: String(r.what || '').slice(0, 200) || null,
        plan: String(r.plan || '').slice(0, 60) || null,
        amount_usd: Math.max(0, Number(r.amount_usd) || 0),
        period: r.period === 'year' ? 'year' : 'month',
        status: ['active', 'planned', 'stopped'].includes(r.status) ? r.status : 'active',
        renews_on: /^\d{4}-\d{2}-\d{2}$/.test(r.renews_on || '') ? r.renews_on : null,
        url: /^https:\/\//.test(r.url || '') ? String(r.url).slice(0, 300) : null,
        notes: String(r.notes || '').slice(0, 500) || null,
        updated_at: new Date().toISOString(),
      }
      if (!row.service) return res.status(400).json({ error: 'Enter the service name.' })
      const q = r.id ? ctx.sb.from('ops_costs').update(row).eq('id', r.id) : ctx.sb.from('ops_costs').insert({ ...row, sort: 85 })
      const { error } = await q
      if (error) throw needsUpdate(error, PC)
      await audit(ctx, r.id ? 'update_cost' : 'add_cost', row.service, { amount: row.amount_usd, period: row.period, status: row.status })
      return res.json({ ok: true })
    }

    if (route === 'cost-delete' && req.method === 'POST') {
      const { data: row } = await ctx.sb.from('ops_costs').select('service, kind').eq('id', req.body?.id).maybeSingle()
      if (row?.kind === 'usage') return res.status(400).json({ error: 'Usage rows are worked out automatically; mark them stopped instead.' })
      await ctx.sb.from('ops_costs').delete().eq('id', req.body?.id)
      await audit(ctx, 'delete_cost', row?.service || String(req.body?.id))
      return res.json({ ok: true })
    }

    if (route === 'stripe-fee' && req.method === 'POST') {
      const pct = Number(req.body?.pct), fixed = Number(req.body?.fixed)
      if (!(pct >= 0 && pct < 20 && fixed >= 0 && fixed < 5)) return res.status(400).json({ error: 'Check the fee rate.' })
      await ctx.sb.from('ops_settings').upsert({ key: 'stripe_fee', value: JSON.stringify({ pct, fixed }) })
      await audit(ctx, 'change_stripe_fee', null, { pct, fixed })
      return res.json({ ok: true })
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
