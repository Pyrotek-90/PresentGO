import { useState } from 'react'
import { Search, Loader2, CreditCard, BadgeCheck } from 'lucide-react'
import { api } from '../ops'
import { PLAN_LABEL, num, bytes, day, ago } from '../ui'

// Set a team's plan by hand: for test accounts and for friends trying the paid features.
function PlanControl({ team, onSaved }) {
  const [plan, setPlan] = useState(team.plan)
  const [until, setUntil] = useState(team.comp_until ? new Date(team.comp_until).toLocaleDateString('en-CA') : '')
  const [note, setNote] = useState(team.comp_note || '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)
  const changed = plan !== team.plan || until !== (team.comp_until ? new Date(team.comp_until).toLocaleDateString('en-CA') : '') || note !== (team.comp_note || '')
  const save = async () => {
    const label = PLAN_LABEL[plan] || plan
    if (!window.confirm(`Set ${team.name} to ${label}${plan !== 'free' && until ? ` until ${until}` : ''}? This is recorded in the audit log.`)) return
    setBusy(true); setMsg(null)
    try {
      const out = await api('set-plan', { method: 'POST', body: { churchId: team.id, plan, until: plan === 'free' ? null : until || null, note } })
      setMsg({ ok: true, text: out.paying ? 'Saved. This team also has a Stripe subscription; a change there will set the plan again.' : 'Saved. The team sees it next time the app loads.' })
      onSaved()
    } catch (e) { setMsg({ ok: false, text: e.message }) }
    setBusy(false)
  }
  return (
    <div className="plancontrol">
      <p className="small"><b>{team.name}</b>: {PLAN_LABEL[team.plan] || team.plan}
        {team.comp_by && <span className="muted"> · <BadgeCheck size={13} /> given by {team.comp_by.split('@')[0]}{team.comp_until ? `, until ${day(team.comp_until)}` : ', no end date'}{team.comp_note ? ` · ${team.comp_note}` : ''}</span>}</p>
      <div className="planrow">
        <select value={plan} onChange={e => setPlan(e.target.value)} aria-label="Plan">
          {['free', 'solo', 'pro', 'ultimate'].map(p => <option key={p} value={p}>{PLAN_LABEL[p] || p}</option>)}
        </select>
        {plan !== 'free' && <label className="small muted">Until <input type="date" value={until} onChange={e => setUntil(e.target.value)} /></label>}
        {plan !== 'free' && <input className="note-in" value={note} onChange={e => setNote(e.target.value)} placeholder="Note (e.g. test account, friend)" maxLength={200} />}
        <button className="ghost" disabled={busy || !changed} onClick={save}>{busy ? <Loader2 size={14} className="spin" /> : 'Save plan'}</button>
      </div>
      {msg && <p className={`small ${msg.ok ? 'muted' : 'note error'}`}>{msg.text}</p>}
    </div>
  )
}

export default function People({ me }) {
  const [q, setQ] = useState('')
  const [people, setPeople] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [billing, setBilling] = useState({})
  const loadBilling = async list => {
    const ids = [...new Set(list.flatMap(p => p.teams.map(t => t.id)))]
    if (!ids.length) return
    try {
      const { billing: rows } = await api('team-billing', { method: 'POST', body: { churchIds: ids } })
      setBilling(Object.fromEntries(rows.map(r => [r.church_id, r])))
    } catch { /* billing needs the phase 2 update; the look-up still works */ }
  }
  const run = async () => {
    const list = (await api('people', { method: 'POST', body: { q } })).people
    setPeople(list); loadBilling(list)
  }
  const search = async e => {
    e.preventDefault()
    if (q.trim().length < 2) return
    setBusy(true); setErr(null)
    try { await run() } catch (e2) { setErr(e2.message) }
    setBusy(false)
  }
  const act = async (team, action) => {
    const what = { refund_last: `refund ${team.name}'s last payment`, cancel_end: `cancel ${team.name}'s subscription at the end of the paid period`,
      cancel_now: `cancel ${team.name}'s subscription now (the team moves to Free right away, no refund)`, resume: `keep ${team.name}'s subscription going` }[action]
    if (!window.confirm(`Are you sure you want to ${what}? This is recorded in the audit log.`)) return
    setErr(null)
    try {
      const out = await api('billing-action', { method: 'POST', body: { churchId: team.id, action } })
      if (out.amount) alert(`Refunded $${(out.amount / 100).toFixed(2)}.`)
      setTimeout(() => loadBilling(people || []), 2500)
    } catch (e2) { setErr(e2.message) }
  }
  return (
    <div className="page">
      <h1>People</h1>
      <form onSubmit={search} className="search">
        <Search size={16} />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Email or name" aria-label="Email or name" />
        <button className="primary" disabled={busy || q.trim().length < 2}>{busy ? <Loader2 size={15} className="spin" /> : 'Look up'}</button>
      </form>
      <p className="muted small">Each look-up, refund and cancellation is recorded in the audit log. Plans change when a team subscribes or cancels in Stripe, or when an Owner sets one below (for test accounts and friends trying features).</p>
      {err && <p className="note error">{err}</p>}
      {people && people.length === 0 && <p className="muted">No one matches "{q}".</p>}
      {people?.map(p => (
        <section key={p.id} className="card person">
          <div className="row">
            <div>
              <h2>{p.name || p.email}</h2>
              {p.name && <p className="muted">{p.email}</p>}
            </div>
            <div className="muted small r">
              <p>Joined {day(p.created_at)}</p>
              <p>Last signed in {ago(p.last_sign_in_at)}</p>
            </div>
          </div>
          <p className="small muted">Signs in with {(p.providers || []).map(x => ({ google: 'Google', apple: 'Apple', email: 'email and password' }[x] || x)).join(', ') || 'unknown'} · Terms: {p.terms_version ? `agreed (${p.terms_version})` : 'not agreed yet'}</p>
          {p.teams.length ? (
            <div className="tablewrap"><table><thead><tr><th>Team</th><th>Plan</th><th>Role</th><th className="r">Songs</th><th className="r">Sets</th><th className="r">People</th><th className="r">Storage</th><th>Last set</th></tr></thead>
              <tbody>{p.teams.map(t => <tr key={t.id}><td>{t.name}</td><td>{PLAN_LABEL[t.plan] || t.plan}</td><td>{t.role === 'admin' ? 'Admin' : 'Member'}</td><td className="r">{num(t.songs)}</td><td className="r">{num(t.sets)}</td><td className="r">{t.people}</td><td className="r">{bytes(t.storage_bytes)}</td><td>{ago(t.last_set)}</td></tr>)}</tbody>
            </table></div>
          ) : <p className="muted">Not in a team yet.</p>}
          {me?.role === 'owner' && p.teams.filter(t => t.role === 'admin' || p.teams.length === 1).map(t => <PlanControl key={`${t.id}-${t.plan}-${t.comp_until}`} team={t} onSaved={() => run().catch(() => {})} />)}
          {p.devices?.length > 0 && <p className="small muted">Uses: {p.devices.map(d => `${{ web: 'Website', iphone: 'iPhone', ipad: 'iPad', mac: 'Mac' }[d.platform] || d.platform} ${d.version || ''} (${d.os || '—'}, ${ago(d.last_seen)})`).join(' · ')}</p>}
          {p.teams.filter(t => billing[t.id]).map(t => {
            const b = billing[t.id]
            return (
              <div key={t.id} className="billing">
                <p><CreditCard size={14} /> <b>{t.name}</b>: {PLAN_LABEL[b.plan] || b.plan || '—'} · {b.status}{b.amount_cents ? ` · $${(b.amount_cents / 100).toFixed(2)}/${b.interval || 'month'}` : ''}
                  {b.current_period_end && ` · ${b.cancel_at_period_end ? 'ends' : 'renews'} ${day(b.current_period_end)}`}{!b.livemode && ' · test'}</p>
                {['active', 'trialing', 'past_due'].includes(b.status) && (
                  <div className="row" style={{ justifyContent: 'flex-start', gap: 6 }}>
                    <button className="ghost" onClick={() => act(t, 'refund_last')}>Refund last payment</button>
                    {b.cancel_at_period_end
                      ? <button className="ghost" onClick={() => act(t, 'resume')}>Keep subscription</button>
                      : <button className="ghost" onClick={() => act(t, 'cancel_end')}>Cancel at period end</button>}
                    <button className="ghost" onClick={() => act(t, 'cancel_now')}>Cancel now</button>
                    <a className="muted small" target="_blank" rel="noreferrer" href={`https://dashboard.stripe.com/${b.livemode ? '' : 'test/'}customers/${b.customer_id}`}>Open in Stripe ↗</a>
                  </div>
                )}
              </div>)
          })}
        </section>
      ))}
    </div>
  )
}
