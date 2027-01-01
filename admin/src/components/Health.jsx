import { useEffect, useState } from 'react'
import { AlertOctagon, AlertTriangle, Info, Loader2 } from 'lucide-react'
import { api } from '../ops'

// Overall health: one light per area (green, yellow, red) and the list of things needing attention.
export default function Health() {
  const [alerts, setAlerts] = useState(null)
  const [health, setHealth] = useState(null)
  const [err, setErr] = useState(null)
  useEffect(() => {
    api('alerts').then(x => { setAlerts(x.alerts || []); setHealth({ list: x.health || [], overall: x.overall }) }).catch(e => setErr(e.message))
  }, [])
  if (err) return <p className="note error">Couldn’t load the health check: {err}</p>
  if (!health) return <section className="card"><p className="muted small"><Loader2 size={14} className="spin" /> Checking health…</p></section>
  return (
    <>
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
            <span className="alert-body"><b>{a.title}</b>{a.text && <span className="muted small"> {a.text}</span>}
              {a.impact && <span className="small alert-line"><em>Impact</em>{a.impact}</span>}
              {a.fix && <span className="small alert-line"><em>How to fix</em>{a.fix}</span>}
            </span>
          </a>
        ))}
      </section>
    )}
    </>
  )
}
