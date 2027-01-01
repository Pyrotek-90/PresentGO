import { useEffect, useState } from 'react'
import { Plus, Pencil, Trash2, Loader2, ExternalLink } from 'lucide-react'
import { api } from '../ops'
import { Loading, day } from '../ui'
import AiCredits from '../components/AiCredits'

const usd = n => `${Number(n) < 0 ? '−' : ''}$${Math.abs(Number(n || 0)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const STATUS = { active: 'Active', planned: 'Planned', stopped: 'Stopped' }
const blank = { service: '', what: '', plan: '', amount_usd: 0, period: 'month', status: 'active', renews_on: '', url: '', notes: '' }

// A row's cost per month: fixed rows by their period; usage rows from this month's use.
const monthly = (r, usage) => r.kind === 'usage' ? (usage[r.meter] || 0) : r.period === 'year' ? Number(r.amount_usd) / 12 : Number(r.amount_usd)

function Editor({ row, onSave, onCancel, busy }) {
  const [f, setF] = useState({ ...blank, ...row, renews_on: row.renews_on || '', url: row.url || '', notes: row.notes || '', what: row.what || '', plan: row.plan || '' })
  const set = k => e => setF(x => ({ ...x, [k]: e.target.value }))
  const usage = row.kind === 'usage'
  return (
    <section className="card">
      <h2>{row.id ? `Edit ${row.service}` : 'Add a cost'}</h2>
      <div className="form-grid">
        <label><span>Service</span><input value={f.service} onChange={set('service')} disabled={usage} /></label>
        <label><span>Plan</span><input value={f.plan} onChange={set('plan')} /></label>
        {!usage && <label><span>Price (USD)</span><input type="number" min="0" step="0.01" value={f.amount_usd} onChange={set('amount_usd')} /></label>}
        {!usage && <label><span>Billed</span><select value={f.period} onChange={set('period')}><option value="month">Monthly</option><option value="year">Yearly</option></select></label>}
        <label><span>Status</span><select value={f.status} onChange={set('status')}><option value="active">Active</option><option value="planned">Planned</option><option value="stopped">Stopped</option></select></label>
        {!usage && <label><span>Next renewal</span><input type="date" value={f.renews_on} onChange={set('renews_on')} /></label>}
        <label className="wide"><span>What it's for</span><input value={f.what} onChange={set('what')} /></label>
        <label className="wide"><span>Billing page (https://…)</span><input value={f.url} onChange={set('url')} /></label>
        <label className="wide"><span>Notes</span><textarea rows={2} value={f.notes} onChange={set('notes')} /></label>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button className="ghost" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy} onClick={() => onSave(f)}>{busy && <Loader2 size={14} className="spin" />} Save</button>
      </div>
    </section>
  )
}

export default function Costs() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [edit, setEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  const [fee, setFee] = useState(null)
  const [which, setWhich] = useState('this')
  const load = () => api('costs').then(x => { setD(x); setFee(x.stripeFee) }).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  const post = async (route, body, after = () => setEdit(null)) => {
    setBusy(true); setErr(null)
    try { await api(route, { method: 'POST', body }); after(); await load() } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  if (!d && !err) return <div className="page"><h1>Operational costs</h1><Loading /></div>
  if (!d) return <div className="page"><h1>Operational costs</h1><p className="note error">{err}</p></div>

  const active = d.rows.filter(r => r.status === 'active')
  const planned = d.rows.filter(r => r.status === 'planned')
  const stopped = d.rows.filter(r => r.status === 'stopped')
  const fixedMonth = active.filter(r => r.kind === 'fixed').reduce((a, r) => a + monthly(r, d.usage), 0)
  const usageMonth = active.filter(r => r.kind === 'usage').reduce((a, r) => a + monthly(r, d.usage), 0)
  const total = fixedMonth + usageMonth
  const plannedMonth = planned.reduce((a, r) => a + monthly(r, d.usage), 0)
  const soon = d.rows.filter(r => r.status === 'active' && r.renews_on && (Date.parse(r.renews_on) - Date.now()) < 60 * 864e5 && Date.parse(r.renews_on) > Date.now() - 864e5)
  const month = new Date(d.monthStart).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' })
  const lastMonth = d.lastMonth ? new Date(`${d.lastMonth}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'long', timeZone: 'UTC' }) : 'Last month'
  // This month uses usage so far; last month uses the whole month's usage. Fixed rows are today's list.
  const chartUsage = which === 'last' ? (d.usageLast || {}) : d.usage
  const byService = Object.entries(active.reduce((m, r) => ({ ...m, [r.service]: (m[r.service] || 0) + monthly(r, chartUsage) }), {}))
    .sort((a, b) => b[1] - a[1]).map(([label, v]) => ({ label, value: Math.round(v * 100) / 100 }))
  const chartTotal = byService.reduce((a, b) => a + b.value, 0)

  const table = rows => (
    <table><thead><tr><th>Service</th><th>Plan</th><th className="r">Price</th><th className="r">Per month</th><th>Renews</th><th></th></tr></thead>
      <tbody>{rows.map(r => (
        <tr key={r.id}>
          <td>{r.service}{r.what && <div className="muted small">{r.what}</div>}{r.notes && <div className="small" style={{ color: 'var(--warn)' }}>{r.notes}</div>}</td>
          <td>{r.plan || '—'}</td>
          <td className="r nowrap">{r.kind === 'usage' ? <span className="muted">usage</span> : `${usd(r.amount_usd)} / ${r.period === 'year' ? 'yr' : 'mo'}`}</td>
          <td className="r nowrap"><b>{usd(monthly(r, d.usage))}</b>{r.kind === 'usage' && <div className="muted small">{month} so far</div>}</td>
          <td className="nowrap">{r.renews_on ? day(r.renews_on) : <span className="muted">—</span>}</td>
          <td className="r nowrap">
            {r.url && <a className="muted small" href={r.url} target="_blank" rel="noreferrer" title="Billing page"><ExternalLink size={13} /></a>}{' '}
            <button className="ghost icon" onClick={() => setEdit(r)} aria-label={`Edit ${r.service}`}><Pencil size={13} /></button>
            {r.kind === 'fixed' && <button className="ghost icon" onClick={() => window.confirm(`Delete ${r.service}?`) && post('cost-delete', { id: r.id })} aria-label={`Delete ${r.service}`}><Trash2 size={13} /></button>}
          </td>
        </tr>))}</tbody></table>
  )

  return (
    <div className="page">
      <div className="row"><h1>Operational costs</h1>
        {!edit && <button className="ghost" onClick={() => setEdit({ ...blank })}><Plus size={14} /> Add a cost</button>}</div>
      <p className="muted">What it costs to run StaffList each month. Fixed prices are what you enter here; AI and Stripe fees are worked out from this month’s use. Yearly bills count as one twelfth a month.</p>
      {err && <p className="note error">{err}</p>}
      {edit && <Editor row={edit} busy={busy} onCancel={() => setEdit(null)} onSave={row => post('cost-save', { row })} />}

      <div className="stats">
        <div className="card stat"><p className="muted small">Cost per month</p><p className="big">{usd(total)}</p><p className="muted small">{usd(fixedMonth)} fixed · {usd(usageMonth)} usage</p></div>
        <div className="card stat"><p className="muted small">Cost per year</p><p className="big">{usd(total * 12)}</p></div>
        <div className="card stat"><p className="muted small">Revenue per month (Stripe)</p><p className="big">{usd(d.mrr)}</p></div>
        <div className="card stat"><p className="muted small">Net per month</p><p className="big" style={{ color: d.mrr - total < 0 ? 'var(--error)' : 'var(--good)' }}>{usd(d.mrr - total)}</p>
          {plannedMonth > 0 && <p className="muted small">{usd(d.mrr - total - plannedMonth)} after planned upgrades</p>}</div>
      </div>

      {soon.length > 0 && <p className="note warn">Renewing in the next 60 days: {soon.map(r => `${r.service} on ${day(r.renews_on)} (${usd(r.amount_usd)})`).join(', ')}.</p>}

      <section className="card">
        <div className="row"><h2>Per month by service</h2>
          <div className="seg">
            <button className={which === 'this' ? 'on' : ''} onClick={() => setWhich('this')}>{month} (so far)</button>
            <button className={which === 'last' ? 'on' : ''} onClick={() => setWhich('last')}>{lastMonth}</button>
          </div>
        </div>
        {byService.some(b => b.value > 0) ? (
          <div className="hbars">{byService.filter(b => b.value > 0).map(b => (
            <div key={b.label} className="hbar"><span>{b.label}</span>
              <div><i style={{ width: `${(b.value / byService[0].value) * 100}%` }} /></div><b>{usd(b.value)}</b></div>))}
            <div className="hbar total"><span>Total</span><div /><b>{usd(chartTotal)}</b></div>
          </div>
        ) : <p className="muted small">Nothing to show.</p>}
        <p className="muted small">Free services aren’t shown. {which === 'last'
          ? `AI and Stripe fees are ${lastMonth}'s actual use; fixed prices are your current list, so a service you added or stopped since then isn't reflected.`
          : 'AI and Stripe fees are this month so far.'}</p>
      </section>

      <AiCredits />

      <section className="card flush"><h2 className="pad">Active</h2>{table(active)}</section>
      {planned.length > 0 && <section className="card flush"><h2 className="pad">Planned</h2><p className="muted small pad">Not counted in the totals until you mark them active.</p>{table(planned)}</section>}
      {stopped.length > 0 && <section className="card flush"><h2 className="pad">Stopped</h2>{table(stopped)}</section>}

      {fee && (
        <section className="card">
          <h2>Stripe fee rate</h2>
          <p className="muted small">Used to estimate Stripe’s fees on {d.payments} paid {d.payments === 1 ? 'invoice' : 'invoices'} this month. Set it to the rate on your Stripe pricing page.</p>
          <div className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
            <input className="mini" type="number" step="0.01" value={fee.pct} onChange={e => setFee(x => ({ ...x, pct: e.target.value }))} aria-label="Percent per payment" /> % +
            <input className="mini" type="number" step="0.01" value={fee.fixed} onChange={e => setFee(x => ({ ...x, fixed: e.target.value }))} aria-label="Dollars per payment" /> $ per payment
            <button className="ghost" disabled={busy} onClick={() => post('stripe-fee', { pct: Number(fee.pct), fixed: Number(fee.fixed) }, () => {})}>Save rate</button>
          </div>
        </section>
      )}
    </div>
  )
}
