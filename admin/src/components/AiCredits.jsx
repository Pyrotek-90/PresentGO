import { useEffect, useState } from 'react'
import { ExternalLink, Trash2, Loader2, Plus } from 'lucide-react'
import { api } from '../ops'
import { Bars, day } from '../ui'

// Claude API credits (Anthropic). The API is prepaid: credits are bought in the Claude Console and
// each AI call spends them. StaffList can't read the Console balance, so this section estimates it
// from the purchases and balance readings logged here, minus the spending StaffList records itself.

const BILLING = 'https://platform.claude.com/settings/billing'
const usd = (n, dp = 2) => `$${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: dp, maximumFractionDigits: dp })}`
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
const FEATURE = {
  'cleanup-lyrics': 'Clean up lyrics', 'translate-lyrics': 'Translate lyrics', 'worship-note': 'Worship notes',
  'song-details': 'Song details', 'custom-slide': 'Custom slides', 'agent: email': 'Email agent (ops)', 'agent: features': 'Feature agent (ops)',
}

function estimate(d) {
  const log = [...(d.log || [])].sort((a, b) => a.day.localeCompare(b.day) || a.id - b.id)
  if (!log.length) return null
  const readings = log.filter(r => r.kind === 'balance')
  const last = readings[readings.length - 1]
  const from = last ? last.day : log[0].day
  let bal = last ? Number(last.amount_usd) : 0
  for (const r of log) if (r.kind === 'purchase' && (last ? r.day > last.day : true)) bal += Number(r.amount_usd)
  // Spending after the starting day (a balance read on a day already includes that day's use so far; close enough).
  const spent = (d.days || []).filter(x => x.d > from).reduce((a, x) => a + Number(x.app) + Number(x.agents), 0)
  return { balance: bal - spent, from, basis: last ? 'balance' : 'purchases', old: (Date.now() - Date.parse(from)) > 58 * 864e5 }
}

