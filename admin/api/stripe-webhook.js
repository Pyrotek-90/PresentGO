import { db } from './_lib/guard.js'
import { verifySignature, PLANS } from './_lib/stripe.js'

// POST /api/stripe-webhook — Stripe tells the ops server about checkouts, subscription changes,
// payments and refunds. The signature is checked against the secret saved by "Set up Stripe".
// This keeps churches.plan in step with what the team pays for, and records each money event
// for the revenue reports. A resent event is stored once (billing_events.id = the event id).

const PAID_STATES = ['active', 'trialing', 'past_due']
const planOfPrice = price => price?.metadata?.plan
  || Object.entries(PLANS).find(([, p]) => p.lookup === price?.lookup_key)?.[0] || null

async function rawBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c)
  return Buffer.concat(chunks).toString('utf8')
}

async function churchForCustomer(sb, customer) {
  if (!customer) return null
  const { data } = await sb.from('church_billing').select('church_id').eq('customer_id', customer).maybeSingle()
  return data?.church_id || null
}

async function applySubscription(sb, sub) {
  const churchId = sub.metadata?.church_id || await churchForCustomer(sb, sub.customer)
  if (!churchId) return { churchId: null }
  const item = sub.items?.data?.[0]
  const plan = planOfPrice(item?.price) || sub.metadata?.plan || null
  const periodEnd = item?.current_period_end || sub.current_period_end
  const row = {
    church_id: churchId, provider: 'stripe', customer_id: sub.customer, subscription_id: sub.id, plan,
    status: sub.status, amount_cents: item?.price?.unit_amount ?? null, currency: item?.price?.currency || null,
    interval: item?.price?.recurring?.interval || null,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    cancel_at_period_end: !!sub.cancel_at_period_end, livemode: !!sub.livemode,
    started_at: sub.start_date ? new Date(sub.start_date * 1000).toISOString() : null,
    canceled_at: sub.canceled_at ? new Date(sub.canceled_at * 1000).toISOString() : null,
    updated_at: new Date().toISOString(),
  }
  await sb.from('church_billing').upsert(row)
  const teamPlan = PAID_STATES.includes(sub.status) && plan ? plan : 'free'
  await sb.from('churches').update({ plan: teamPlan }).eq('id', churchId)
  return { churchId, plan }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end()
  const sb = db()
  const raw = await rawBody(req)
  const { data: secret } = await sb.from('ops_settings').select('value').eq('key', 'stripe_webhook_secret').maybeSingle()
  if (!secret?.value || !verifySignature(raw, req.headers['stripe-signature'], secret.value)) {
    return res.status(400).json({ error: 'Bad signature' })
  }
  const event = JSON.parse(raw)
  const o = event.data?.object || {}
  let churchId = null, plan = null, amount = null, currency = o.currency || null

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        churchId = o.metadata?.church_id || o.client_reference_id || null
        plan = o.metadata?.plan || null
        amount = o.amount_total ?? null
        if (churchId) {
          await sb.from('church_billing').upsert({
            church_id: churchId, provider: 'stripe', customer_id: o.customer, subscription_id: o.subscription,
            plan, status: 'active', livemode: !!o.livemode, started_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          })
          if (plan) await sb.from('churches').update({ plan }).eq('id', churchId)
        }
        break
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const out = await applySubscription(sb, o)
        churchId = out.churchId; plan = out.plan
        amount = o.items?.data?.[0]?.price?.unit_amount ?? null
        currency = o.items?.data?.[0]?.price?.currency || null
        break
      }
      case 'invoice.paid':
        churchId = o.subscription_details?.metadata?.church_id || o.parent?.subscription_details?.metadata?.church_id || await churchForCustomer(sb, o.customer)
        amount = o.amount_paid ?? null
        break
      case 'invoice.payment_failed':
        churchId = o.subscription_details?.metadata?.church_id || o.parent?.subscription_details?.metadata?.church_id || await churchForCustomer(sb, o.customer)
        amount = o.amount_due ?? null
        break
      case 'charge.refunded':
        churchId = await churchForCustomer(sb, o.customer)
        amount = o.amount_refunded ?? null
        break
      default:
        return res.json({ ignored: event.type })
    }
    await sb.from('billing_events').upsert({
      id: event.id, type: event.type, church_id: churchId, plan, amount_cents: amount, currency,
      object_id: o.id || null, livemode: !!event.livemode,
      at: event.created ? new Date(event.created * 1000).toISOString() : new Date().toISOString(),
    }, { onConflict: 'id', ignoreDuplicates: true })
    return res.json({ received: true })
  } catch (e) {
    console.error('stripe-webhook', event.type, e)
    return res.status(500).json({ error: 'Could not record the event' })   // Stripe retries
  }
}
