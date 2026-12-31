import { useEffect, useState } from 'react'
import { Loader2, Send, Trash2, RefreshCw, Inbox, Settings, CheckCircle2, AlertTriangle, X } from 'lucide-react'
import { api } from '../ops'
import { Loading, PLAN_LABEL, ago } from '../ui'

const STATUS = { new: 'New', drafted: 'Draft ready', replied: 'Replied', closed: 'Closed' }
const when = d => new Date(d).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function Setup({ a, reload }) {
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const [usd, setUsd] = useState(a.budget.budget)
  const run = async (route, body) => {
    setBusy(route); setErr(null)
    try { await api(route, { method: 'POST', body }); await reload() } catch (e) { setErr(e.message) }
    setBusy(null)
  }
  const step = (ok, text) => <li className={ok ? 'done' : ''}>{ok ? <CheckCircle2 size={14} color="var(--good)" /> : <AlertTriangle size={14} color="var(--warn)" />} {text}</li>
  return (
    <section className="card">
      <h2><Settings size={15} /> Setup</h2>
      <ul className="plain setup">
        {step(a.anthropic, <>Anthropic key on the ops project (<code>ANTHROPIC_API_KEY</code>): lets the agents draft.</>)}
        {step(a.inbound, <>Receiving: Resend sends emails that reach your Resend receiving address to this console.{!a.inbound && <> <button className="ghost" disabled={!!busy} onClick={() => run('inbound-setup')}>{busy === 'inbound-setup' && <Loader2 size={13} className="spin" />} Set up receiving</button></>}</>)}
        {step(a.github, <>GitHub token on the ops project (<code>GITHUB_TOKEN</code>): lets approved feature proposals open GitHub issues.</>)}
      </ul>
      <p className="muted small">Then in Google Workspace, add the aliases support@ and feature@ and forward each to its Resend receiving address (support@… and feature@… at your <i>.resend.app</i> domain, shown in Resend → Emails → Receiving). Gmail’s forwarding confirmation email will show up here in the queue.</p>
      <div className="row" style={{ justifyContent: 'flex-start', gap: 8, marginTop: 8 }}>
        <span className="small">AI budget: <b>${a.budget.spent.toFixed(2)}</b> of ${a.budget.budget} used this month.</span>
        <input className="mini" type="number" min="1" value={usd} onChange={e => setUsd(e.target.value)} aria-label="Monthly budget in dollars" />
        <button className="ghost" disabled={!!busy || Number(usd) === a.budget.budget} onClick={() => run('agent-budget', { usd: Number(usd) })}>Save budget</button>
      </div>
      {err && <p className="note error">{err}</p>}
    </section>
  )
}

