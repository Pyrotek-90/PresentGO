import { useEffect, useState } from 'react'
import { Loader2, CreditCard, ExternalLink } from 'lucide-react'
import { api } from '../ops'
import { Bars, Loading, PLAN_LABEL, num } from '../ui'

const money = c => `$${((c || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const monthLabel = m => new Date(m + '-15').toLocaleDateString(undefined, { month: 'short', year: '2-digit' })
const TYPE = { 'invoice.payment_failed': 'Payment failed', 'charge.refunded': 'Refunded' }

export default function Payments() {
  const [b, setB] = useState(null)
  const [r, setR] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState(null)
  const [prices, setPrices] = useState(() => {
    try { return JSON.parse(localStorage.getItem('ops.costs') || '{}') } catch { return {} }
  })
  const load = () => Promise.all([api('billing').then(setB), api('revenue').then(setR)]).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  const setup = async () => {
    setBusy(true); setErr(null)
    try { setMade((await api('stripe-setup', { method: 'POST' })).made); await load() } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  if (!b && !err) return <div className="page"><h1>Payments</h1><Loading /></div>

  const mrr = (r?.active || []).reduce((a, x) => a + (x.mrr_cents || 0), 0)
  const teams = (r?.active || []).reduce((a, x) => a + Number(x.teams), 0)
  const saveCost = (k, v) => { const n = { ...prices, [k]: v }; setPrices(n); try { localStorage.setItem('ops.costs', JSON.stringify(n)) } catch { /* ignore */ } }
  const aiIn = Number(prices.ai_in ?? 3), aiOut = Number(prices.ai_out ?? 15), fixed = Number(prices.fixed ?? 0)

  return (
    <div className="page">
      <h1>Payments {b?.testMode && <span className="tag warn">Test mode</span>}</h1>
      <p className="muted">Web subscriptions through Stripe: Solo $5 and Pro $12 a month. {b?.testMode ? 'The key is a test key, so payments use Stripe’s test cards and no real money moves.' : ''} App Store subscriptions arrive when the iPhone and iPad app sells plans.</p>
      {err && <p className="note error">{err}</p>}

      {b && (!b.key || !b.webhook) && (
        <section className="card">
          <h2><CreditCard size={16} /> Set up Stripe</h2>
          <ol className="steps">
            <li className={b.key ? 'done' : ''}>Add <code>STRIPE_SECRET_KEY</code> (your test secret key, sk_test_…) to <b>both</b> Vercel projects, stafflist and stafflist-ops, then redeploy. {b.key ? '✓ The ops project has it.' : ''}</li>
            <li className={b.webhook ? 'done' : ''}>Press the button: it creates the Solo and Pro products and prices in Stripe, and the webhook that tells this console about payments.</li>
          </ol>
          <button className="primary" onClick={setup} disabled={!b.key || busy}>{busy && <Loader2 size={14} className="spin" />} Set up Stripe products and webhook</button>
        </section>
      )}
      {made && <p className="note warn">{made.length ? `Created: ${made.join(', ')}.` : 'Everything was already set up.'}</p>}

      {r && b?.key && (
        <>
          <div className="stats">
            <div className="card stat"><p className="muted small">Monthly recurring revenue</p><p className="big">{money(mrr)}</p></div>
            <div className="card stat"><p className="muted small">Yearly run rate</p><p className="big">{money(mrr * 12)}</p></div>
            <div className="card stat"><p className="muted small">Paying teams</p><p className="big">{num(teams)}</p></div>
            {(r.active || []).map(a => <div key={a.plan} className="card stat"><p className="muted small">{PLAN_LABEL[a.plan] || a.plan}</p><p className="big">{num(a.teams)}</p><p className="muted small">{money(a.mrr_cents)} a month</p></div>)}
          </div>

          <section className="card"><h2>Paid each month</h2><Bars items={(r.by_month || []).map(m => ({ label: monthLabel(m.month), value: Math.round((m.paid_cents - m.refunded_cents) / 100) }))} unit=" USD" /></section>

          <section className="card flush">
            <h2 className="pad">Upgrades and cancellations</h2>
            <table><thead><tr><th>Month</th><th className="r">New subscriptions</th><th className="r">Cancellations</th><th className="r">Net</th><th className="r">Paid</th><th className="r">Refunded</th><th className="r">Failed payments</th></tr></thead>
              <tbody>{!r.by_month?.length && <tr><td colSpan={7} className="muted">No payments yet.</td></tr>}
                {(r.by_month || []).slice().reverse().map(m => <tr key={m.month}><td>{monthLabel(m.month)}</td><td className="r">{m.upgrades}</td><td className="r">{m.cancellations}</td><td className="r">{m.upgrades - m.cancellations}</td><td className="r">{money(m.paid_cents)}</td><td className="r">{money(m.refunded_cents)}</td><td className="r">{m.failed}</td></tr>)}</tbody></table>
          </section>

          <section className="card flush">
            <h2 className="pad">Failed payments and refunds</h2>
            <table><thead><tr><th>When</th><th>Team</th><th>What</th><th className="r">Amount</th><th></th></tr></thead>
              <tbody>{!r.problems?.length && <tr><td colSpan={5} className="muted">None.</td></tr>}
                {(r.problems || []).map((p, i) => <tr key={i}><td>{new Date(p.at).toLocaleDateString()}</td><td>{p.team || '—'}</td><td>{TYPE[p.type]}</td><td className="r">{money(p.amount_cents)}</td>
                  <td className="r"><a className="muted small" target="_blank" rel="noreferrer" href={`https://dashboard.stripe.com/${b.testMode ? 'test/' : ''}${p.type === 'charge.refunded' ? 'payments' : 'invoices'}/${p.object_id}`}>Stripe <ExternalLink size={11} /></a></td></tr>)}</tbody></table>
          </section>

          <section className="card flush">
            <h2 className="pad">Revenue per team</h2>
            <table><thead><tr><th>Team</th><th>Plan</th><th>Status</th><th className="r">Paid so far</th></tr></thead>
              <tbody>{!r.per_team?.length && <tr><td colSpan={4} className="muted">No paying teams yet.</td></tr>}
                {(r.per_team || []).map((t, i) => <tr key={i}><td>{t.team}</td><td>{PLAN_LABEL[t.plan] || t.plan}</td><td>{t.status}</td><td className="r">{money(t.paid_cents)}</td></tr>)}</tbody></table>
          </section>
        </>
      )}

      {r && (
        <section className="card flush">
          <h2 className="pad">Profit per plan, this month (estimate)</h2>
          <p className="muted small pad">Revenue from Stripe less the AI cost counted by the API. Set prices and your fixed monthly bills (Supabase, Vercel, Resend, Google Workspace) below; they’re kept in this browser.</p>
          <div className="form-grid pad">
            <label><span>AI $ per million input tokens</span><input type="number" step="any" value={prices.ai_in ?? 3} onChange={e => saveCost('ai_in', e.target.value)} /></label>
            <label><span>AI $ per million output tokens</span><input type="number" step="any" value={prices.ai_out ?? 15} onChange={e => saveCost('ai_out', e.target.value)} /></label>
            <label><span>Fixed service bills a month ($)</span><input type="number" step="any" value={prices.fixed ?? 0} onChange={e => saveCost('fixed', e.target.value)} /></label>
          </div>
          <table><thead><tr><th>Plan</th><th className="r">Revenue a month</th><th className="r">AI cost</th><th className="r">Emails sent</th><th className="r">Share of fixed bills</th><th className="r">Profit</th></tr></thead>
            <tbody>{['free', 'solo', 'pro', 'ultimate'].map(p => {
              const rev = (r.active || []).find(a => a.plan === p)?.mrr_cents || 0
              const u = (r.ai_cost_by_plan || []).find(a => a.plan === p) || {}
              const ai = Math.round(((Number(u.tokens_in) || 0) * aiIn + (Number(u.tokens_out) || 0) * aiOut) / 1e6 * 100)
              const paying = (r.active || []).reduce((a, x) => a + Number(x.teams), 0)
              const share = p === 'free' ? 0 : paying ? Math.round(fixed * 100 * (Number((r.active || []).find(a => a.plan === p)?.teams) || 0) / paying) : 0
              return <tr key={p}><td>{PLAN_LABEL[p]}</td><td className="r">{money(rev)}</td><td className="r">{money(ai)}</td><td className="r">{num(u.emails)}</td><td className="r">{money(share)}</td>
                <td className="r" style={{ color: rev - ai - share < 0 ? 'var(--error)' : 'var(--good)' }}>{money(rev - ai - share)}</td></tr>
            })}</tbody></table>
        </section>
      )}
    </div>
  )
}