export default function AiCredits() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [adding, setAdding] = useState(null)
  const load = () => api('ai-credits').then(setD).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  const post = async (route, body) => {
    setBusy(true); setErr(null)
    try { await api(route, { method: 'POST', body }); setAdding(null); await load() } catch (e) { setErr(e.message) }
    setBusy(false)
  }

  const head = (
    <div className="row"><h2>Claude API credits (Anthropic)</h2>
      <a className="btn ghost" href={BILLING} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Claude Console billing</a>
    </div>
  )
  if (!d) return <section className="card">{head}{err ? <p className="note error">{err}</p> : <p className="muted small"><Loader2 size={13} className="spin" /> Loading…</p>}</section>

  const now = new Date()
  const thisKey = today().slice(0, 7)
  const monthTotal = m => Number(m?.app || 0) + Number(m?.agents || 0)
  const thisMonth = d.months.find(m => m.m === thisKey)
  const spentMonth = monthTotal(thisMonth)
  const dom = Number(today().slice(8, 10))
  const dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const projected = dom > 0 ? (spentMonth / dom) * dim : 0
  const last30 = (d.days || []).filter(x => Date.parse(x.d) > Date.now() - 30 * 864e5).reduce((a, x) => a + Number(x.app) + Number(x.agents), 0)
  const perDay = last30 / 30
  const est = estimate(d)
  const runsOut = est && perDay > 0 ? new Date(Date.now() + (est.balance / perDay) * 864e5) : null
  const suggest = Math.max(10, Math.ceil((perDay * 30) / 5) * 5)

  // Last 12 months, oldest first, including empty months.
  const months = []
  for (let i = 11; i >= 0; i--) {
    const t = new Date(now.getFullYear(), now.getMonth() - i, 1)
    const key = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}`
    months.push({ label: t.toLocaleDateString(undefined, { month: 'short' }), value: Math.round(monthTotal(d.months.find(m => m.m === key)) * 100) / 100 })
  }
  const appMonth = Number(thisMonth?.app || 0), agentMonth = Number(thisMonth?.agents || 0)

  return (
    <section className="card">
      {head}
      <p className="muted small">The app’s AI tools (cleaning up and translating lyrics, worship notes, song details, custom slides) and the ops agents call Claude through the Anthropic API. It’s prepaid: you buy credits in the Claude Console, each call spends a little, and when the balance hits $0 the AI tools stop working until you add more.</p>
      {err && <p className="note error">{err}</p>}

      <div className="stats">
        <div className="card stat"><p className="muted small">Estimated balance</p>
          <p className="big" style={{ color: est && est.balance < perDay * 14 ? 'var(--warn)' : undefined }}>{est ? usd(est.balance) : '—'}</p>
          <p className="muted small">{est ? `from your ${est.basis === 'balance' ? 'balance reading' : 'purchases'} on ${day(est.from + 'T12:00:00')}` : 'Log a purchase or balance below'}</p></div>
        <div className="card stat"><p className="muted small">Spent this month</p><p className="big">{usd(spentMonth)}</p>
          <p className="muted small">{usd(appMonth)} app · {usd(agentMonth)} agents</p></div>
        <div className="card stat"><p className="muted small">On pace for this month</p><p className="big">{usd(projected)}</p>
          <p className="muted small">{usd(perDay, 3)} a day over the last 30 days</p></div>
        <div className="card stat"><p className="muted small">Runs out around</p><p className="big">{runsOut ? runsOut.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—'}</p>
          <p className="muted small">{runsOut ? 'at the last 30 days’ pace' : perDay > 0 ? 'needs a balance' : 'no AI use yet'}</p></div>
      </div>

      {est?.old && <p className="note warn">Your last entry is about two months old or more, so this estimate misses some spending. Read the balance off the Console billing page and log it below.</p>}
      {!d.keys.ops && <p className="note warn">The ops agents are off until ANTHROPIC_API_KEY is added to the ops Vercel project; the app’s AI tools use the key on the main site.</p>}

      <h3>Last 12 months</h3>
      <Bars items={months} height={120} />
      <p className="muted small">Limits this month: app AI tools {usd(appMonth)} of {usd(d.appBudget, 0)} (Limits page) · agents {usd(agentMonth)} of {usd(d.agentBudget, 0)} (Email agent page). App costs are estimated from tokens at ${d.priceIn} / ${d.priceOut} per million in / out; agent costs are recorded per call. The Console’s own numbers are the ones you’re billed.</p>

      {d.features.length > 0 && <>
        <h3>This month by feature</h3>
        <table><thead><tr><th>Feature</th><th className="r">Calls</th><th className="r">Cost</th><th className="r">Per call</th></tr></thead>
          <tbody>{d.features.map(f => <tr key={f.name}><td>{FEATURE[f.name] || f.name}</td><td className="r">{f.calls}</td><td className="r">{usd(f.usd, 3)}</td><td className="r muted">{usd(f.usd / Math.max(1, f.calls), 4)}</td></tr>)}</tbody>
        </table>
      </>}

      <div className="row" style={{ marginTop: 16 }}><h3 style={{ margin: 0 }}>Credit log</h3>
        {!adding && <button className="ghost" onClick={() => setAdding({ day: today(), kind: 'purchase', amount_usd: '', note: '' })}><Plus size={14} /> Add entry</button>}
      </div>
      {adding && (
        <div className="planrow" style={{ margin: '10px 0' }}>
          <select value={adding.kind} onChange={e => setAdding(a => ({ ...a, kind: e.target.value }))} aria-label="Kind">
            <option value="purchase">Bought credits</option><option value="balance">Balance from the Console</option>
          </select>
          <input type="date" value={adding.day} onChange={e => setAdding(a => ({ ...a, day: e.target.value }))} aria-label="Date" />
          <input className="mini" type="number" min="0" step="0.01" placeholder="$" value={adding.amount_usd} onChange={e => setAdding(a => ({ ...a, amount_usd: e.target.value }))} aria-label="Amount in dollars" />
          <input className="note-in" placeholder="Note (optional)" value={adding.note} onChange={e => setAdding(a => ({ ...a, note: e.target.value }))} maxLength={200} />
          <button className="ghost" onClick={() => setAdding(null)}>Cancel</button>
          <button className="primary" disabled={busy || adding.amount_usd === ''} onClick={() => post('ai-credit-save', adding)}>{busy && <Loader2 size={14} className="spin" />} Save</button>
        </div>
      )}
      {d.log.length > 0 ? (
        <table><thead><tr><th>Date</th><th>Entry</th><th className="r">Amount</th><th>Note</th><th></th></tr></thead>
          <tbody>{d.log.map(r => (
            <tr key={r.id}><td className="nowrap">{day(r.day + 'T12:00:00')}</td><td>{r.kind === 'purchase' ? 'Bought credits' : 'Balance reading'}</td>
              <td className="r">{usd(r.amount_usd)}</td><td className="muted small">{r.note || ''}</td>
              <td className="r"><button className="ghost icon" onClick={() => window.confirm('Delete this entry?') && post('ai-credit-delete', { id: r.id })} aria-label="Delete entry"><Trash2 size={13} /></button></td></tr>))}</tbody>
        </table>
      ) : !adding && <p className="muted small">No entries yet. Start by reading your current balance off the Console billing page and logging it as “Balance from the Console”.</p>}

      <details className="help">
        <summary>How to add credits</summary>
        <ol className="small">
          <li>Open <a href={BILLING} target="_blank" rel="noreferrer">Claude Console → Settings → Billing</a> in a web browser and sign in with the account that owns the API keys (you need the Admin or Billing role).</li>
          <li>Click <b>Buy credits</b>, enter an amount and confirm. Credits can be used right away.</li>
          <li>Recommended: in <b>Credit balance</b>, click <b>Set up auto-reload</b> so it tops up by itself when the balance gets low. {perDay > 0 ? `At the current pace, reloading when it reaches $5 and bringing it back up to about ${usd(suggest, 0)} covers roughly a month.` : 'Once there’s some use, this page suggests amounts.'}</li>
          <li>Log the purchase (or the new balance) here so the estimate stays right.</li>
        </ol>
        <p className="muted small">This is separate from any Claude app subscription (Pro, Max): a Claude subscription doesn’t pay for API use, and buying API credits doesn’t change your Claude app plan. Credits are bought on the web, not inside the Claude desktop app. The Console emails a receipt for each purchase, and its Usage and Cost pages show Anthropic’s own figures by day and by key.</p>
      </details>
    </section>
  )
}
