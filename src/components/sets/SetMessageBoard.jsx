import { useEffect, useRef, useState } from 'react'
import { MessageSquare, Send, Loader2, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'

// A set's message board: everyone on the set (its leaders and those who accepted) reads and posts.
// Each new message shows in their bell and, in the app, as a push notification.

// "Today 3:05 PM", "Yesterday 9:10 AM", "Sat 7:45 PM" (this week), "Dec 28, 7:45 PM", "Dec 28, 2025".
export function shortWhen(iso) {
  const d = new Date(iso), now = new Date()
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const day0 = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day0(now) - day0(d)) / 864e5)
  if (days === 0) return `Today ${time}`
  if (days === 1) return `Yesterday ${time}`
  if (days > 1 && days < 7) return `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`
  if (d.getFullYear() === now.getFullYear()) return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('')

export default function SetMessageBoard({ setId }) {
  const { user } = useAuth()
  const [msgs, setMsgs] = useState(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState(null)
  const listRef = useRef(null)
  const paneRef = useRef(null)

  useEffect(() => {
    if (!setId || setId === 'mock') return
    let alive = true
    supabase.from('set_messages').select('id, user_id, author_name, body, created_at').eq('set_id', setId).order('created_at').limit(500)
      .then(({ data, error }) => { if (alive) { setMsgs(data || []); if (error) setErr(/relation|does not exist/i.test(error.message) ? 'The message board needs its database update.' : null) } })
    const ch = supabase.channel(`set-messages-${setId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'set_messages', filter: `set_id=eq.${setId}` },
        p => setMsgs(m => (m && !m.some(x => x.id === p.new.id) ? [...m, p.new] : m)))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'set_messages' },
        p => setMsgs(m => m?.filter(x => x.id !== p.old.id)))
      .subscribe()
    // Opened from a notification (…/sets/<id>#board): bring the board into view.
    if (window.location.hash === '#board') setTimeout(() => paneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400)
    return () => { alive = false; supabase.removeChannel(ch) }
  }, [setId])

  // Reading the board clears its bell entry.
  useEffect(() => {
    if (!user?.id || !setId || !msgs?.length) return
    supabase.from('notifications').update({ read_at: new Date().toISOString() })
      .eq('user_id', user.id).eq('kind', 'set_message').eq('set_id', setId).is('read_at', null).then(() => {})
  }, [msgs?.length, setId, user?.id])

  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight }, [msgs?.length])

  const send = async () => {
    const body = text.trim()
    if (!body || sending) return
    setSending(true); setErr(null)
    const { data, error } = await supabase.from('set_messages').insert({ set_id: setId, body }).select('id, user_id, author_name, body, created_at').single()
    setSending(false)
    if (error) { setErr("Couldn't send. Try again."); return }
    setText('')
    setMsgs(m => (m && !m.some(x => x.id === data.id) ? [...m, data] : m))
  }
  const remove = async id => {
    if (!window.confirm('Delete this message for everyone?')) return
    const { error } = await supabase.from('set_messages').delete().eq('id', id)
    if (!error) setMsgs(m => m.filter(x => x.id !== id))
  }

  if (!setId || setId === 'mock') return null
  return (
    <section ref={paneRef} id="board" className="rounded-xl border border-border bg-card overflow-hidden scroll-mt-4">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-border">
        <MessageSquare size={15} className="text-sky-300" />
        <h2 className="font-semibold mr-auto">Message Board</h2>
        <span className="text-xs text-muted">{msgs ? `${msgs.length} message${msgs.length === 1 ? '' : 's'}` : ''}</span>
      </div>
      <div ref={listRef} className="max-h-[22rem] overflow-y-auto px-3 py-2 space-y-3">
        {msgs === null ? <div className="flex justify-center py-6"><Loader2 size={16} className="animate-spin text-muted" /></div>
          : msgs.length === 0 ? <p className="text-xs text-muted text-center py-6">No messages yet. Everyone on this set sees what you post here and gets a notification.</p>
          : msgs.map(m => {
            const mine = m.user_id === user?.id
            return (
              <div key={m.id} className="group flex gap-2.5">
                <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-[11px] font-semibold ${mine ? 'bg-accent/25 text-accent-light' : 'bg-[#2a2a2a] text-gray-300'}`}>{initials(m.author_name)}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs"><span className="font-semibold text-primary">{mine ? 'You' : m.author_name || 'Someone'}</span>
                    <span className="text-muted"> · {shortWhen(m.created_at)}</span></p>
                  <p className="text-sm whitespace-pre-wrap break-words text-gray-200">{m.body}</p>
                </div>
                {mine && <button onClick={() => remove(m.id)} aria-label="Delete message" title="Delete"
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 w-7 h-7 shrink-0 rounded-lg flex items-center justify-center text-muted hover:text-red-400 hover:bg-[#2e2e2e]"><Trash2 size={13} /></button>}
              </div>
            )
          })}
      </div>
      <div className="border-t border-border p-2 flex items-end gap-2">
        <textarea className="input resize-none text-sm !min-h-[2.5rem] max-h-32" rows={1} value={text} maxLength={2000}
          onChange={e => setText(e.target.value)} placeholder="Write a message to everyone on this set…"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} aria-label="Message" />
        <button onClick={send} disabled={!text.trim() || sending} aria-label="Send" title="Send (Enter)"
          className="btn-primary h-10 w-11 !p-0 shrink-0 flex items-center justify-center disabled:opacity-40">
          {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </div>
      {err && <p className="px-3 pb-2 text-xs text-red-400">{err}</p>}
    </section>
  )
}
