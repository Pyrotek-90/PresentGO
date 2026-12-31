// Team billing through Stripe (web). Team admins only.
//   POST /api/v1/billing/checkout { churchId, plan: 'solo' | 'pro' } -> { url }  Stripe Checkout page
//   POST /api/v1/billing/portal   { churchId }                       -> { url }  manage card, cancel
// The ops server's Stripe webhook updates the team's plan once a payment goes through.
// While STRIPE_SECRET_KEY is a test key, checkout takes Stripe's test cards only.

import { userDb } from '../_lib/db.js'

const LOOKUP = { solo: 'stafflist_solo_monthly', pro: 'stafflist_pro_monthly' }
const SITE = 'https://stafflist.app'

function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue
    const key = prefix ? `${prefix}[${k}]` : k
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === 'object' ? form(x, `${key}[${i}]`, out) : out.append(`${key}[${i}]`, String(x))))
    else if (typeof v === 'object') form(v, key, out)
    else out.append(key, String(v))
  }
  return out
}

async function stripe(method, path, params) {
  const key = (process.env.STRIPE_SECRET_KEY || '').trim()
  const r = await fetch(`https://api.stripe.com/v1/${path}${method === 'GET' ? `?${form(params || {})}` : ''}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' ? undefined : form(params || {}),
    signal: AbortSignal.timeout(15000),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j?.error?.message || `Stripe ${r.status}`)
  return j
}

export default async function handler(req, res, action) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  if (!process.env.STRIPE_SECRET_KEY) return res.status(501).json({ error: 'not_configured' })

  const churchId = String(req.body?.churchId || '')
  const sb = userDb(req)
  const { data: me } = await sb.from('church_members').select('role')
    .eq('church_id', churchId).eq('user_id', req.user.id).maybeSingle()
  if (me?.role !== 'admin') return res.status(403).json({ error: 'Only a team admin can change the plan.' })
  const { data: billing } = await sb.from('church_billing').select('customer_id, subscription_id, status').eq('church_id', churchId).maybeSingle()

  try {
    if (action === 'portal') {
      if (!billing?.customer_id) return res.status(400).json({ error: 'This team has no billing account yet.' })
      const s = await stripe('POST', 'billing_portal/sessions', { customer: billing.customer_id, return_url: `${SITE}/settings?billing=done` })
      return res.json({ url: s.url })
    }

    const plan = String(req.body?.plan || '')
    if (!LOOKUP[plan]) return res.status(400).json({ error: 'Choose Solo or Pro.' })
    if (billing?.subscription_id && ['active', 'trialing', 'past_due'].includes(billing.status)) {
      // Already paying: change plans in the billing portal instead of a second subscription.
      const s = await stripe('POST', 'billing_portal/sessions', { customer: billing.customer_id, return_url: `${SITE}/settings?billing=done` })
      return res.json({ url: s.url, portal: true })
    }
    const prices = await stripe('GET', 'prices', { lookup_keys: [LOOKUP[plan]], limit: 1 })
    const price = prices.data?.[0]
    if (!price) return res.status(501).json({ error: 'not_configured' })
    const session = await stripe('POST', 'checkout/sessions', {
      mode: 'subscription',
      line_items: [{ price: price.id, quantity: 1 }],
      client_reference_id: churchId,
      customer: billing?.customer_id || undefined,
      customer_email: billing?.customer_id ? undefined : req.user.email,
      metadata: { church_id: churchId, plan },
      subscription_data: { metadata: { church_id: churchId, plan } },
      allow_promotion_codes: true,
      success_url: `${SITE}/settings?billing=success`,
      cancel_url: `${SITE}/settings?billing=canceled`,
    })
    return res.json({ url: session.url })
  } catch (e) {
    console.error('billing', action, e)
    return res.status(502).json({ error: 'Could not reach the payment service. Try again.' })
  }
}
