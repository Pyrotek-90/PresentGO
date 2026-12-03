import { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Plus, Search, Trash2, Mail, Phone, X, Check, Contact, UserPlus, Download, ChevronRight, CheckCircle2, XCircle, MessageSquare, Clock, Send } from 'lucide-react'
import { loadAccountStatus } from '../lib/notifications'
import MessageTeamDialog from '../components/team/MessageTeamDialog'
import TeamDetails from '../components/team/TeamDetails'
import WhosServing from '../components/team/WhosServing'
import RequestsMessages from '../components/team/RequestsMessages'
import { postInvites, mailJoinInvite, inviteSummary } from '../lib/invites'
import { supabase } from '../lib/supabase'
import { useAuth } from '../contexts/AuthContext'
import { useChurch } from '../contexts/ChurchContext'
import { useUpgrade, locked } from '../contexts/UpgradeContext'
import Layout from '../components/Layout'
import SwipeToDelete from '../components/common/SwipeToDelete'
import { posLabel, sortPositions, ensureStandardPositions } from '../lib/positions'
import { formatPhone, formatPhoneTyping } from '../lib/phone'
import { parseVCards, saveVCard, canPickContacts, pickContact } from '../lib/vcard'
// Name · positions · email · phone · account — one column each so gaps are easy to spot.
// Phone: stacked. Tablet and up: one column each (name, positions, email, phone, status).
const ROW_COLS = 'md:grid-cols-[minmax(6.5rem,1fr)_minmax(5.5rem,1fr)_minmax(8rem,1.6fr)_8.5rem_4rem_1rem] lg:grid-cols-[minmax(7rem,10rem)_minmax(6rem,1fr)_minmax(9rem,14rem)_9.5rem_5rem_1rem]'
const EMPTY = { id: null, name: '', email: '', phone: '', position_ids: [], invite: true }

// Has this person joined the team? (needs the team-invites database update)
const JOIN = {
  accepted:    { label: 'Joined',      cls: 'text-green-400', Icon: CheckCircle2, tip: 'Joined the team. They get set requests and see their sets in StaffList.' },
  invited:     { label: 'Invited',     cls: 'text-amber-300', Icon: Clock,        tip: 'Invitation to join sent; waiting for their answer.' },
  declined:    { label: 'Declined',    cls: 'text-red-400',   Icon: XCircle,      tip: 'Declined the invitation to join.' },
  not_invited: { label: 'Not invited', cls: 'text-[#6f6f6f]', Icon: null,         tip: 'Not invited to join yet. Open them to send the invitation.' },
}
const joinOf = m => JOIN[m.join_status] ? m.join_status : 'not_invited'

