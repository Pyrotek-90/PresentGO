import { CheckCircle2 } from 'lucide-react'
import { PAGES, GROUPS } from '../App'

export default function Overview({ me }) {
  const checks = [
    'Signed in with Google as a stafflist.app account (Google 2-Step Verification applies)',
    `On the allow list as ${me.role === 'owner' ? 'Owner' : 'Support'}`,
    `Session started ${new Date(me.signedInAt).toLocaleString()}; ends after 12 hours, or 30 minutes without activity`,
    'This sign-in was recorded in the audit log',
  ]
  return (
    <div className="page">
      <h1>Overview</h1>
      <p className="muted">All phases are in place: sign-in, the allow list, the audit log, reports, payments and the two agents.</p>
      <div className="grid4">
        {GROUPS.map(g => (
          <section key={g} className="card">
            <h2>{g}</h2>
            <ul className="plain">{PAGES.filter(p => p.group === g).map(p => <li key={p.id}><a href={`#${p.id}`} title={p.about}><p.icon size={14} /> {p.label}</a></li>)}</ul>
          </section>
        ))}
      </div>
      <section className="card">
        <h2>Your access</h2>
        <ul className="checks">{checks.map(c => <li key={c}><CheckCircle2 size={16} /> {c}</li>)}</ul>
      </section>
    </div>
  )
}