function Thread({ id, onDone, onClose }) {
  const [t, setT] = useState(null)
  const [err, setErr] = useState(null)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(null)
  const load = async () => {
    try { const d = await api(`thread?id=${id}`); setT(d); setBody(d.drafts.find(x => x.status === 'pending')?.body || '') } catch (e) { setErr(e.message) }
  }
  useEffect(() => { setT(null); load() }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (err) return <section className="card"><p className="note error">{err}</p></section>
  if (!t) return <section className="card"><Loading /></section>
  const draft = t.drafts.find(x => x.status === 'pending')
  const act = async (route, payload, after = load) => {
    setBusy(route); setErr(null)
    try { await api(route, { method: 'POST', body: payload }); await after() } catch (e) { setErr(e.message) }
    setBusy(null)
  }
  const send = () => {
    if (!window.confirm(`Send this reply to ${t.thread.email} from ${t.thread.kind === 'feature' ? 'feature' : 'support'}@stafflist.app?`)) return
    act('draft-send', { threadId: id, draftId: draft?.id, body, edited: draft ? body !== draft.body : true }, async () => { await load(); onDone() })
  }
  const p = t.person
  return (
    <section className="card thread">
      <div className="row">
        <div><h2 style={{ margin: 0 }}>{t.thread.subject || '(no subject)'}</h2>
          <p className="muted small">{t.thread.name ? `${t.thread.name} · ` : ''}{t.thread.email} · {t.thread.kind === 'feature' ? 'Feature request' : 'Support'} · {t.thread.source === 'form' ? 'Support page form' : 'Email'}{t.thread.topic ? ` · ${t.thread.topic}` : ''}</p></div>
        <button className="ghost" onClick={onClose} aria-label="Close"><X size={14} /></button>
      </div>
      <p className="small account">{p
        ? <>Account: joined {ago(p.created_at)}, last signed in {ago(p.last_sign_in_at)} · {(p.teams || []).map(x => `${x.name} (${PLAN_LABEL[x.plan] || x.plan}, ${x.role === 'admin' ? 'admin' : 'member'})`).join(', ') || 'no team'}</>
        : 'No StaffList account uses this address.'}</p>
      <div className="msgs">
        {t.messages.map(m => (
          <div key={m.id} className={`msg ${m.direction}`}>
            <p className="muted small">{m.direction === 'in' ? m.from_email : `StaffList${m.sent_by ? ` (${m.sent_by})` : ''}`} · {when(m.created_at)}</p>
            <div className="body">{m.body}</div>
          </div>
        ))}
      </div>
      {draft?.note && <p className="note warn"><AlertTriangle size={14} /> {draft.note}</p>}
      {t.thread.status !== 'closed' && (
        <>
          <label className="small muted">{draft && draft.body ? 'Drafted reply: edit as you like, then send' : 'Your reply'}</label>
          <textarea className="reply" rows={12} value={body} onChange={e => setBody(e.target.value)} placeholder={t.thread.status === 'new' ? 'The agent will draft a reply within 5 minutes, or write one now.' : 'Write a reply…'} />
          <div className="row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
            <button className="ghost" disabled={!!busy} onClick={() => act('redraft', { threadId: id })}>{busy === 'redraft' ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Draft again</button>
            {draft && <button className="ghost" disabled={!!busy} onClick={() => act('draft-discard', { draftId: draft.id })}><Trash2 size={13} /> Discard draft</button>}
            <button className="ghost" disabled={!!busy} onClick={() => act('thread-status', { threadId: id, status: 'closed' }, async () => { await load(); onDone() })}>Close without reply</button>
            <button className="primary" disabled={!!busy || !body.trim()} onClick={send}>{busy === 'draft-send' ? <Loader2 size={14} className="spin" /> : <Send size={14} />} Send reply</button>
          </div>
        </>
      )}
      {t.thread.status === 'closed' && <button className="ghost" onClick={() => act('thread-status', { threadId: id, status: 'drafted' }, async () => { await load(); onDone() })}>Reopen</button>}
      {err && <p className="note error">{err}</p>}
    </section>
  )
}

export default function EmailAgent() {
  const [a, setA] = useState(null)
  const [inbox, setInbox] = useState(null)
  const [view, setView] = useState('open')
  const [open, setOpen] = useState(null)
  const [err, setErr] = useState(null)
  const loadAgents = () => api('agents').then(setA).catch(e => setErr(e.message))
  const loadInbox = () => api(`inbox?view=${view}`).then(setInbox).catch(e => setErr(e.message))
  useEffect(() => {
    loadAgents()
    const want = Number(sessionStorage.getItem('ops.openThread'))   // from a Feature agent link
    if (want) { sessionStorage.removeItem('ops.openThread'); setView('all'); setOpen(want) }
  }, [])
  useEffect(() => { loadInbox() }, [view]) // eslint-disable-line react-hooks/exhaustive-deps

  if (err && !a) return <div className="page"><h1>Email agent</h1><p className="note error">{err}</p></div>
  if (!a || !inbox) return <div className="page"><h1>Email agent</h1><Loading /></div>
  const ready = a.anthropic && a.inbound

  return (
    <div className="page">
      <div className="row"><h1><Inbox size={20} /> Email agent</h1>
        <button className="ghost" onClick={() => { loadInbox(); loadAgents() }}><RefreshCw size={13} /> Refresh</button></div>
      <p className="muted">Messages to support@ and feature@, and from the Support page forms. Every 5 minutes the agent drafts a reply using the knowledge base and the sender’s account. Nothing is sent until you press Send reply, and every send is in the audit log.</p>
      {(!ready || !a.github) && <Setup a={a} reload={loadAgents} />}
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <div className="seg">{[['open', `Needs you (${inbox.open})`], ['replied', 'Replied'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) =>
          <button key={k} className={view === k ? 'on' : ''} onClick={() => { setView(k); setOpen(null) }}>{l}</button>)}</div>
      </div>
      <div className={open ? 'inbox split' : 'inbox'}>
        <section className="card flush">
          <table><thead><tr><th>From</th><th>Subject</th><th>Status</th><th>Last</th></tr></thead>
            <tbody>{inbox.threads.length === 0 && <tr><td colSpan={4} className="muted">{view === 'open' ? 'Nothing waiting. ' : ''}No messages here.</td></tr>}
              {inbox.threads.map(t => (
                <tr key={t.id} onClick={() => setOpen(t.id)} style={{ cursor: 'pointer', background: open === t.id ? 'rgba(14,116,144,.14)' : undefined }}>
                  <td>{t.name || t.email}<div className="muted small">{t.kind === 'feature' ? 'Feature' : 'Support'}{t.source === 'form' ? ' · form' : ''}</div></td>
                  <td>{t.subject || '(no subject)'}{t.topic && <div className="muted small">{t.topic}</div>}</td>
                  <td><span className={`pill ${t.status}`}>{STATUS[t.status]}</span></td>
                  <td className="muted small nowrap">{ago(t.last_message_at)}</td>
                </tr>))}</tbody></table>
        </section>
        {open && <Thread id={open} onClose={() => setOpen(null)} onDone={loadInbox} />}
      </div>
      {ready && a.github && <Setup a={a} reload={loadAgents} />}
      {a.runs?.length > 0 && (
        <section className="card flush">
          <h2 className="pad">Recent agent runs</h2>
          <table><thead><tr><th>When</th><th>Agent</th><th className="r">Tokens</th><th className="r">Cost</th><th></th></tr></thead>
            <tbody>{a.runs.map((r, i) => <tr key={i}><td>{when(r.at)}</td><td>{r.agent === 'email' ? 'Email' : 'Features'}</td><td className="r">{(r.tokens_in + r.tokens_out).toLocaleString()}</td><td className="r">${Number(r.cost_usd).toFixed(3)}</td><td className="small" style={{ color: r.ok ? 'var(--muted)' : 'var(--error)' }}>{r.ok ? 'OK' : r.detail}</td></tr>)}</tbody></table>
        </section>
      )}
    </div>
  )
}
