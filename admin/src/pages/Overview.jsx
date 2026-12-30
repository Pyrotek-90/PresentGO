import { CheckCircle2 } from 'lucide-react'
import { PAGES } from '../App'

export default function Overview({ me }) {
  const checks = [
    'Signed in with Google as a stafflist.app account (Google 2-Step Verification applies)',
    `On the allow list as ${me.role === 'owner' ? 'Owner' : 'Support'}`,
    `Session started ${new Date(me.signedInAt).toLocaleString()}; ends after 12 hours, or 30 minutes without activity`,
    'This sign-in was recorded in the audit log',
  ]
  const ready = PAGES.filter(p => !p.phase && p.id !== 'overview')
  const phases = [2, 3].map(n => ({ n, pages: PAGES.filter(p => p.phase === n) }))
  return (
    <div className="page">
      <h1>Overview</h1>
      <p className="muted">Phases 0 and 1 are in place: sign-in, the allow list, the audit log, and the pages below. The rest arrive in phases 2 and 3.</p>
      <section className="card"><h2>Ready</h2><ul className="plain">{ready.map(p => <li key={p.id}><a href={`#${p.id}`}><p.icon size={14} /> {p.label}</a></li>)}</ul></section>
      <section className="card">
        <h2>Your access</h2>
        <ul className="checks">{checks.map(c => <li key={c}><CheckCircle2 size={16} /> {c}</li>)}</ul>
      </section>
      <div className="grid3">
        {phases.map(ph => (
          <section key={ph.n} className="card">
            <h2>Phase {ph.n}</h2>
            <ul className="plain">{ph.pages.map(p => <li key={p.id}><a href={`#${p.id}`}><p.icon size={14} /> {p.label}</a></li>)}</ul>
          </section>
        ))}
      </div>
    </div>
  )
}
