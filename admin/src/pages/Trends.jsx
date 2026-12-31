import { useEffect, useState } from 'react'
import { api } from '../ops'
import { Bars, Loading, PLAN_LABEL, PLANS, num, bytes } from '../ui'

const AI_LABEL = {
  'cleanup-lyrics': 'Smart Cleanup', 'translate-lyrics': 'AI Translate', 'worship-note': 'Worship Leader Notes',
  'song-details': 'Key / BPM look-up', 'custom-slide/draft': 'Custom Slide',
}
const monthLabel = m => new Date(m + '-15').toLocaleDateString(undefined, { month: 'short', year: '2-digit' })

function lastMonths(n = 12) {
  const out = [], d = new Date(); d.setDate(15)
  for (let i = n - 1; i >= 0; i--) { const x = new Date(d); x.setMonth(d.getMonth() - i); out.push(x.toISOString().slice(0, 7)) }
  return out
}

export default function Trends() {
  const [t, setT] = useState(null)
  const [err, setErr] = useState(null)
  const [plan, setPlan] = useState('all')
  useEffect(() => { api('trends').then(setT).catch(e => setErr(e.message)) }, [])
  if (err) return <div className="page"><h1>Trends</h1><p className="note error">{err}</p></div>
  if (!t) return <div className="page"><h1>Trends</h1><Loading /></div>

  const months = lastMonths()
  const series = rows => months.map(m => ({ label: monthLabel(m), value: rows.filter(r => r.month === m && (plan === 'all' || r.plan === plan)).reduce((a, r) => a + Number(r.n), 0) }))
  const byPlan = PLANS.map(p => t.by_plan.find(x => x.plan === p) || { plan: p, teams: 0, songs: 0, sets: 0, sets_30d: 0, storage_bytes: 0 })
  const ai = t.ai_by_month.filter(r => r.plan === 'pro' || r.plan === 'ultimate')
  const aiRoutes = [...new Set(ai.map(r => r.route))]

  return (
    <div className="page">
      <h1>Trends</h1>
      <section className="card flush">
        <h2 className="pad">By plan</h2>
        <table><thead><tr><th>Plan</th><th className="r">Teams</th><th className="r">Songs</th><th className="r">Songs per team</th><th className="r">Sets</th><th className="r">Sets per team</th><th className="r">Sets, last 30 days</th><th className="r">Storage</th><th className="r">Storage per team</th></tr></thead>
          <tbody>{byPlan.map(p => (
            <tr key={p.plan}><td>{PLAN_LABEL[p.plan]}</td><td className="r">{num(p.teams)}</td><td className="r">{num(p.songs)}</td>
              <td className="r">{p.teams ? (p.songs / p.teams).toFixed(1) : '—'}</td><td className="r">{num(p.sets)}</td>
              <td className="r">{p.teams ? (p.sets / p.teams).toFixed(1) : '—'}</td><td className="r">{num(p.sets_30d)}</td>
              <td className="r">{bytes(p.storage_bytes)}</td><td className="r">{p.teams ? bytes(p.storage_bytes / p.teams) : '—'}</td></tr>))}</tbody>
        </table>
      </section>

      <div className="row"><span className="muted small">Charts below:</span>
        <div className="seg">{['all', ...PLANS].map(p => <button key={p} className={plan === p ? 'on' : ''} onClick={() => setPlan(p)}>{p === 'all' ? 'All plans' : PLAN_LABEL[p]}</button>)}</div>
      </div>
      <section className="card"><h2>Sets created per month</h2><Bars items={series(t.sets_by_month)} /></section>
      <section className="card"><h2>Songs added per month</h2><Bars items={series(t.songs_by_month)} /></section>

      <section className="card flush">
        <h2 className="pad">AI features, Pro and Ultimate</h2>
        <p className="muted small pad">Calls per month, counted from today on. Tokens show what each feature costs to run.</p>
        <table><thead><tr><th>Feature</th>{months.slice(-6).map(m => <th key={m} className="r">{monthLabel(m)}</th>)}<th className="r">Tokens (6 months)</th></tr></thead>
          <tbody>{aiRoutes.length === 0 && <tr><td colSpan={8} className="muted">No AI calls from Pro or Ultimate teams yet.</td></tr>}
            {aiRoutes.map(r => {
              const rows = ai.filter(x => x.route === r)
              const tokens = rows.filter(x => months.slice(-6).includes(x.month)).reduce((a, x) => a + Number(x.tokens_in) + Number(x.tokens_out), 0)
              return <tr key={r}><td>{AI_LABEL[r] || r}</td>{months.slice(-6).map(m => <td key={m} className="r">{num(rows.filter(x => x.month === m).reduce((a, x) => a + Number(x.calls), 0))}</td>)}<td className="r">{num(tokens)}</td></tr>
            })}</tbody>
        </table>
      </section>
    </div>
  )
}
