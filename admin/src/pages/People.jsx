import { useState } from 'react'
import { Search, Loader2 } from 'lucide-react'
import { api } from '../ops'
import { PLAN_LABEL, num, bytes, day, ago } from '../ui'

export default function People() {
  const [q, setQ] = useState('')
  const [people, setPeople] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const search = async e => {
    e.preventDefault()
    if (q.trim().length < 2) return
    setBusy(true); setErr(null)
    try { setPeople((await api('people', { method: 'POST', body: { q } })).people) } catch (e2) { setErr(e2.message) }
    setBusy(false)
  }
  return (
    <div className="page">
      <h1>People</h1>
      <form onSubmit={search} className="search">
        <Search size={16} />
        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Email or name" aria-label="Email or name" />
        <button className="primary" disabled={busy || q.trim().length < 2}>{busy ? <Loader2 size={15} className="spin" /> : 'Look up'}</button>
      </form>
      <p className="muted small">Each look-up is recorded in the audit log. Plan changes, refunds and cancellations arrive with payments in phase 2.</p>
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
            <table><thead><tr><th>Team</th><th>Plan</th><th>Role</th><th className="r">Songs</th><th className="r">Sets</th><th className="r">People</th><th className="r">Storage</th><th>Last set</th></tr></thead>
              <tbody>{p.teams.map(t => <tr key={t.id}><td>{t.name}</td><td>{PLAN_LABEL[t.plan] || t.plan}</td><td>{t.role === 'admin' ? 'Admin' : 'Member'}</td><td className="r">{num(t.songs)}</td><td className="r">{num(t.sets)}</td><td className="r">{t.people}</td><td className="r">{bytes(t.storage_bytes)}</td><td>{ago(t.last_set)}</td></tr>)}</tbody>
            </table>
          ) : <p className="muted">Not in a team yet.</p>}
        </section>
      ))}
    </div>
  )
}
