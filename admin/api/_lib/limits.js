import { db } from './guard.js'
import { emailOwners } from './status.js'

// Each service's use against its plan limit. The limits are editable on the Limits page and saved
// in ops_settings (key "limits"); these defaults are the free tiers StaffList starts on.
// AI cost is an estimate: tokens counted by the StaffList API × the price per million tokens set here.

export const DEFAULT_LIMITS = {
  db_mb: 500,              // Supabase Free: 500 MB database (Pro: 8 GB)
  storage_gb: 1,           // Supabase Free: 1 GB file storage (Pro: 100 GB)
  mau: 50000,              // Supabase Free: 50,000 monthly active users
  emails_day: 100,         // Resend Free: 100 a day
  emails_month: 3000,      // Resend Free: 3,000 a month
  ai_budget_usd: 50,       // your monthly AI spending limit for the app's AI tools
  ai_price_in: 3,          // $ per million input tokens
  ai_price_out: 15,        // $ per million output tokens
  yt_units_day: 10000,     // YouTube Data API: 10,000 units a day (a search costs 100)
}

export async function loadLimits(sb = db()) {
  const { data } = await sb.from('ops_settings').select('value').eq('key', 'limits').maybeSingle()
  let saved = {}
  try { saved = data?.value ? JSON.parse(data.value) : {} } catch { saved = {} }
  return { ...DEFAULT_LIMITS, ...saved }
}

export async function saveLimits(sb, input) {
  const clean = {}
  for (const k of Object.keys(DEFAULT_LIMITS)) {
    const n = Number(input?.[k])
    if (Number.isFinite(n) && n >= 0) clean[k] = n
  }
  const merged = { ...(await loadLimits(sb)), ...clean }
  const { error } = await sb.from('ops_settings').upsert({ key: 'limits', value: JSON.stringify(merged) })
  if (error) throw error
  return merged
}

// Rows for the Limits page: { id, label, used, limit, unit, pct, period }.
export async function usageRows(sb = db()) {
  const [{ data: u, error }, L] = await Promise.all([sb.rpc('ops_limits'), loadLimits(sb)])
  if (error) throw error
  const aiCost = (u.tokens_in_month * L.ai_price_in + u.tokens_out_month * L.ai_price_out) / 1e6
  const MB = 1024 * 1024
  const rows = [
    { id: 'db', label: 'Database size (Supabase)', used: u.db_bytes / MB, limit: L.db_mb, unit: 'MB', period: 'now' },
    { id: 'storage', label: 'File storage (Supabase)', used: u.storage_bytes / (MB * 1024), limit: L.storage_gb, unit: 'GB', period: 'now' },
    { id: 'mau', label: 'Monthly active users (Supabase)', used: u.mau, limit: L.mau, unit: 'people', period: 'last 30 days' },
    { id: 'emails_day', label: 'Emails sent today (Resend)', used: u.emails_today, limit: L.emails_day, unit: 'emails', period: 'today (UTC)' },
    { id: 'emails_month', label: 'Emails sent this month (Resend)', used: u.emails_month, limit: L.emails_month, unit: 'emails', period: 'this month' },
    { id: 'ai', label: 'AI spending (Anthropic, estimate)', used: aiCost, limit: L.ai_budget_usd, unit: 'USD', period: 'this month',
      note: `${u.ai_calls_month} calls · ${Math.round(u.tokens_in_month / 1000)}k tokens in · ${Math.round(u.tokens_out_month / 1000)}k out` },
    { id: 'youtube', label: 'YouTube search quota', used: u.yt_units_today, limit: L.yt_units_day, unit: 'units', period: 'today (Pacific)' },
  ]
  return { rows: rows.map(r => ({ ...r, pct: r.limit > 0 ? r.used / r.limit : 0 })), limits: L }
}

// Daily check (pg_cron → /api/cron-limits): emails the owners when a service passes 80% or 95%,
// once per level per period, so the same warning isn't sent every day.
export async function checkLimits() {
  const sb = db()
  const { rows } = await usageRows(sb)
  const { data } = await sb.from('ops_settings').select('value').eq('key', 'limit_alerts').maybeSingle()
  let sent = {}
  try { sent = data?.value ? JSON.parse(data.value) : {} } catch { sent = {} }

  const today = new Date().toISOString().slice(0, 10)
  const month = today.slice(0, 7)
  const periodKey = r => (r.period.startsWith('today') ? today : r.period === 'this month' ? month : 'now')
  const warn = []
  for (const r of rows) {
    const level = r.pct >= 0.95 ? 95 : r.pct >= 0.8 ? 80 : 0
    const key = `${r.id}:${periodKey(r)}`
    if (level && (sent[key] || 0) < level) { warn.push({ ...r, level }); sent[key] = level }
    if (!level && r.period === 'now') delete sent[key]   // dropped back under: warn again next time
  }
  if (warn.length) {
    const fmt = n => (n >= 100 ? Math.round(n).toLocaleString('en-US') : n.toFixed(2))
    const subject = `StaffList: ${warn.map(w => w.label.replace(/ \(.*\)$/, '')).join(', ')} past ${Math.min(...warn.map(w => w.level))}%`
    const text = warn.map(w => `${w.label}: ${fmt(w.used)} of ${fmt(w.limit)} ${w.unit} (${Math.round(w.pct * 100)}%, ${w.period}).`).join('\n')
      + '\n\nLimits page: https://ops.stafflist.app/#limits'
    await emailOwners(sb, subject, text)
  }
  // Keep only recent keys.
  for (const k of Object.keys(sent)) if (!k.endsWith(':now') && !k.endsWith(today) && !k.endsWith(month)) delete sent[k]
  await sb.from('ops_settings').upsert({ key: 'limit_alerts', value: JSON.stringify(sent) })
  return warn.map(w => `${w.id}:${w.level}`)
}
