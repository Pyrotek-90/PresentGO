import { AlertOctagon, AlertTriangle, Info } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../ops'
import { Bars, Loading, Stat, PLANS, PLAN_LABEL, num, bytes } from '../ui'

const PERIODS = { day: 'Day', month: 'Month', quarter: 'Quarter', year: 'Year' }

// Bucket a day (YYYY-MM-DD) into the chosen period.
const bucket = (d, p) => {
  const [y, m] = d.split('-').map(Number)
  if (p === 'day') return d
  if (p === 'month') return `${y}-${String(m).padStart(2, '0')}`
  if (p === 'quarter') return `${y} Q${Math.ceil(m / 3)}`
  return String(y)
}
// The last n periods, oldest first, so empty ones show as zero.
const lastPeriods = (p) => {
  const out = [], now = new Date()
  const n = { day: 30, month: 12, quarter: 8, year: 5 }[p]
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now)
    if (p === 'day') d.setDate(d.getDate() - i)
    if (p === 'month') d.setMonth(d.getMonth() - i, 1)
    if (p === 'quarter') d.setMonth(d.getMonth() - 3 * i, 1)
    if (p === 'year') d.setFullYear(d.getFullYear() - i, 0, 1)
    out.push(bucket(d.toLocaleDateString('en-CA'), p))
  }
  return [...new Set(out)]
}
const short = (k, p) => (p === 'day' ? new Date(k + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  : p === 'month' ? new Date(k + '-15').toLocaleDateString(undefined, { month: 'short', year: '2-digit' }) : k)

export default function Dashboard() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [period, setPeriod] = useState('month')
  const [alerts, setAlerts] = useState(null)
  const [health, setHealth] = useState(null)
  useEffect(() => {
    api('dashboard').then(setD).catch(e => setErr(e.message))
    api('alerts').then(x => { setAlerts(x.alerts); setHealth({ list: x.health || [], overall: x.overall }) }).catch(() => setAlerts([]))
  }, [])

  const keys = useMemo(() => lastPeriods(period), [period])
  const signups = useMemo(() => {
    if (!d) return []
    const m = {}
    for (const r of d.users_by_day) m[bucket(r.day, period)] = (m[bucket(r.day, period)] || 0) + r.n
    return keys.map(k => ({ label: short(k, period), value: m[k] || 0 }))
  }, [d, period, keys])
  const newTeams = useMemo(() => {
    if (!d) return {}
    const m = {}
    for (const r of d.teams_by_day) { const k = bucket(r.day, period); m[k] = m[k] || {}; m[k][r.plan] = (m[k][r.plan] || 0) + r.n }
    return m
  }, [d, period])
  // Plan changes between nightly snapshots: a team whose plan went up, down, or to Free.
  const changes = useMemo(() => {
    if (!d) return null
    const snaps = d.snapshots.filter(s => s.data?.team_plans)
    const rank = { free: 0, solo: 1, pro: 2, ultimate: 3 }
    const m = {}
    for (let i = 1; i < snaps.length; i++) {
      const a = snaps[i - 1].data.team_plans, b = snaps[i].data.team_plans, k = bucket(snaps[i].day, period)
      m[k] = m[k] || { up: 0, down: 0, cancel: 0 }
      for (const id of Object.keys(b)) {
        if (!(id in a) || a[id] === b[id]) continue
        if (b[id] === 'free') m[k].cancel++
        else if (rank[b[id]] > rank[a[id]]) m[k].up++
        else m[k].down++
      }
    }
    return { m, since: snaps[0]?.day }
  }, [d, period])

  if (err) return <div className="page"><h1>Dashboard</h1><p className="note error">{err}</p></div>
  if (!d) return <div className="page"><h1>Dashboard</h1><Loading /></div>
  const teams = PLANS.reduce((s, p) => s + (d.teams_by_plan[p] || 0), 0)
  return (
    <div className="page">
      <h1>Dashboard</h1>
      {health && (
        <section className={`card health ${health.overall}`}>
          <div className="health-head">
            <span className={`light big ${health.overall}`} aria-hidden="true" />
            <div>
              <h2>{health.overall === 'good' ? 'All systems healthy' : health.overall === 'warn' ? 'Some things need attention' : 'Action needed'}</h2>
              <p className="muted small">{health.list.filter(h => h.level === 'good').length} of {health.list.length} areas green</p>
            </div>
          </div>
          <div className="health-grid">
            {health.list.map(h => (
              <a key={h.id} href={`#${h.page}`} className={`health-tile ${h.level}`}>
                <span className={`light ${h.level}`} aria-label={h.level === 'good' ? 'Green' : h.level === 'warn' ? 'Yellow' : 'Red'} />
                <span><b>{h.label}</b><span className="muted small">{h.summary}</span></span>
              </a>
            ))}
          </div>
        </section>
      )}
      {alerts?.length > 0 && (
        <section className="card alerts">
          <h2>Needs attention</h2>
          {alerts.map((a, i) => (
            <a key={i} href={`#${a.page}`} className={`alert ${a.level}`}>
              {a.level === 'error' ? <AlertOctagon size={16} /> : a.level === 'warn' ? <AlertTriangle size={16} /> : <Info size={16} />}
              <span><b>{a.title}</b>{a.text && <span className="muted small"> {a.text}</span>}</span>
            </a>
          ))}
        </section>
      )}
      <div className="stats">
        <Stat label="Accounts" value={num(d.users_total)} />
        <Stat label="Teams" value={num(teams)} />
        <Stat label="Paying teams" value={num(teams - (d.teams_by_plan.free || 0))} />
        <Stat label="Songs" value={num(d.songs)} />
        <Stat label="Sets" value={num(d.sets)} />
        <Stat label="Storage" value={bytes(d.storage_bytes)} />
      </div>
      <section className="card">
        <h2>By plan</h2>
        <table><thead><tr><th>Plan</th><th className="r">Teams</th><th className="r">People in those teams</th></tr></thead>
          <tbody>{PLANS.map(p => <tr key={p}><td>{PLAN_LABEL[p]}</td><td className="r">{num(d.teams_by_plan[p])}</td><td className="r">{num(d.people_by_plan[p])}</td></tr>)}</tbody>
        </table>
      </section>
      <section className="card">
        <div className="row"><h2>New accounts</h2>
          <div className="seg">{Object.entries(PERIODS).map(([k, v]) => <button key={k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{v}</button>)}</div>
        </div>
        <Bars items={signups} />
      </section>
      <section className="card flush">
        <h2 className="pad">New teams and plan changes, by {PERIODS[period].toLowerCase()}</h2>
        <table>
          <thead><tr><th>{PERIODS[period]}</th>{PLANS.map(p => <th key={p} className="r">New {PLAN_LABEL[p]}</th>)}<th className="r">Upgrades</th><th className="r">Downgrades</th><th className="r">To Free</th></tr></thead>
          <tbody>{[...keys].reverse().map(k => (
            <tr key={k}><td>{short(k, period)}</td>
              {PLANS.map(p => <td key={p} className="r">{num(newTeams[k]?.[p])}</td>)}
              <td className="r">{changes.m[k] ? changes.m[k].up : '—'}</td><td className="r">{changes.m[k] ? changes.m[k].down : '—'}</td><td className="r">{changes.m[k] ? changes.m[k].cancel : '—'}</td>
            </tr>))}</tbody>
        </table>
        <p className="muted small pad">Plan changes come from the nightly snapshot{changes.since ? `, kept since ${changes.since}` : ''}; "—" is a period before then. Paid plans aren't on sale yet, so every team is on the plan it was given.</p>
      </section>
    </div>
  )
}