export default function Team() {
  const { user } = useAuth()
  const { scope, legacy, church, unitLabel } = useChurch()
  const teamName = church?.name || 'the team'
  // Free plan: the roster can be viewed but not changed; adding, inviting and messaging are Pro.
  const { pro, requirePro } = useUpgrade()
  const readOnly = !pro
  const [inviteNote, setInviteNote] = useState(null)   // { ok, text }
  const [inviting, setInviting] = useState(false)
  const [members, setMembers] = useState([])
  const [positions, setPositions] = useState([])
  const [loading, setLoading] = useState(true)
  const [messaging, setMessaging] = useState(false)
  const [accounts, setAccounts] = useState(null)   // { memberId: has StaffList account }
  const [loadError, setLoadError] = useState(null)
  const [query, setQuery] = useState('')
  const [filterPos, setFilterPos] = useState('')
  const [form, setForm] = useState(null) // member being added/edited
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [importNote, setImportNote] = useState(null)
  const [contactHelp, setContactHelp] = useState(false)
  const [newPos, setNewPos] = useState(null)
  const [swipedId, setSwipedId] = useState(null)   // member row swiped open on a phone
  const [teamOpen, setTeamOpen] = useState(() => { try { return localStorage.getItem('stafflist.manageTeamOpen') !== '0' } catch { return true } })
  const toggleTeam = () => setTeamOpen(o => { try { localStorage.setItem('stafflist.manageTeamOpen', o ? '0' : '1') } catch { /* ignore */ } return !o })

  useEffect(() => {
    if (!swipedId) return
    const close = e => { if (!e.target.closest('[data-swiped-row]')) setSwipedId(null) }
    document.addEventListener('touchstart', close, { passive: true })
    return () => document.removeEventListener('touchstart', close)
  }, [swipedId])
  const removeNow = async m => {
    setSwipedId(null)
    await supabase.from('team_members').delete().eq('id', m.id)
    setMembers(prev => prev.filter(x => x.id !== m.id))
  }   // text of a position being added from the form, or null   // shown where the browser can't open the contact list
  const vcfInput = useRef(null)
  const formRef = useRef(null)
  const formKey = form ? form.id || 'new' : null
  // Opening a member from further down the list: bring the edit form into view.
  useEffect(() => { loadAccountStatus().then(setAccounts).catch(() => {}) }, [members])
  useEffect(() => { if (formKey) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [formKey])

  useEffect(() => {
    Promise.all([
      scope.church(supabase.from('team_members').select('*')).order('name'),
      scope.church(supabase.from('positions').select('*')).order('created_at'),
    ]).then(async ([m, p]) => {
      if (m.error || p.error) setLoadError('Team features are not set up yet. Run the latest Supabase migration.')
      setMembers(m.data || [])
      const list = p.error ? [] : await ensureStandardPositions(supabase, user, p.data || [], scope)
      setPositions(sortPositions(list))
    }).catch(() => setLoadError('Could not load team data.')).finally(() => setLoading(false))
  }, [user.id, scope.churchId])   // eslint-disable-line react-hooks/exhaustive-deps

  const joinMode = !legacy && members.some(m => 'join_status' in m)

  // Invitation to join the team (email; or the mail app until automatic email is set up).
  // `fresh`: rows just saved, which aren't in `members` yet
  const sendTeamInvites = async (ids, fresh = []) => {
    const pool = [...fresh, ...members.filter(m => !fresh.some(f => f.id === m.id))]
    const list = pool.filter(m => ids.includes(m.id) && m.email)
    if (!list.length) return
    setInviting(true); setInviteNote(null)
    try {
      const { status, ok, out } = await postInvites({ members: list.map(m => m.id) })
      const now = new Date().toISOString()
      const mark = idList => setMembers(prev => prev.map(m => (idList.includes(m.id) && m.join_status !== 'accepted' ? { ...m, join_status: 'invited', join_invited_at: now } : m)))
      if (status === 402) { setInviteNote({ ok: false, text: 'Inviting people is part of Pro. Upgrade your team in Settings → Subscription Plans.' }); return }
      if (status === 501) {
        const m = list[0]
        if (!m.join_token) { setInviteNote({ ok: false, text: 'Run the team-invites database update first (see setup notes).' }); return }
        mailJoinInvite(m, teamName)
        await supabase.from('team_members').update({ join_status: 'invited', join_invited_at: now }).eq('id', m.id).neq('join_status', 'accepted')
        mark([m.id])
        setInviteNote({ ok: true, text: `Opened an invitation to ${m.name} in your mail app.${list.length > 1 ? ` Tap again for the next person (${list.length - 1} left).` : ''}` })
        return
      }
      if (status === 409) { setInviteNote({ ok: false, text: 'Run the team-invites database update first (see setup notes).' }); return }
      if (!ok) { setInviteNote({ ok: false, text: 'Could not send the invitations. Please try again.' }); return }
      mark(out.teamInvites || [])
      setInviteNote({ ok: !out.failed?.length, text: inviteSummary(out) })
    } catch {
      setInviteNote({ ok: false, text: 'Could not send the invitations. Check your connection and try again.' })
    } finally { setInviting(false) }
  }
  const toInvite = joinMode ? members.filter(m => m.email && joinOf(m) === 'not_invited') : []

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    return members
      .filter(m => !q || m.name.toLowerCase().includes(q) || (m.email || '').toLowerCase().includes(q))
      .filter(m => !filterPos || m.position_ids?.includes(filterPos))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  }, [members, query, filterPos])

  // "+ Add" bubble: creates a new position and selects it for this person.
  const addPosition = async () => {
    const name = (newPos || '').trim()
    if (!name) { setNewPos(null); return }
    const existing = positions.find(p => p.name.toLowerCase() === name.toLowerCase())
    if (existing) {
      setForm(f => (f.position_ids.includes(existing.id) ? f : { ...f, position_ids: [...f.position_ids, existing.id] }))
      setNewPos(null); return
    }
    const { data, error } = await supabase.from('positions').insert(scope.owned({ name, category: 'Other', level: null })).select().single()
    if (error) { setError('Could not add that position.'); return }
    setPositions(prev => sortPositions([...prev, data]))
    setForm(f => ({ ...f, position_ids: [...f.position_ids, data.id] }))
    setNewPos(null)
  }

  const togglePos = id => setForm(f => ({
    ...f, position_ids: f.position_ids.includes(id) ? f.position_ids.filter(x => x !== id) : [...f.position_ids, id],
  }))

  const save = async () => {
    if (!form.name.trim()) return
    setSaving(true); setError(null)
    const payload = { name: form.name.trim(), email: form.email.trim() || null, phone: formatPhone(form.phone) || null, position_ids: form.position_ids }
    const { data, error } = form.id
      ? await supabase.from('team_members').update(payload).eq('id', form.id).select().single()
      : await supabase.from('team_members').insert(scope.owned(payload)).select().single()
    setSaving(false)
    if (error) { setError('Could not save. Make sure the latest Supabase migration has been run.'); return }
    setMembers(prev => form.id ? prev.map(m => m.id === data.id ? data : m) : [...prev, data])
    const invite = !legacy && form.invite && data.email && data.join_status && !['accepted', 'invited'].includes(data.join_status)
    setForm(null)
    if (invite) sendTeamInvites([data.id], [data])
  }

  // Fills the form from a phone contact: the contact picker where the browser has one
  // (Android), otherwise a contact card (.vcf) file — e.g. iPhone: Contacts > Share Contact > Save to Files.
  const fillFromContact = c => {
    if (!c) return
    setForm(f => ({ ...f, name: c.name || f.name, email: c.email || f.email, phone: c.phone ? formatPhone(c.phone) : f.phone }))
    setImportNote(null); setContactHelp(false)
  }
  const importContact = async () => {
    setImportNote(null)
    if (canPickContacts()) {
      try { fillFromContact(await pickContact()); return } catch { /* picker closed or failed: show the other options */ }
    }
    setContactHelp(v => !v)
  }
  const isApple = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document
  const onVcf = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const [c] = parseVCards(await file.text())
    if (c) fillFromContact(c)
    else setImportNote("That file doesn't contain a contact card.")
  }
  const memberNote = m => {
    const names = positions.filter(p => m.position_ids?.includes(p.id)).map(p => p.name)
    return names.length ? `Worship team: ${names.join(', ')}` : 'Worship team'
  }



  return (
    <Layout>
      <div className="max-w-4xl mx-auto p-4 md:p-6 space-y-3">
        <TeamDetails />
        <section className="rounded-xl border border-border bg-card overflow-hidden">
          <div className={`flex items-center justify-between gap-3 px-3 py-2 ${teamOpen ? 'border-b border-border' : ''}`}>
            <button onClick={toggleTeam} aria-expanded={teamOpen} className="flex items-center gap-2 min-w-0 text-left">
              <ChevronDown size={16} className={`text-muted transition-transform shrink-0 ${teamOpen ? '' : '-rotate-90'}`} />
              <h1 className="font-semibold whitespace-nowrap">Manage Team</h1>
              <span className="text-xs text-muted">{members.length}</span>
            </button>
            <div className="flex items-center gap-2">
              {(toInvite.length > 0 || (readOnly && !legacy)) && (
                <button onClick={() => requirePro('Inviting people to your team') && (setTeamOpen(true), sendTeamInvites(toInvite.map(m => m.id)))} disabled={inviting}
                  title={readOnly ? 'Invite (Pro)' : `Email an invitation to join ${teamName} to everyone not invited yet`} aria-label="Invite to join"
                  className={`flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg border border-accent/50 text-accent-light text-sm font-medium hover:bg-accent/10 disabled:opacity-40 ${locked(pro)}`}>
                  <Send size={14} /> <span className="hidden sm:inline">{inviting ? 'Sending…' : 'Invite to join'}</span>{toInvite.length > 0 && <span className="sm:ml-0">{`(${toInvite.length})`}</span>}
                </button>
              )}
              <button onClick={() => requirePro('Message Team') && setMessaging(true)} disabled={pro && !members.length} title={readOnly ? 'Message Team (Pro)' : undefined}
                aria-label="Message Team" className={`flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg border border-accent/50 text-accent-light text-sm font-medium hover:bg-accent/10 disabled:opacity-40 ${locked(pro)}`}>
                <MessageSquare size={14} /> <span className="hidden sm:inline">Message Team</span>
              </button>
              <button onClick={() => { if (!requirePro('Adding team members')) return; setTeamOpen(true); setForm({ ...EMPTY }); setError(null) }} title={readOnly ? 'Add Member (Pro)' : undefined}
                aria-label="Add Member" className={`btn-primary flex items-center gap-1.5 !py-1 !px-2.5 sm:!px-3 text-sm whitespace-nowrap ${locked(pro)}`}>
                <UserPlus size={14} /> <span className="hidden sm:inline">Add Member</span>
              </button>
            </div>
          </div>

          {teamOpen && <>
          {loadError && <p className="px-3 py-2 text-red-400 text-xs">{loadError}</p>}
          {inviteNote && <p className={`px-3 py-2 text-xs border-b border-border ${inviteNote.ok ? 'text-green-400' : 'text-amber-300'}`}>{inviteNote.text}</p>}

          {form && (
            <div ref={formRef} className="px-4 py-4 border-b border-border space-y-4 bg-[#161616] scroll-mt-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold">{readOnly ? 'Team member' : form.id ? 'Edit team member' : 'Add team member'}</h2>
                <div className="flex items-center gap-1">
                  {form.id && (
                    <button type="button" onClick={() => saveVCard({ ...form, note: memberNote(form) })}
                      className="btn-ghost flex items-center gap-1.5 !py-1 !px-2.5 text-xs" title="Save this person to your phone's contacts">
                      <Download size={13} /> Save to Contacts
                    </button>
                  )}
                  {!readOnly && <button type="button" onClick={importContact}
                    className="btn-ghost flex items-center gap-1.5 !py-1 !px-2.5 text-xs" title="Fill in from a phone contact">
                    <Contact size={13} /> Import from Contacts
                  </button>}
                  <input ref={vcfInput} type="file" accept=".vcf,text/vcard,text/x-vcard" className="hidden" onChange={onVcf} />
                </div>
              </div>
              {importNote && <p className="text-xs text-amber-300">{importNote}</p>}
              {contactHelp && (
                <div className="rounded-lg border border-border bg-card p-3 space-y-2 text-xs text-muted">
                  <p className="text-primary font-medium">This browser can't open your contacts list yet.</p>
                  {isApple ? (
                    <p><span className="text-primary">To pick straight from Contacts:</span> open the iPhone <b>Settings</b> app → <b>Apps</b> → <b>Safari</b> → <b>Advanced</b> → <b>Feature Flags</b> and turn on <b>Contact Picker API</b>. Then reopen StaffList and tap Import from Contacts again.</p>
                  ) : (
                    <p>Picking straight from contacts works in Chrome on Android.</p>
                  )}
                  <p><span className="text-primary">Or use a contact card:</span> in Contacts open the person → <b>Share Contact</b> → <b>Save to Files</b>, then choose it here.</p>
                  <div className="flex gap-2 pt-1">
                    <button type="button" onClick={() => vcfInput.current?.click()} className="btn-ghost !py-1 !px-2.5 text-xs border border-border">Choose contact card…</button>
                    <button type="button" onClick={() => setContactHelp(false)} className="btn-ghost !py-1 !px-2.5 text-xs">Close</button>
                  </div>
                </div>
              )}

              <fieldset disabled={readOnly} className="space-y-4 min-w-0">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_10rem] gap-3">
                <label className="sm:col-span-2 block">
                  <span className="label !mb-1">Name</span>
                  <input className="input !h-10" placeholder="Full name" autoFocus value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
                </label>
                <label className="block">
                  <span className="label !mb-1">Email</span>
                  <input className="input !h-10" type="email" placeholder="name@example.com" value={form.email}
                    onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
                </label>
                <label className="block">
                  <span className="label !mb-1">Phone</span>
                  <input className="input !h-10" type="tel" inputMode="tel" placeholder="555.555.5555" value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: formatPhoneTyping(e.target.value) }))}
                    onBlur={() => setForm(f => ({ ...f, phone: formatPhone(f.phone) }))} />
                </label>
              </div>

              <div>
                <span className="label !mb-1.5">Positions</span>
                {(
                  <div className="flex flex-wrap gap-1">
                    {positions.map(p => {
                      const on = form.position_ids.includes(p.id)
                      return (
                        <button key={p.id} type="button" onClick={() => togglePos(p.id)} aria-pressed={on}
                          className={`flex items-center gap-1 px-2.5 h-7 rounded-full border text-xs font-medium transition-colors ${
                            on ? 'border-accent bg-accent/20 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5] hover:border-accent/40'
                          }`}>
                          {on && <Check size={12} />}{posLabel(p)}
                        </button>
                      )
                    })}
                    {newPos === null ? (
                      <button type="button" onClick={() => setNewPos('')}
                        className="flex items-center gap-1 px-2.5 h-7 rounded-full border border-dashed border-accent/50 text-xs font-medium text-accent-light hover:bg-accent/10 transition-colors">
                        <Plus size={12} /> Add
                      </button>
                    ) : (
                      <span className="flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-full border border-accent bg-accent/10">
                        <input autoFocus className="bg-transparent outline-none text-xs w-28 text-primary placeholder:text-muted" placeholder="New position"
                          value={newPos} onChange={e => setNewPos(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addPosition() } if (e.key === 'Escape') setNewPos(null) }}
                          onBlur={() => { if (!newPos.trim()) setNewPos(null) }} />
                        <button type="button" onMouseDown={e => e.preventDefault()} onClick={addPosition} disabled={!newPos.trim()}
                          className="w-5 h-5 rounded-full flex items-center justify-center text-accent-light hover:bg-accent/20 disabled:opacity-40" aria-label="Add position"><Check size={12} /></button>
                      </span>
                    )}
                  </div>
                )}
              </div>

              </fieldset>

              {!legacy && !readOnly && form.email.trim() && (() => {
                const cur = form.id ? members.find(m => m.id === form.id) : null
                const st = cur ? joinOf(cur) : 'not_invited'
                const first = form.name.trim().split(/\s+/)[0] || 'them'
                if (st === 'accepted') return <p className="text-xs text-green-400 flex items-center gap-1.5"><CheckCircle2 size={14} /> {first} has joined {teamName}.</p>
                if (st === 'invited' && cur) return (
                  <p className="text-xs text-amber-300 flex flex-wrap items-center gap-1.5"><Clock size={14} /> Invitation to join sent{cur.join_invited_at ? ` ${new Date(cur.join_invited_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}; waiting for {first}.
                    <button type="button" onClick={() => sendTeamInvites([cur.id])} disabled={inviting} className="text-accent-light underline disabled:opacity-40">Send again</button></p>
                )
                return (
                  <label className="flex items-start gap-2 text-sm cursor-pointer">
                    <input type="checkbox" className="mt-0.5 accent-[#1a8aa8]" checked={form.invite} onChange={e => setForm(f => ({ ...f, invite: e.target.checked }))} />
                    <span>Email {first} an invitation to join <b>{teamName}</b>{st === 'declined' ? ' again' : ''}
                      <span className="block text-xs text-muted">The invitation carries your {unitLabel.toLowerCase()} details. Once they join, they get set requests and see their sets, charts and lyrics.</span></span>
                  </label>
                )
              })()}
              {error && <p className="text-red-400 text-xs">{error}</p>}
              {readOnly ? (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button onClick={() => setForm(null)} className="btn-ghost text-sm border border-border rounded-lg !px-4">Close</button>
                  <button type="button" onClick={() => requirePro('Changing your team')} className="text-xs text-muted hover:text-primary underline">Editing your team is part of Pro</button>
                </div>
              ) : <div className="flex items-center gap-2 pt-1">
                <button onClick={save} disabled={saving || !form.name.trim()} className="btn-primary !py-2 !px-5 text-sm whitespace-nowrap">{saving ? 'Saving…' : form.id ? 'Update' : 'Save'}</button>
                <button onClick={() => { setForm(null); setImportNote(null); setContactHelp(false); setNewPos(null); setDeleting(null) }} className="btn-ghost text-sm">Cancel</button>
                {form.id && (
                  <button onClick={async () => {
                    if (deleting !== form.id) { setDeleting(form.id); return }
                    await removeNow({ id: form.id }); setDeleting(null); setForm(null)
                  }} aria-label={deleting === form.id ? 'Tap again to delete this member' : 'Delete member'}
                    title={deleting === form.id ? 'Tap again to delete' : 'Delete member'}
                    className={`ml-auto w-9 h-9 flex items-center justify-center rounded-lg border transition-colors ${deleting === form.id ? 'bg-red-700 border-red-700 text-white' : 'border-border text-muted hover:text-red-400 hover:border-red-400/50'}`}>
                    <Trash2 size={16} />
                  </button>
                )}
              </div>}
            </div>
          )}

          <div className="px-3 py-2 border-b border-border flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[10rem]">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input className="input !pl-9 !h-8 text-sm" placeholder="Search name or email…" value={query} onChange={e => setQuery(e.target.value)} />
            </div>
            <select className="input !h-8 !py-0 !px-2 text-sm !w-auto max-w-[14rem]" value={filterPos} onChange={e => setFilterPos(e.target.value)}>
              <option value="">All positions</option>
              {positions.map(p => <option key={p.id} value={p.id}>{posLabel(p)}</option>)}
            </select>
            {filterPos && <button onClick={() => setFilterPos('')} className="text-xs text-muted hover:text-[#f5f5f5] flex items-center gap-0.5"><X size={10} /> Clear</button>}
          </div>

          <div className="px-2 py-1">
            {loading ? (
              <div className="flex justify-center py-8"><div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin" /></div>
            ) : filtered.length === 0 ? (
              <p className="text-muted text-sm text-center py-8">{members.length === 0 ? 'No team members yet. Add your first one.' : 'No members match your search.'}</p>
            ) : (
              <ul>
                <li className={`hidden md:grid ${ROW_COLS} gap-x-3 px-2 pb-1 text-[10px] uppercase tracking-wide text-muted border-b border-border/60`} aria-hidden="true">
                  <span>Name</span><span>Positions</span><span>Email</span><span>Phone</span><span className="text-center">{joinMode ? 'Joined' : 'StaffList'}</span><span />
                </li>
                {filtered.map(m => {
                  const mine = positions.filter(p => m.position_ids?.includes(p.id))
                  return (
                    <SwipeToDelete key={m.id} open={swipedId === m.id} onOpenChange={o => setSwipedId(o ? m.id : null)}
                      onDelete={() => removeNow(m)} label={`Delete ${m.name}`} disabled={readOnly}
                      className="hover:bg-[#1a1a1a] group">
                      <button type="button" onClick={() => { setForm({ id: m.id, name: m.name, email: m.email || '', phone: formatPhone(m.phone) || '', position_ids: m.position_ids || [], invite: joinOf(m) === 'not_invited' || joinOf(m) === 'declined' }); setError(null); setDeleting(null) }}
                        className={`w-full grid items-center gap-x-3 gap-y-1 px-2 py-2 text-left grid-cols-[1fr_1rem] ${ROW_COLS}`} aria-label={`Edit ${m.name}`}>
                        <span className="col-start-1 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1 md:contents">
                          <span className="text-sm font-medium truncate max-w-full">{m.name}</span>
                          {/* Phone: the status icon sits right after the name */}
                          {joinMode && (() => { const j = JOIN[joinOf(m)]; return j.Icon && <j.Icon size={16} className={`md:hidden shrink-0 ${j.cls}`} aria-label={j.label} /> })()}
                          {!joinMode && m.email && accounts && (accounts[m.id]
                            ? <CheckCircle2 size={16} className="md:hidden shrink-0 text-green-400" aria-label="Has a StaffList account" />
                            : <XCircle size={16} className="md:hidden shrink-0 text-[#5f5f5f]" aria-label="No StaffList account yet" />)}
                          <span className="flex flex-wrap gap-0.5">
                            {mine.map(p => <span key={p.id} className="text-[10px] px-1.5 py-0.5 rounded-full border border-border text-muted">{posLabel(p)}</span>)}
                          </span>
                        </span>
                        <span className="col-start-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs md:contents">
                          {m.email
                            ? <span className="flex items-center gap-1 min-w-0 text-muted"><Mail size={11} className="shrink-0" /><span className="truncate">{m.email}</span></span>
                            : <span className="text-amber-300/80">No email</span>}
                          {m.phone
                            ? <span className="flex items-center gap-1 text-muted whitespace-nowrap"><Phone size={11} className="shrink-0" />{formatPhone(m.phone)}</span>
                            : <span className="text-amber-300/80">No phone</span>}
                          {/* Tablet and up: its own column */}
                          {joinMode ? (() => {
                            const j = JOIN[joinOf(m)]
                            return !m.email && joinOf(m) !== 'accepted'
                              ? <span className="hidden md:block text-center text-[#5f5f5f]" title="Add an email to invite them to the team">—</span>
                              : <span className={`hidden md:flex items-center justify-center ${j.cls}`} title={`${j.tip}${accounts?.[m.id] ? ' Has a StaffList account.' : ''}`} aria-label={j.label}>
                                  {j.Icon ? <j.Icon size={18} /> : <span className="text-[10px] leading-tight text-center">Not invited</span>}
                                </span>
                          })()
                          : !m.email ? <span className="hidden md:block text-center text-[#5f5f5f]" title="Add an email to match a StaffList account">—</span>
                            : !accounts ? <span className="hidden md:block" />
                            : accounts[m.id]
                              ? <span className="hidden md:flex items-center justify-center text-green-400" title="Has a StaffList account. Serving requests appear in their app." aria-label="Has a StaffList account"><CheckCircle2 size={18} /></span>
                              : <span className="hidden md:flex items-center justify-center text-[#5f5f5f]" title="No StaffList account with this email yet. They get the email invite; once they sign up with this email, waiting requests appear in their app." aria-label="No StaffList account yet"><XCircle size={18} /></span>}
                        </span>
                        <ChevronRight size={14} className="text-muted group-hover:text-[#f5f5f5] shrink-0 col-start-2 row-start-1 row-span-3 md:row-span-1 md:row-start-auto md:col-start-auto" />
                      </button>
                    </SwipeToDelete>
                  )
                })}
              </ul>
            )}
          </div>
          </>}
        </section>
        {!loading && !readOnly && members.length > 0 && <RequestsMessages refreshKey={messaging ? 0 : 1} />}
        {!loading && positions.length > 0 && <WhosServing members={members} setMembers={setMembers} positions={positions} />}
      </div>
      {messaging && <MessageTeamDialog scope={scope} members={members} positions={positions} accounts={accounts} onClose={() => setMessaging(false)} />}
    </Layout>
  )
}
