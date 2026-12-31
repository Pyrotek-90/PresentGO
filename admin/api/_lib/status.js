import { db } from './guard.js'

// The 5-minute status check: each service is tried once, timed, and saved to status_checks. A service
// that fails two checks in a row emails the owners once; it emails again when it's back.

const timed = async (fn) => {
  const t = Date.now()
  try {
    const detail = await fn()
    return { ok: true, ms: Date.now() - t, detail: detail || null }
  } catch (e) {
    return { ok: false, ms: Date.now() - t, detail: String(e.message || e).slice(0, 300) }
  }
}

const get = async (url, opts = {}) => {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(10000) })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res
}

// A provider's public status page (Atlassian Statuspage format).
const statusPage = async (url) => {
  const j = await (await get(url)).json()
  const ind = j?.status?.indicator
  if (ind && ind !== 'none' && ind !== 'minor') throw new Error(j.status.description || ind)
  return ind === 'minor' ? `Minor issue: ${j.status.description}` : null
}

export const SERVICES = [
  { id: 'website', label: 'Website (stafflist.app)', check: async () => { await get('https://stafflist.app/', { method: 'GET' }) } },
  { id: 'database', label: 'Database', check: async () => {
      const { error } = await db().from('staff_admins').select('email', { head: true, count: 'exact' })
      if (error) throw error
    } },
  { id: 'signin', label: 'Sign-in', check: async () => {
      await get(`${process.env.SUPABASE_URL}/auth/v1/health`, { headers: { apikey: process.env.SUPABASE_ANON_KEY } })
    } },
  { id: 'email', label: 'Email (Resend)', check: async () => {
      if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not set on the ops project')
      await get('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` } })
    } },
  { id: 'ai', label: 'AI (Anthropic)', check: () => statusPage('https://status.anthropic.com/api/v2/status.json') },
  { id: 'hosting', label: 'Hosting (Vercel)', check: () => statusPage('https://www.vercel-status.com/api/v2/status.json') },
]

export async function runChecks() {
  const sb = db()
  const results = await Promise.all(SERVICES.map(async s => ({ service: s.id, label: s.label, ...(await timed(s.check)) })))
  await sb.from('status_checks').insert(results.map(r => ({ service: r.service, ok: r.ok, ms: r.ms, detail: r.detail })))

  const { data: states } = await sb.from('status_state').select('*')
  const byId = Object.fromEntries((states || []).map(s => [s.service, s]))
  const alerts = []
  for (const r of results) {
    const prev = byId[r.service] || { service: r.service, ok: true, fails: 0, down_since: null, alerted: false }
    const next = { service: r.service, updated_at: new Date().toISOString() }
    if (r.ok) {
      if (prev.alerted) alerts.push({ ...r, kind: 'back', since: prev.down_since })
      Object.assign(next, { ok: true, fails: 0, down_since: null, alerted: false })
    } else {
      const fails = (prev.fails || 0) + 1
      const downSince = prev.down_since || new Date().toISOString()
      const alert = fails >= 2 && !prev.alerted
      if (alert) alerts.push({ ...r, kind: 'down', since: downSince })
      Object.assign(next, { ok: false, fails, down_since: downSince, alerted: prev.alerted || alert })
    }
    await sb.from('status_state').upsert(next)
  }
  if (alerts.length) await sendAlerts(sb, alerts)
  return { results, alerts: alerts.map(a => `${a.service}:${a.kind}`) }
}

async function sendAlerts(sb, alerts) {
  const down = alerts.filter(a => a.kind === 'down'), back = alerts.filter(a => a.kind === 'back')
  const subject = down.length
    ? `StaffList: ${down.map(a => a.label).join(', ')} ${down.length > 1 ? 'are' : 'is'} down`
    : `StaffList: ${back.map(a => a.label).join(', ')} ${back.length > 1 ? 'are' : 'is'} back`
  const when = iso => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Chicago', dateStyle: 'medium', timeStyle: 'short' })
  const lines = alerts.map(a => a.kind === 'down'
    ? `${a.label} is down since ${when(a.since)} (Chicago time). Last error: ${a.detail || 'no answer'}.`
    : `${a.label} is back. It was down from ${when(a.since)}.`)
  await emailOwners(sb, subject, `${lines.join('\n')}\n\nStatus page: https://ops.stafflist.app/#status`)
}

// Emails everyone with the Owner role on the allow list. Used by status and limit alerts.
export async function emailOwners(sb, subject, text) {
  if (!process.env.RESEND_API_KEY) return
  const { data: owners } = await sb.from('staff_admins').select('email').eq('role', 'owner')
  const to = (owners || []).map(o => o.email)
  if (!to.length) return
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.ALERT_FROM || 'StaffList Ops <ops@stafflist.app>', to, subject, text }),
  })
  if (!res.ok) console.error('owner email failed', res.status, await res.text().catch(() => ''))
}
