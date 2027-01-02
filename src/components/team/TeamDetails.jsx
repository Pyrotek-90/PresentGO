import { useEffect, useState } from 'react'
import { ChevronDown, Info, Check, Palette, NotebookPen, Pencil } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { useChurch } from '../../contexts/ChurchContext'
import { formatPhone, formatPhoneTyping } from '../../lib/phone'
import { TEAM_COLORS, dotStyle } from '../../lib/teamColors'

// church_name is shown as Organization. (Rehearsals now live on each set.)
const FIELDS = ['church_name', 'contact_name', 'contact_email', 'contact_phone', 'welcome']
const KEY = 'stafflist.teamDetailsOpen'

// Team page → Team Details: for this team, the details every invitation email carries
// (organization, contact, a welcome note; Admins also rename the team), this person's calendar
// color for its sets, and whether members see Worship Leader notes. Then a section for each
// other team this person is on, with its color (and the notes switch where they're an Admin).

function ColorRow({ c }) {
  const { teamColor, setTeamColor } = useChurch()
  const color = teamColor(c.id)
  return (
    <div className="flex items-start gap-3">
      <Palette size={16} className="text-accent-light shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-primary">Calendar color</p>
        <p className="text-xs text-muted">{c.name}'s sets show in this color on your Sets calendar and list and in its calendar subscription. Only you see your colors.</p>
        <div className="flex flex-wrap gap-2 mt-2" role="radiogroup" aria-label={`Calendar color for ${c.name}`}>
          {TEAM_COLORS.map(h => (
            <button key={h} type="button" role="radio" aria-checked={h === color} onClick={() => setTeamColor(c.id, h)}
              aria-label={`Use this color${h === color ? ' (current)' : ''}`}
              className="w-8 h-8 rounded-full flex items-center justify-center ring-1 ring-white/10 hover:ring-white/60" style={dotStyle(h)}>
              {h === color && <Check size={15} className="text-black/70" />}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function NotesRow({ c }) {
  const { setTeamDetails } = useChurch()
  const [err, setErr] = useState(null)
  if (c.role !== 'admin') return null
  const membersSee = !c.details?.hide_leader_notes
  const toggle = async () => {
    setErr(null)
    try { await setTeamDetails(c.id, { hide_leader_notes: membersSee }) } catch { setErr("Couldn't save. Try again.") }
  }
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex items-start gap-3 min-w-0">
        <NotebookPen size={16} className="text-accent-light shrink-0 mt-0.5" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-primary">Members see Worship Leader notes</p>
          <p className="text-xs text-muted">Song notes in the Song Viewer and the set's Worship Leader Notes, for everyone added to a set. When off, only Admins and Leaders see them.
            {err && <span className="text-red-400"> {err}</span>}</p>
        </div>
      </div>
      <button onClick={toggle} aria-label="Members see Worship Leader notes" aria-pressed={membersSee}
        className={`relative w-12 h-6 rounded-full transition-colors duration-200 shrink-0 ${membersSee ? 'bg-accent' : 'bg-stone-400'}`}>
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${membersSee ? 'translate-x-6' : 'translate-x-0'}`} />
      </button>
    </div>
  )
}

// Color and notes for one team (used for this team and each of the others).
export function TeamPrefs({ c }) {
  return (
    <div className="space-y-4">
      <ColorRow c={c} />
      <NotesRow c={c} />
    </div>
  )
}
export default function TeamDetails() {
  const { user } = useAuth()
  const { legacy, church, churches, isAdmin, unitLabel, refresh } = useChurch()
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(KEY) === '1' } catch { return false } })
  const [name, setName] = useState('')
  const [d, setD] = useState({})
  const [saved, setSaved] = useState(null)   // last saved { name, d }
  const [state, setState] = useState(null)   // null | 'saving' | 'saved' | 'error'
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (legacy || !church) return
    supabase.from('churches').select('name, details').eq('id', church.id).single().then(({ data }) => {
      if (!data) return
      const det = Object.fromEntries(FIELDS.map(k => [k, data.details?.[k] || '']))
      setName(data.name); setD(det); setSaved({ name: data.name, d: det })
      // A brand-new team opens its details so they get filled in.
      if (!FIELDS.some(k => det[k])) setOpen(true)
    })
  }, [legacy, church?.id])   // eslint-disable-line react-hooks/exhaustive-deps

  if (legacy || !church || !saved) return null
  const toggle = () => setOpen(o => { try { localStorage.setItem(KEY, o ? '0' : '1') } catch { /* ignore */ } return !o })
  const dirty = name !== saved.name || FIELDS.some(k => (d[k] || '') !== (saved.d[k] || ''))
  const set = k => e => { setD(x => ({ ...x, [k]: e.target.value })); setState(null) }
  // Example text only guides the first entry; once details are saved the empty boxes stay empty.
  const hasSaved = state === 'saved' || FIELDS.some(k => saved.d[k])
  const savedOnce = FIELDS.some(k => saved.d[k])
  const hint = t => (hasSaved ? undefined : t)
  const me = user?.user_metadata?.full_name || user?.email?.split('@')[0] || ''

  const save = async () => {
    setState('saving')
    const details = { ...d, contact_phone: formatPhone(d.contact_phone || '') }
    const { data, error } = await supabase.rpc('save_team_details', { p_church: church.id, p_name: name.trim(), p_details: details })
    if (error || !data) { setState('error'); return }
    setD(details); setSaved({ name: isAdmin ? name.trim() : saved.name, d: details }); setState('saved'); setEditing(false)
    if (isAdmin && name.trim() !== saved.name) refresh()
  }

  const summary = ([d.church_name, d.contact_name].filter(Boolean).join(' · ') || 'Add your organization and contact for invitation emails')

  const label = unitLabel.toLowerCase()

  return (
    <>
    <section className="rounded-xl border border-border bg-card overflow-hidden">
      <button onClick={toggle} aria-expanded={open} className="w-full flex items-center gap-2 px-3 py-2 text-left">
        <ChevronDown size={16} className={`text-muted transition-transform shrink-0 ${open ? '' : '-rotate-90'}`} />
        <span className="font-semibold whitespace-nowrap">My {unitLabel}</span>
        <span className="text-xs text-muted truncate">{summary}</span>
      </button>
      {open && (
        <div className="px-4 pb-4 pt-1 border-t border-border space-y-3">
          <p className="text-xs text-muted flex items-start gap-1.5 pt-2"><Info size={13} className="shrink-0 mt-0.5" /> These details go in every invitation email: the invitation to join the {label}, and each set request.</p>
          {savedOnce && !editing ? (
            <>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
                {[['Organization', saved.d.church_name], [`${unitLabel} name`, saved.name],
                  ['Contact', [saved.d.contact_name, saved.d.contact_phone, saved.d.contact_email].filter(Boolean).join(' · ')],
                  ['Welcome message', saved.d.welcome]].map(([k, v]) => (
                  <div key={k} className={k === 'Welcome message' ? 'sm:col-span-2' : ''}>
                    <dt className="text-xs text-muted">{k}</dt>
                    <dd className={`whitespace-pre-line ${v ? 'text-primary' : 'text-muted'}`}>{v || '—'}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex items-center gap-3">
                <button onClick={() => { setEditing(true); setState(null) }} className="btn-secondary !py-1.5 !px-3 text-sm flex items-center gap-1.5"><Pencil size={13} /> Edit details</button>
                {state === 'saved' && <span className="text-xs text-green-400">Saved</span>}
              </div>
            </>
          ) : (<>
          {/* Organization · Team name, then the contact on one line, then the welcome note */}
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-3">
            <label className="block sm:col-span-3">
              <span className="label !mb-1">Organization</span>
              <input className="input !h-10" value={d.church_name} onChange={set('church_name')} placeholder={hint("Grace Community Church")} />
            </label>
            <label className="block sm:col-span-3">
              <span className="label !mb-1">{unitLabel} name</span>
              <input className="input !h-10" value={name} onChange={e => { setName(e.target.value); setState(null) }} disabled={!isAdmin}
                placeholder={hint("Grace Worship Team")} title={isAdmin ? undefined : 'Only Admins can rename the team'} />
            </label>
            <label className="block sm:col-span-2">
              <span className="label !mb-1">Contact name</span>
              <input className="input !h-10" value={d.contact_name} onChange={set('contact_name')} placeholder={hint(me)} />
            </label>
            <label className="block sm:col-span-2">
              <span className="label !mb-1">Contact phone</span>
              <input className="input !h-10" type="tel" inputMode="tel" value={d.contact_phone} placeholder={hint("555.555.5555")}
                onChange={e => { setD(x => ({ ...x, contact_phone: formatPhoneTyping(e.target.value) })); setState(null) }}
                onBlur={() => setD(x => ({ ...x, contact_phone: formatPhone(x.contact_phone || '') }))} />
            </label>
            <label className="block sm:col-span-2">
              <span className="label !mb-1">Contact email</span>
              <input className="input !h-10" type="email" value={d.contact_email} onChange={set('contact_email')} placeholder={hint(user?.email || '')} title="Replies to invitation emails go here" />
            </label>
            <label className="block sm:col-span-6">
              <span className="label !mb-1">Welcome message</span>
              <textarea className="input !h-auto py-2 min-h-[3.5rem]" rows={2} value={d.welcome} onChange={set('welcome')} maxLength={1000}
                placeholder={hint("Glad you're joining us! We prepare with StaffList: your sets, charts and lyrics will be waiting for you.")} />
            </label>
          </div>
          <div className="flex items-center gap-3">
            <button onClick={save} disabled={!dirty || state === 'saving'} className="btn-primary !py-2 !px-5 text-sm">{state === 'saving' ? 'Saving…' : 'Save details'}</button>
            {state === 'saved' && !dirty && <span className="text-xs text-green-400">Saved</span>}
            {savedOnce && <button onClick={() => { setName(saved.name); setD(saved.d); setEditing(false); setState(null) }} className="btn-secondary !py-2 !px-4 text-sm">Cancel</button>}
            {state === 'error' && <span className="text-xs text-red-400">Could not save. Please try again.</span>}
          </div>
          </>)}
          <div className="border-t border-border pt-4">
            <TeamPrefs c={churches.find(x => x.id === church.id) || church} />
          </div>
        </div>
      )}
    </section>
    {/* Each other team you've joined: its own pane, with just your color for its sets */}
    {churches.filter(x => x.id !== church.id).map(x => (
      <section key={x.id} className="rounded-xl border border-border bg-card px-4 py-3 space-y-3">
        <p className="font-semibold text-primary">{x.name}</p>
        <ColorRow c={x} />
      </section>
    ))}
    </>
  )
}
