import { useEffect, useState } from 'react'
import { RefreshCw, Loader2 } from 'lucide-react'
import { api } from '../ops'
import { Loading } from '../ui'

export default function Status() {
  const [s, setS] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = (method = 'GET') => api('status', { method }).then(setS).catch(e => setErr(e.message))
  useEffect(() => { load(); const t = setInterval(() => load(), 60000); return () => clearInterval(t) }, [])
  const checkNow = async () => { setBusy(true); await load('POST'); setBusy(false) }

  if (err) return <div className="page"><h1>Status</h1><p className="note error">{err}</p></div>
  if (!s) return <div className="page"><h1>Status</h1><Loading /></div>
  const state = Object.fromEntries(s.state.map(x => [x.service, x]))
  const last = s.checks.length ? s.checks[s.checks.length - 1].at : null
  return (
    <div className="page">
      <div className="row">
        <h1>Status</h1>
        <button className="ghost" onClick={checkNow} disabled={busy}>{busy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} Check now</button>
      </div>
      <p className="muted">Checked every 5 minutes. A service that fails two checks in a row emails you, and again when it's back.{last ? ` Last check ${new Date(last).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : ' No checks yet.'}</p>
      <div className="card flush">
        <table>
          <thead><tr><th>Service</th><th>Now</th><th className="r">Up, 24 hours</th><th className="r">Last time</th><th>Last 24 hours</th></tr></thead>
          <tbody>{s.services.map(svc => {
            const rows = s.checks.filter(c => c.service === svc.id)
            const up = rows.filter(c => c.ok).length
            const lastRow = rows[rows.length - 1]
            const st = state[svc.id]
            const ok = st ? st.ok : lastRow?.ok
            return (
              <tr key={svc.id}>
                <td>{svc.label}</td>
                <td>{ok == null ? <span className="muted">—</span> : <span className={`dot ${ok ? 'good' : 'bad'}`}>{ok ? 'Up' : 'Down'}</span>}
                  {lastRow?.detail && <p className="muted small">{lastRow.detail}</p>}</td>
                <td className="r">{rows.length ? `${((up / rows.length) * 100).toFixed(up === rows.length ? 0 : 1)}%` : '—'}</td>
                <td className="r">{lastRow ? `${lastRow.ms} ms` : '—'}</td>
                <td><div className="spark" role="img" aria-label={`${up} of ${rows.length} checks up`}>{rows.slice(-96).map((c, i) => <i key={i} className={c.ok ? 'good' : 'bad'} title={`${new Date(c.at).toLocaleTimeString()}: ${c.ok ? 'up' : c.detail || 'down'}`} />)}</div></td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
      <p className="muted small">The checks are started by the database's scheduler. If the database itself is down, the checks stop too; a free outside monitor (such as UptimeRobot) watching stafflist.app covers that case.</p>
    </div>
  )
}
