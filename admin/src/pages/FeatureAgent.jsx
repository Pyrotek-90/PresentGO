import { useEffect, useState } from 'react'
import { Loader2, Play, ExternalLink, RefreshCw } from 'lucide-react'
import { api } from '../ops'
import { Loading, day } from '../ui'

const STATUS = { open: 'Open', approved: 'Approved', declined: 'Declined', done: 'Built' }

export default function FeatureAgent() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [busy, setBusy] = useState(null)
  const [view, setView] = useState('open')
  const [open, setOpen] = useState(null)
  const load = () => api('features').then(setD).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  const act = async (key, route, body, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(key); setErr(null)
    try { const out = await api(route, { method: 'POST', body }); await load(); if (out.github_url) window.open(out.github_url, '_blank', 'noopener') } catch (e) { setErr(e.message) }
    setBusy(null)
  }
  if (!d && !err) return <div className="page"><h1>Feature agent</h1><Loading /></div>
  const groups = (d?.groups || []).filter(g => view === 'all' || g.status === view)

  return (
    <div className="page">
      <div className="row"><h1>Feature agent</h1>
        <button className="ghost" disabled={!!busy} onClick={() => act('run', 'feature-run')}>{busy === 'run' ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Group new requests now</button></div>
      <p className="muted">Each night the agent groups new feature requests (feature@ emails and the Support page form) by theme, counts how many people asked, and proposes a solution with a rough size. Approving opens a GitHub issue with the counts, summary and proposal (no names, emails or message text); bring it to Claude Code to build. {d?.waiting ? `${d.waiting} new request${d.waiting === 1 ? '' : 's'} waiting to be grouped.` : ''}</p>
      {err && <p className="note error">{err}</p>}
      <div className="seg" style={{ alignSelf: 'flex-start' }}>{[['open', 'Open'], ['approved', 'Approved'], ['done', 'Built'], ['declined', 'Declined'], ['all', 'All']].map(([k, l]) =>
        <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}</button>)}</div>
      {groups.length === 0 && <p className="muted">No {view === 'all' ? '' : STATUS[view]?.toLowerCase()} feature groups yet.</p>}
      {groups.map(g => {
        const reqs = (d.threads || []).filter(t => t.feature_group_id === g.id)
        return (
          <section key={g.id} className="card feature">
            <div className="row">
              <div><h2 style={{ margin: 0 }}>{g.title} <span className="count">{g.request_count} {g.request_count === 1 ? 'request' : 'requests'}</span></h2>
                <p className="muted small">{STATUS[g.status]}{g.effort ? ` · size ${g.effort}` : ''} · updated {day(g.updated_at)}{g.decided_by ? ` · ${g.status} by ${g.decided_by}` : ''}</p></div>
              {g.github_url && <a className="link small" href={g.github_url} target="_blank" rel="noreferrer">GitHub issue <ExternalLink size={12} /></a>}
            </div>
            {g.summary && <p>{g.summary}</p>}
            {g.proposal && <div className="proposal"><p className="muted small">Proposal</p><p>{g.proposal}</p></div>}
            <button className="linkish small" onClick={() => setOpen(open === g.id ? null : g.id)}>{open === g.id ? 'Hide' : 'Show'} the requests</button>
            {open === g.id && <ul className="reqs">{reqs.map(r => <li key={r.id}><a href="#email" onClick={() => sessionStorage.setItem('ops.openThread', r.id)}>{r.subject || '(no subject)'}</a> <span className="muted small">{day(r.created_at)}{r.source === 'form' ? ' · form' : ''}</span></li>)}</ul>}
            <div className="row" style={{ justifyContent: 'flex-start', gap: 6 }}>
              {g.status === 'open' && <>
                <button className="primary" disabled={!!busy} onClick={() => act(`a${g.id}`, 'feature-decide', { id: g.id, action: 'approve' }, `Approve "${g.title}" and open a GitHub issue for it?`)}>{busy === `a${g.id}` && <Loader2 size={13} className="spin" />} Approve</button>
                <button className="ghost" disabled={!!busy} onClick={() => act(`r${g.id}`, 'feature-repropose', { id: g.id })}>{busy === `r${g.id}` ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} New proposal</button>
                <button className="ghost" disabled={!!busy} onClick={() => act(`d${g.id}`, 'feature-decide', { id: g.id, action: 'decline' })}>Decline</button>
              </>}
              {g.status === 'approved' && <button className="ghost" disabled={!!busy} onClick={() => act(`b${g.id}`, 'feature-decide', { id: g.id, action: 'done' })}>Mark built</button>}
              {g.status !== 'open' && <button className="ghost" disabled={!!busy} onClick={() => act(`o${g.id}`, 'feature-decide', { id: g.id, action: 'reopen' })}>Reopen</button>}
            </div>
          </section>
        )
      })}
    </div>
  )
}
