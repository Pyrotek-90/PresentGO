import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { api } from '../ops'

const LABELS = { sign_in: 'Signed in', sign_out: 'Signed out', denied: 'Access denied' }

export default function AuditLog() {
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState(null)
  const load = async () => {
    setErr(null)
    try { setRows((await api('audit?limit=200')).rows) } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])
  return (
    <div className="page">
      <div className="row">
        <h1>Audit log</h1>
        <button className="ghost" onClick={() => { setRows(null); load() }}><RefreshCw size={14} /> Refresh</button>
      </div>
      <p className="muted">Every sign-in and action in the ops console, newest first. Entries can't be changed or deleted from here.</p>
      {err && <p className="note error">{err}</p>}
      {!rows && !err && <p className="muted"><Loader2 size={16} className="spin" /> Loading…</p>}
      {rows && (
        <div className="card flush">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>About</th><th>Details</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={5} className="muted">Nothing yet.</td></tr>}
              {rows.map(r => (
                <tr key={r.id}>
                  <td className="nowrap">{new Date(r.at).toLocaleString()}</td>
                  <td>{r.actor_email}</td>
                  <td>{LABELS[r.action] || r.action}</td>
                  <td>{r.target || ''}</td>
                  <td className="muted small">{[r.detail?.reason, r.ip].filter(Boolean).join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
