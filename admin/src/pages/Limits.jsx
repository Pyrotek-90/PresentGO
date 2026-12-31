import { useEffect, useState } from 'react'
import { Loader2, Pencil } from 'lucide-react'
import { api } from '../ops'
import { Loading } from '../ui'

const FIELDS = [
  ['db_mb', 'Database size limit', 'MB', 'Supabase Free 500 MB · Pro 8,192 MB'],
  ['storage_gb', 'File storage limit', 'GB', 'Supabase Free 1 GB · Pro 100 GB'],
  ['mau', 'Monthly active users', 'people', 'Supabase Free 50,000 · Pro 100,000'],
  ['emails_day', 'Emails a day', 'emails', 'Resend Free 100 · Pro has no daily limit (enter a large number)'],
  ['emails_month', 'Emails a month', 'emails', 'Resend Free 3,000 · Pro 50,000'],
  ['ai_budget_usd', 'AI budget a month', 'USD', 'What you want the app’s AI tools to cost at most'],
  ['ai_price_in', 'AI price, input', '$ / million tokens', 'From your Anthropic pricing page'],
  ['ai_price_out', 'AI price, output', '$ / million tokens', 'From your Anthropic pricing page'],
  ['yt_units_day', 'YouTube quota a day', 'units', 'Default 10,000; a search uses 100'],
]
const fmt = (n, unit) => unit === 'USD' ? `$${n.toFixed(2)}` : n >= 100 ? Math.round(n).toLocaleString() : n.toFixed(n < 10 ? 2 : 1)

export default function Limits() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [edit, setEdit] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api('limits').then(setD).catch(e => setErr(e.message)) }, [])
  const save = async () => {
    setBusy(true)
    try { setD(await api('limits', { method: 'POST', body: { limits: edit } })); setEdit(null) } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  if (err) return <div className="page"><h1>Limits</h1><p className="note error">{err}</p></div>
  if (!d) return <div className="page"><h1>Limits</h1><Loading /></div>
  return (
    <div className="page">
      <div className="row"><h1>Limits</h1>
        {!edit && <button className="ghost" onClick={() => setEdit({ ...d.limits })}><Pencil size={14} /> Change limits</button>}</div>
      <p className="muted">Each service’s use against its plan limit. A daily check emails you at 80% and again at 95%. Emails, AI and YouTube are counted by the StaffList API from today on.</p>
      <section className="card flush">
        <table><thead><tr><th>Service</th><th className="r">Used</th><th className="r">Limit</th><th style={{ width: '32%' }}>Share</th><th>Period</th></tr></thead>
          <tbody>{d.rows.map(r => {
            const p = Math.min(1, r.pct), tone = r.pct >= 0.95 ? 'var(--error)' : r.pct >= 0.8 ? 'var(--warn)' : 'var(--accent)'
            return (
              <tr key={r.id}>
                <td>{r.label}{r.note && <div className="muted small">{r.note}</div>}</td>
                <td className="r nowrap">{fmt(r.used, r.unit)} {r.unit !== 'USD' && <span className="muted small">{r.unit}</span>}</td>
                <td className="r nowrap">{fmt(r.limit, r.unit)}</td>
                <td><div className="meter"><i style={{ width: `${p * 100}%`, background: tone }} /></div><span className="small" style={{ color: tone === 'var(--accent)' ? 'var(--muted)' : tone }}>{Math.round(r.pct * 100)}%</span></td>
                <td className="muted small nowrap">{r.period}</td>
              </tr>)
          })}</tbody>
        </table>
      </section>
      {edit && (
        <section className="card">
          <h2>Change limits</h2>
          <div className="form-grid">
            {FIELDS.map(([k, label, unit, hint]) => (
              <label key={k}><span>{label} <em className="muted small">({unit})</em></span>
                <input type="number" min="0" step="any" value={edit[k]} onChange={e => setEdit(x => ({ ...x, [k]: e.target.value }))} />
                <span className="muted small">{hint}</span></label>
            ))}
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
            <button className="ghost" onClick={() => setEdit(null)}>Cancel</button>
            <button className="primary" onClick={save} disabled={busy}>{busy && <Loader2 size={14} className="spin" />} Save limits</button>
          </div>
        </section>
      )}
      <p className="muted small">Not shown: Google sign-in has no usage limit for StaffList’s size. When you move Supabase or Resend to a paid plan, change the limits here so the warnings stay right.</p>
    </div>
  )
}
