import { useEffect, useState } from 'react'
import { Plus, Loader2 } from 'lucide-react'
import { api } from '../ops'
import { Loading, day } from '../ui'

const KIND = { delete: 'Delete account and data', export: 'Copy of their data', correct: 'Correct their data', other: 'Other' }

export default function Privacy() {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState(null)
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(false)
  const load = () => api('usage').then(u => setRows(u.privacy)).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  const save = async body => {
    setBusy(true); setErr(null)
    try { await api('privacy', { method: 'POST', body }); setForm(null); await load() } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  if (!rows && !err) return <div className="page"><h1>Privacy requests</h1><Loading /></div>
  const open = (rows || []).filter(r => r.status === 'open')
  const late = open.filter(r => Date.parse(r.due_at) < Date.now())

  return (
    <div className="page">
      <div className="row"><h1>Privacy requests</h1>
        {!form && <button className="ghost" onClick={() => setForm({ email: '', kind: 'delete', via: 'email', notes: '' })}><Plus size={14} /> Log a request</button>}</div>
      <p className="muted">Requests to delete, copy or correct someone’s data. The Privacy Policy promises an answer within 30 days. {open.length} open{late.length ? `, ${late.length} past due` : ''}.</p>
      {err && <p className="note error">{err}</p>}
      {form && (
        <section className="card">
          <div className="form-grid">
            <label><span>Their email</span><input value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></label>
            <label><span>Request</span><select value={form.kind} onChange={e => setForm(f => ({ ...f, kind: e.target.value }))}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label><span>Received by</span><select value={form.via} onChange={e => setForm(f => ({ ...f, via: e.target.value }))}><option value="email">Email</option><option value="contact form">Contact form</option><option value="in app">In the app (Delete Account)</option><option value="other">Other</option></select></label>
            <label className="wide"><span>Notes</span><textarea rows={2} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} /></label>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="ghost" onClick={() => setForm(null)}>Cancel</button>
            <button className="primary" disabled={busy} onClick={() => save(form)}>{busy && <Loader2 size={14} className="spin" />} Save</button>
          </div>
        </section>
      )}
      <section className="card flush">
        <table><thead><tr><th>Received</th><th>Email</th><th>Request</th><th>Due</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows?.length === 0 && <tr><td colSpan={6} className="muted">No privacy requests yet.</td></tr>}
            {rows?.map(r => {
              const pastDue = r.status === 'open' && Date.parse(r.due_at) < Date.now()
              return (
                <tr key={r.id}>
                  <td>{day(r.created_at)}<div className="muted small">{r.received_via}</div></td>
                  <td>{r.email}{r.notes && <div className="muted small">{r.notes}</div>}</td>
                  <td>{KIND[r.kind]}</td>
                  <td style={{ color: pastDue ? 'var(--error)' : undefined }}>{day(r.due_at)}{pastDue && <div className="small">past due</div>}</td>
                  <td>{r.status === 'open' ? 'Open' : r.status === 'done' ? `Done ${day(r.done_at)}` : 'Declined'}</td>
                  <td className="r nowrap">{r.status === 'open'
                    ? <><button className="ghost" disabled={busy} onClick={() => save({ id: r.id, status: 'done' })}>Mark done</button> <button className="ghost" disabled={busy} onClick={() => save({ id: r.id, status: 'declined' })}>Decline</button></>
                    : <button className="ghost" disabled={busy} onClick={() => save({ id: r.id, status: 'open' })}>Reopen</button>}</td>
                </tr>)
            })}</tbody>
        </table>
      </section>
    </div>
  )
}
