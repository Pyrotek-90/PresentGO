import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, Clock, BellRing, CalendarClock, UserPlus, MessagesSquare, X } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useChurch } from '../../contexts/ChurchContext'
import { postInvites, inviteSummary } from '../../lib/invites'
import { todayISO } from '../../lib/sets'

const OPEN_KEY = 'stafflist.requestsOpen'

const dateLabel = d => d ? new Date(d + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : ''

function ago(iso) {
  if (!iso) return ''
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (s < 60) return 'just now'
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute')
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour')
  return rtf.format(-Math.round(s / 86400), 'day')
}

const KIND = {
  request: { icon: CalendarClock, label: 'Service request' },
  invite: { icon: UserPlus, label: 'Invitation' },
  message: { icon: MessagesSquare, label: 'Message' },
}

// Team page: "Requests & Messages" — service requests still waiting for an answer, and the history of
// what the team's leaders sent (messages, service requests and invitations). Same as the app's pane.
export default function RequestsMessages({ refreshKey = 0 }) {
  const { scope } = useChurch()
  const churchId = scope.churchId
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(OPEN_KEY) !== '0' } catch { return true } })
  const toggle = () => setOpen(o => { try { localStorage.setItem(OPEN_KEY, o ? '0' : '1') } catch { /* ignore */ } return !o })
  const [tab, setTab] = useState('pending')
  const [sets, setSets] = useState({})
  const [pending, setPending] = useState([])
  const [history, setHistory] = useState([])
  const [historyMissing, setHistoryMissing] = useState(false)
  const [opened, setOpened] = useState(null)
  const [note, setNote] = useState(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    if (!churchId) return
    const { data: setRows } = await supabase.from('sets').select('id, name, service_date, service_time')
      .eq('church_id', churchId).gte('service_date', todayISO()).order('service_date').limit(60)
    const byId = Object.fromEntries((setRows || []).map(s => [s.id, s]))
    setSets(byId)
    if (setRows?.length) {
      const { data } = await supabase.from('set_assignments')
        .select('id, status, invited_at, set_id, member:team_members(name), position:positions(name)')
        .in('set_id', setRows.map(s => s.id)).eq('status', 'invited')
      setPending(data || [])
    } else setPending([])
    const { data: hist, error } = await supabase.from('team_outbox')
      .select('id, kind, title, body, sender_name, recipients, set_id, created_at')
      .eq('church_id', churchId).order('created_at', { ascending: false }).limit(50)
    setHistoryMissing(!!error)
    setHistory(hist || [])
  }, [churchId])

  useEffect(() => { load() }, [load, refreshKey])

  const groups = useMemo(() => {
    const by = {}
    for (const r of pending) (by[r.set_id] ||= []).push(r)
    return Object.entries(by)
      .map(([id, rows]) => ({ set: sets[id], rows: rows.sort((a, b) => (a.member?.name || '').localeCompare(b.member?.name || '')) }))
      .sort((a, b) => (a.set?.service_date || '9999').localeCompare(b.set?.service_date || '9999'))
  }, [pending, sets])

  const resend = async ids => {
    if (!ids.length) return
    setBusy(true); setNote(null)
    try {
      const { status, out } = await postInvites({ ids })
      setNote(status === 402 ? 'Service requests are part of Pro.' : status >= 400 ? "Couldn't send. Please try again." : inviteSummary(out))
      await load()
    } catch { setNote("Couldn't send. Please try again.") } finally { setBusy(false) }
  }

  if (!churchId) return null

  return (
    <section className="rounded-xl border border-border bg-card overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2">
        <button onClick={toggle} aria-expanded={open} className="flex items-center gap-2 min-w-0 flex-1 text-left">
          <ChevronDown size={16} className={`text-muted transition-transform shrink-0 ${open ? '' : '-rotate-90'}`} />
          <h2 className="font-semibold whitespace-nowrap">Requests &amp; Messages</h2>
          {pending.length > 0 && <span className="text-xs text-amber-300 truncate">{pending.length} pending</span>}
        </button>
        {open && (
          <div className="inline-flex rounded-lg border border-border p-0.5 text-xs shrink-0" role="tablist">
            {[['pending', `Pending${pending.length ? ` (${pending.length})` : ''}`], ['history', 'History']].map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`px-3 py-1 rounded-md ${tab === k ? 'bg-accent/25 text-accent-light font-semibold' : 'text-muted hover:text-primary'}`}>{label}</button>
            ))}
          </div>
        )}
      </div>
      {open && (
        <div className="border-t border-border p-3 space-y-3">
          {note && <p className="text-xs text-muted">{note}</p>}

          {tab === 'pending' ? (
            groups.length === 0 ? (
              <p className="text-sm text-muted">No service requests are waiting for an answer.</p>
            ) : (
              <div className="space-y-3">
                {groups.map(g => (
                  <div key={g.set?.id || 'x'}>
                    <p className="text-sm font-semibold">{g.set?.name || 'Set'} <span className="text-xs text-muted font-normal">· {dateLabel(g.set?.service_date)}</span></p>
                    <ul className="mt-1 divide-y divide-border/50">
                      {g.rows.map(r => (
                        <li key={r.id} className="flex items-center gap-2 py-1.5 pl-2 text-sm">
                          <Clock size={13} className="text-amber-300 shrink-0" />
                          <span className="min-w-0 flex-1 truncate">{r.member?.name || 'Someone'} <span className="text-xs text-muted">· {r.position?.name || 'Team member'}</span></span>
                          {r.invited_at && <span className="text-[11px] text-muted hidden sm:inline">Asked {ago(r.invited_at)}</span>}
                          <button disabled={busy} onClick={() => resend([r.id])} className="text-xs text-accent-light hover:underline disabled:opacity-50">Resend</button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                <button disabled={busy} onClick={() => resend(pending.map(r => r.id))}
                  className="flex items-center gap-1.5 px-3 h-7 rounded-full border border-accent/70 bg-accent/20 text-xs font-semibold text-accent-light hover:bg-accent/30 disabled:opacity-50">
                  <BellRing size={13} /> Remind everyone who hasn't answered
                </button>
              </div>
            )
          ) : historyMissing ? (
            <p className="text-sm text-muted">Message history needs the latest database update.</p>
          ) : history.length === 0 ? (
            <p className="text-sm text-muted">Messages, service requests and invitations you send will be listed here.</p>
          ) : (
            <ul className="divide-y divide-border/50">
              {history.map(h => {
                const Icon = (KIND[h.kind] || KIND.message).icon
                const names = (h.recipients || []).map(r => r.name).filter(Boolean)
                const to = names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3}`
                return (
                  <li key={h.id}>
                    <button onClick={() => setOpened(h)} className="w-full flex items-start gap-2.5 py-2 text-left hover:bg-white/5 rounded">
                      <Icon size={15} className="text-accent-light mt-0.5 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium truncate">{h.title}</span>
                        {h.body && <span className="block text-xs text-muted line-clamp-2 whitespace-pre-line">{h.body}</span>}
                        <span className="block text-[11px] text-muted/80 truncate">{to && `To ${to} · `}{ago(h.created_at)}</span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {opened && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setOpened(null)}>
          <div role="dialog" aria-modal="true" aria-label={(KIND[opened.kind] || KIND.message).label}
            className="w-full max-w-md rounded-xl border border-border bg-card p-4 space-y-3 max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted">{(KIND[opened.kind] || KIND.message).label}</p>
                <h3 className="font-semibold">{opened.title}</h3>
              </div>
              <button onClick={() => setOpened(null)} aria-label="Close" className="btn-ghost p-1"><X size={16} /></button>
            </div>
            {opened.body && <p className="text-sm whitespace-pre-line">{opened.body}</p>}
            {opened.recipients?.length > 0 && (
              <div>
                <p className="text-xs text-muted mb-1">To ({opened.recipients.length})</p>
                <p className="text-sm">{opened.recipients.map(r => r.name || 'Team member').join(', ')}</p>
              </div>
            )}
            <p className="text-[11px] text-muted">{opened.sender_name ? `Sent by ${opened.sender_name} · ` : ''}{new Date(opened.created_at).toLocaleString()}</p>
          </div>
        </div>
      )}
    </section>
  )
}
