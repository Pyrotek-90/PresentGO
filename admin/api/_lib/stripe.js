import { createHmac, timingSafeEqual } from 'node:crypto'

// Stripe, called with plain HTTPS (no SDK). The ops project holds STRIPE_SECRET_KEY; while it is a
// test key (sk_test_…) every payment is a test payment and no real money moves.

export const PLANS = {
  solo: { name: 'StaffList Solo', amount: 500, lookup: 'stafflist_solo_monthly' },
  pro: { name: 'StaffList Pro', amount: 1200, lookup: 'stafflist_pro_monthly' },
}
export const WEBHOOK_EVENTS = [
  'checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated',
  'customer.subscription.deleted', 'invoice.paid', 'invoice.payment_failed', 'charge.refunded',
]

export const stripeKey = () => (process.env.STRIPE_SECRET_KEY || '').trim()
export const testMode = () => stripeKey().startsWith('sk_test_') || stripeKey().startsWith('rk_test_')

// Stripe wants form encoding with brackets for nested values.
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (v === undefined || v === null) continue
    const key = prefix ? `${prefix}[${k}]` : k
    if (Array.isArray(v)) v.forEach((item, i) => (typeof item === 'object' ? form(item, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(item))))
    else if (typeof v === 'object') form(v, key, out)
    else out.append(key, String(v))
  }
  return out
}

export async function stripe(method, path, params) {
  if (!stripeKey()) throw Object.assign(new Error('Add STRIPE_SECRET_KEY to the ops project first.'), { status: 400 })
  const url = `https://api.stripe.com/v1/${path}${method === 'GET' && params ? `?${form(params)}` : ''}`
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${stripeKey()}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : form(params),
    signal: AbortSignal.timeout(15000),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(`Stripe: ${j?.error?.message || r.status}`), { status: 502 })
  return j
}

// Creates the Solo and Pro products and monthly prices (found again by lookup key), and the webhook
// endpoint that tells the ops server about payments. Safe to run again.
export async function setupStripe(sb) {
  const made = []
  for (const [plan, p] of Object.entries(PLANS)) {
    const found = await stripe('GET', 'prices', { lookup_keys: [p.lookup], limit: 1 })
    if (found.data?.length) continue
    const product = await stripe('POST', 'products', { name: p.name, metadata: { plan } })
    await stripe('POST', 'prices', {
      product: product.id, currency: 'usd', unit_amount: p.amount, recurring: { interval: 'month' },
      lookup_key: p.lookup, metadata: { plan },
    })
    made.push(`${p.name} price`)
  }

  const url = 'https://ops.stafflist.app/api/stripe-webhook'
  const hooks = await stripe('GET', 'webhook_endpoints', { limit: 100 })
  const { data: saved } = await sb.from('ops_settings').select('value').eq('key', 'stripe_webhook_secret').maybeSingle()
  const existing = (hooks.data || []).find(h => h.url === url)
  if (!existing || !saved?.value) {
    if (existing) await stripe('DELETE', `webhook_endpoints/${existing.id}`)
    const hook = await stripe('POST', 'webhook_endpoints', { url, enabled_events: WEBHOOK_EVENTS, description: 'StaffList ops console' })
    await sb.from('ops_settings').upsert({ key: 'stripe_webhook_secret', value: hook.secret })
    made.push('webhook')
  }
  return made
}

// Checks the Stripe-Signature header (t=…,v1=…) against the raw body, within 5 minutes.
export function verifySignature(raw, header, secret) {
  const parts = Object.fromEntries(String(header || '').split(',').map(kv => kv.split('=').map(s => s.trim())))
  const sigs = String(header || '').split(',').filter(s => s.trim().startsWith('v1=')).map(s => s.trim().slice(3))
  const t = Number(parts.t)
  if (!t || !sigs.length || Math.abs(Date.now() / 1000 - t) > 300) return false
  const expected = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')
  return sigs.some(s => s.length === expected.length && timingSafeEqual(Buffer.from(s), Buffer.from(expected)))
}
