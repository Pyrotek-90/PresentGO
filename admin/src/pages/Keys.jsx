import { Fragment, useEffect, useState } from 'react'
import { ExternalLink, Pencil, Trash2, Plus, Loader2, ChevronDown, ChevronRight } from 'lucide-react'
import { api } from '../ops'
import { Loading, day } from '../ui'

// The app's keys and secrets: where each lives, what it's for, what breaks without it and when it
// expires. Only names, places and dates are stored here, never the keys themselves.

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
const left = d => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today()}T00:00:00Z`)) / 864e5)
const blank = { service: '', name: '', kind: 'secret', source: '', never_expires: false, used_in: '', purpose: '', if_broken: '', expires_on: '', created_on: '', manage_url: '', replace_steps: '', status: 'active', notes: '' }

function Expiry({ k }) {
  if (k.status === 'retired') return k.expires_on && left(k.expires_on) < 0 ? <span className="pill muted">Expired {day(k.expires_on + 'T12:00:00')}</span> : k.expires_on ? <span className="pill muted">Until {day(k.expires_on + 'T12:00:00')}</span> : <span className="pill muted">Not used</span>
  if (k.status === 'planned') return <span className="pill muted">Not added yet</span>
  if (!k.expires_on) return k.never_expires ? <span className="pill good">Never</span> : <span className="pill muted">No date entered</span>
  const n = left(k.expires_on)
  if (n < 0) return <span className="pill bad">Expired {day(k.expires_on + 'T12:00:00')}</span>
  if (n <= 14) return <span className="pill warn">{n === 0 ? 'Expires today' : `${n} day${n === 1 ? '' : 's'} left`} · {day(k.expires_on + 'T12:00:00')}</span>
  return <span className="pill good">Until {day(k.expires_on + 'T12:00:00')}</span>
}

function Editor({ k, busy, onSave, onCancel }) {
  const [f, setF] = useState({ ...blank, ...Object.fromEntries(Object.entries(k).map(([a, b]) => [a, b ?? ''])), never_expires: !!k.never_expires })
  const set = n => e => setF(x => ({ ...x, [n]: e.target.value }))
  return (
    <section className="card">
      <h2>{k.id ? `Edit ${k.name}` : 'Add a key'}</h2>
      <p className="muted small">Record the key’s name, where it lives and its dates. Never paste the key itself here.</p>
      <div className="form-grid">
        <label><span>Service</span><input value={f.service} onChange={set('service')} placeholder="Anthropic" /></label>
        <label><span>Name where it’s used</span><input value={f.name} onChange={set('name')} placeholder="ANTHROPIC_API_KEY" /></label>
        <label><span>Expires</span><input type="date" value={f.expires_on} disabled={f.never_expires} onChange={set('expires_on')} /></label>
        <label className="check"><input type="checkbox" checked={f.never_expires} onChange={e => setF(x => ({ ...x, never_expires: e.target.checked, expires_on: e.target.checked ? '' : x.expires_on }))} /> <span>Never expires</span></label>
        <label><span>Created</span><input type="date" value={f.created_on} onChange={set('created_on')} /></label>
        <label><span>Status</span><select value={f.status} onChange={set('status')}><option value="active">In use</option><option value="planned">Not added yet</option><option value="retired">Not used</option></select></label>
        <label><span>Type</span><select value={f.kind} onChange={set('kind')}><option value="secret">Secret</option><option value="public">Public (safe to show)</option></select></label>
        <label className="wide"><span>Source (the platform it comes from)</span><input value={f.source} onChange={set('source')} placeholder='Claude Console · key "stafflist"' /></label>
        <label className="wide"><span>Where it’s kept</span><input value={f.used_in} onChange={set('used_in')} placeholder="Vercel: present-go" /></label>
        <label className="wide"><span>What it’s used for</span><textarea rows={2} value={f.purpose} onChange={set('purpose')} /></label>
        <label className="wide"><span>What stops working without it</span><input value={f.if_broken} onChange={set('if_broken')} /></label>
        <label className="wide"><span>Where to manage it (https://…)</span><input value={f.manage_url} onChange={set('manage_url')} /></label>
        <label className="wide"><span>How to replace it</span><textarea rows={4} value={f.replace_steps} onChange={set('replace_steps')} /></label>
        <label className="wide"><span>Notes</span><textarea rows={2} value={f.notes} onChange={set('notes')} /></label>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button className="ghost" onClick={onCancel}>Cancel</button>
        <button className="primary" disabled={busy} onClick={() => onSave(f)}>{busy && <Loader2 size={14} className="spin" />} Save</button>
      </div>
    </section>
  )
}

export default function Keys() {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [edit, setEdit] = useState(null)
  const [open, setOpen] = useState({})
  const [busy, setBusy] = useState(false)
  const load = () => api('keys').then(setD).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  const post = async (route, body) => {
    setBusy(true); setErr(null)
    try { await api(route, { method: 'POST', body }); setEdit(null); await load() } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  if (!d) return <div className="page"><h1>Keys</h1>{err ? <p className="note error">{err}</p> : <Loading />}</div>

  const urgent = d.keys.filter(k => k.status === 'active' && k.expires_on && left(k.expires_on) <= 14)
  const undated = d.keys.filter(k => k.status === 'active' && k.kind === 'secret' && !k.expires_on && /enter (its|the|the new) expiry/i.test(k.notes || ''))
  const groups = [['In use', d.keys.filter(k => k.status === 'active')], ['Not added yet', d.keys.filter(k => k.status === 'planned')], ['Old or not used', d.keys.filter(k => k.status === 'retired')]]

  return (
    <div className="page">
      <div className="row"><h1>Keys</h1>{!edit && <button className="ghost" onClick={() => setEdit({ ...blank })}><Plus size={14} /> Add a key</button>}</div>
      <p className="muted">Every key and secret StaffList uses: where it’s kept, what it’s for, what breaks without it, and when it expires. The keys themselves stay in Vercel and Supabase; this page only keeps names and dates. Owners get an email 14, 3 and 1 days before a key expires.</p>
      {err && <p className="note error">{err}</p>}
      {urgent.map(k => <p key={k.id} className="note error"><b>{k.service} {k.name}</b> {left(k.expires_on) < 0 ? 'has expired' : left(k.expires_on) === 0 ? 'expires today' : `expires in ${left(k.expires_on)} days`}. {k.if_broken} Open it below for the steps to replace it.</p>)}
      {undated.map(k => <p key={k.id} className="note warn"><b>{k.service} {k.name}</b>: {k.notes}</p>)}
      {edit && <Editor k={edit} busy={busy} onCancel={() => setEdit(null)} onSave={key => post('key-save', { key })} />}

      {groups.filter(([, list]) => list.length).map(([title, list]) => (
        <section key={title} className="card flush">
          <h2 className="pad">{title}</h2>
          <div className="tablewrap"><table className="keytable">
            <thead><tr><th>Key</th><th>Source</th><th>Stored in</th><th>Description</th><th>Expires</th><th></th></tr></thead>
            <tbody>{list.map(k => {
              const isOpen = open[k.id]
              return (
                <Fragment key={k.id}>
                  <tr className="keytr" onClick={() => setOpen(o => ({ ...o, [k.id]: !o[k.id] }))} aria-expanded={!!isOpen}>
                    <td><span className="keyname"><b>{k.name}</b><span className="muted small">{k.service}{k.kind === 'public' ? ' · public' : ''}</span></span></td>
                    <td className="small">{k.source || <span className="muted">—</span>}</td>
                    <td className="small">{k.used_in || <span className="muted">—</span>}</td>
                    <td className="small muted">{k.purpose}</td>
                    <td><Expiry k={k} />{k.created_on && <div className="muted small nowrap">made {day(k.created_on + 'T12:00:00')}</div>}</td>
                    <td className="r">{isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</td>
                  </tr>
                  {isOpen && (
                    <tr className="keydetailrow"><td colSpan={6}>
                      <div className="keydetail small">
                        {k.if_broken && <p><b>If it stops working:</b> {k.if_broken}</p>}
                        <p><b>Type:</b> {k.kind === 'public' ? 'Public — safe to be seen in the app' : 'Secret — never share it or put it in the app'}</p>
                        {k.replace_steps && <><p><b>How to replace it</b></p><ol>{k.replace_steps.split('\n').map(x => x.replace(/^\d+\.\s*/, '')).filter(Boolean).map((x, i) => <li key={i}>{x}</li>)}</ol></>}
                        {k.notes && <p className="muted">{k.notes}</p>}
                        <div className="row" style={{ justifyContent: 'flex-start', gap: 8 }}>
                          {k.manage_url && <a className="btn" href={k.manage_url} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Manage in {k.service}</a>}
                          <button className="ghost" onClick={() => setEdit(k)}><Pencil size={13} /> Edit</button>
                          <button className="ghost" onClick={() => window.confirm(`Remove ${k.name} from this list? (The key itself isn't touched.)`) && post('key-delete', { id: k.id })}><Trash2 size={13} /> Remove</button>
                        </div>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              )
            })}</tbody>
          </table></div>
        </section>
      ))}
      <p className="muted small">On the ops project right now: {Object.entries(d.opsHas).map(([n, v]) => `${n} ${v ? '✓' : '—'}`).join(' · ')}</p>
    </div>
  )
}
