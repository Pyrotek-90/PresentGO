import { useEffect, useState } from 'react'
import { Play, Loader2, CheckCircle2, XCircle } from 'lucide-react'
import { api } from '../ops'
import { Loading } from '../ui'

const when = d => new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

export default function Tests() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(null)
  useEffect(() => { api('tests').then(setD).catch(e => setErr(e.message)) }, [])
  const run = async () => {
    setBusy(true); setErr(null)
    try { const r = await api('tests', { method: 'POST' }); setD(r); setOpen(r.runs[0]?.id) } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  if (!d && !err) return <div className="page"><h1>Tests</h1><Loading /></div>
  const last = d?.runs?.[0]
  const shown = d?.runs?.find(r => r.id === open) || last
  const groups = shown ? [...new Set(shown.results.map(r => r.group))] : []

  return (
    <div className="page">
      <div className="row"><h1>Tests</h1>
        <button className="primary" onClick={run} disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <Play size={15} />} Run all checks</button></div>
      <p className="muted">{d?.tests?.length || 0} smoke checks of the website, the API, sign-in, data privacy and the services StaffList relies on. They change no data and cost nothing; a run takes about 10 seconds.</p>
      {err && <p className="note error">{err}</p>}
      {shown && (
        <section className="card flush">
          <h2 className="pad">{shown === last ? 'Latest run' : 'Run'}: {when(shown.at)} · <span style={{ color: shown.failed ? 'var(--error)' : 'var(--good)' }}>{shown.passed} passed{shown.failed ? `, ${shown.failed} failed` : ''}</span></h2>
          <table><tbody>{groups.map(g => [
            <tr key={g}><th colSpan={3}>{g}</th></tr>,
            ...shown.results.filter(r => r.group === g).map(r => (
              <tr key={r.id}>
                <td style={{ width: 28 }}>{r.ok ? <CheckCircle2 size={16} color="var(--good)" /> : <XCircle size={16} color="var(--error)" />}</td>
                <td>{r.label}{r.detail && <div className="small" style={{ color: r.ok ? 'var(--muted)' : 'var(--error)' }}>{r.detail}</div>}</td>
                <td className="r muted small">{r.ms} ms</td>
              </tr>)),
          ])}</tbody></table>
        </section>
      )}
      {d?.runs?.length > 0 && (
        <section className="card flush">
          <h2 className="pad">History</h2>
          <table><thead><tr><th>When</th><th>By</th><th className="r">Passed</th><th className="r">Failed</th></tr></thead>
            <tbody>{d.runs.map(r => (
              <tr key={r.id} onClick={() => setOpen(r.id)} style={{ cursor: 'pointer', background: shown?.id === r.id ? 'rgba(14,116,144,.12)' : undefined }}>
                <td>{when(r.at)}</td><td className="muted">{r.by_email}</td><td className="r">{r.passed}</td>
                <td className="r" style={{ color: r.failed ? 'var(--error)' : undefined }}>{r.failed}</td></tr>))}</tbody></table>
        </section>
      )}
      {d && !d.runs?.length && <p className="muted">No runs yet. Press Run all checks.</p>}
    </div>
  )
}
