import { useEffect, useState } from 'react'
import { NotebookPen, StickyNote, X, Pencil, Loader2, Save } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { aiFetch } from '../../lib/ai'
import { leaderNoteOf, bandNoteOf, versesToText, textToVerses } from '../../lib/songNotes'

const GOLD = 'rgb(200,170,100)'

// AI writes a Worship Leader Note from the song (summary, reflection, 2–3 KJV verses).
export async function writeLeaderNote({ title, artist, lyrics }) {
  const res = await aiFetch('/api/worship-note', { title, artist, lyrics: lyrics || '' })
  let json = {}
  try { json = await res.json() } catch { throw new Error(res.status === 404 ? 'Worship Leader Notes only work on the deployed app.' : `Server error (${res.status}) — try again.`) }
  if (!res.ok || json.error) throw new Error(json.error || 'Could not write the note.')
  return { summary: json.summary || '', reflection: json.reflection || '', verses: json.verses || [] }
}

// Saves one field of a song's metadata without touching the rest (read first, then write).
export async function saveSongMeta(songId, patch) {
  const { data, error } = await supabase.from('songs').select('metadata').eq('id', songId).single()
  if (error) throw error
  const metadata = { ...(data?.metadata || {}), ...patch }
  const { error: e2 } = await supabase.from('songs').update({ metadata }).eq('id', songId)
  if (e2) throw e2
  return metadata
}

// The Worship Leader Note, full screen: title, Summary, Reflection, Scripture. Editors can edit it.
export function LeaderNoteSheet({ note, title, artist, canEdit, onSave, onClose, startEditing = false }) {
  const [editing, setEditing] = useState(startEditing)
  const [draft, setDraft] = useState(() => ({ summary: note?.summary || '', reflection: note?.reflection || '', versesText: versesToText(note?.verses) }))
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && !editing) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, editing])

  const save = async () => {
    setSaving(true); setErr(null)
    try {
      await onSave({ summary: draft.summary.trim(), reflection: draft.reflection.trim(), verses: textToVerses(draft.versesText) })
      setEditing(false)
    } catch (e) { setErr(e.message || 'Could not save the note.') }
    setSaving(false)
  }

  const Heading = ({ children }) => <h3 className="text-sm font-bold uppercase tracking-widest" style={{ color: GOLD }}>{children}</h3>
  const stop = e => e.stopPropagation()
  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-black text-[#f5f5f5]" onClick={stop} onTouchStart={stop} onTouchEnd={stop}
      style={{ height: '100dvh', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }} role="dialog" aria-label="Worship Leader Note">
      <header className="shrink-0 border-b border-border bg-surface px-3 py-2 flex items-center gap-2">
        <NotebookPen size={16} className="shrink-0" style={{ color: GOLD }} />
        <div className="flex-1 min-w-0">
          <p className="truncate font-semibold leading-tight">Worship Leader Note</p>
          <p className="truncate text-xs text-muted">{title}</p>
        </div>
        {canEdit && !editing && (
          <button onClick={() => setEditing(true)} className="h-8 px-3 rounded-lg border border-border text-sm flex items-center gap-1.5 hover:bg-card"><Pencil size={13} /> Edit</button>
        )}
        {editing && (
          <>
            <button onClick={() => { setEditing(false); setDraft({ summary: note?.summary || '', reflection: note?.reflection || '', versesText: versesToText(note?.verses) }) }}
              disabled={saving} className="h-8 px-3 rounded-lg text-sm text-muted hover:text-[#f5f5f5]">Cancel</button>
            <button onClick={save} disabled={saving} className="btn-primary !h-8 !py-0 !px-3 text-sm flex items-center gap-1.5">
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />} Save
            </button>
          </>
        )}
        <button onClick={onClose} disabled={saving} className="p-2 rounded-lg text-muted hover:text-[#f5f5f5] hover:bg-card" aria-label="Close"><X size={20} /></button>
      </header>

      <div className="flex-1 overflow-y-auto">
        <article className="max-w-2xl mx-auto px-5 sm:px-8 py-6 sm:py-10 space-y-7">
          <div>
            <h2 className="text-2xl sm:text-4xl font-bold leading-tight">{title}</h2>
            {artist && <p className="mt-1 text-base sm:text-lg text-gray-400">{artist}</p>}
          </div>
          {err && <p className="text-sm text-red-400">{err}</p>}
          {editing ? (
            <>
              <section className="space-y-2">
                <Heading>Summary</Heading>
                <textarea className="input resize-y text-base min-h-[5rem]" value={draft.summary} onChange={e => setDraft(d => ({ ...d, summary: e.target.value }))} />
              </section>
              <section className="space-y-2">
                <Heading>Reflection</Heading>
                <textarea className="input resize-y text-base min-h-[8rem]" value={draft.reflection} onChange={e => setDraft(d => ({ ...d, reflection: e.target.value }))} />
              </section>
              <section className="space-y-2">
                <Heading>Scripture</Heading>
                <textarea className="input resize-y text-sm min-h-[6rem] font-serif" value={draft.versesText} onChange={e => setDraft(d => ({ ...d, versesText: e.target.value }))}
                  placeholder="One verse per line: Psalm 100:4 — Enter into his gates with thanksgiving…" />
                <p className="text-[11px] text-muted">One verse per line: the reference, a dash, then the verse.</p>
              </section>
            </>
          ) : (
            <>
              {note?.summary && (
                <section className="space-y-2">
                  <Heading>Summary</Heading>
                  <p className="text-base sm:text-xl leading-relaxed text-gray-200 whitespace-pre-line">{note.summary}</p>
                </section>
              )}
              {note?.reflection && (
                <section className="space-y-2">
                  <Heading>Reflection</Heading>
                  <p className="text-base sm:text-xl leading-relaxed text-gray-200 whitespace-pre-line">{note.reflection}</p>
                </section>
              )}
              {note?.verses?.length > 0 && (
                <section className="space-y-3">
                  <Heading>Scripture</Heading>
                  {note.verses.map((v, i) => (
                    <div key={i} className="space-y-1">
                      <p className="text-sm sm:text-lg font-bold" style={{ color: 'rgb(170,200,230)' }}>{v.reference}</p>
                      {v.text && <p className="pl-4 text-base sm:text-xl italic font-serif leading-relaxed text-gray-300">“{v.text}”</p>}
                    </div>
                  ))}
                  <p className="text-[11px] text-muted pt-1">Scripture: King James Version.</p>
                </section>
              )}
            </>
          )}
        </article>
      </div>
    </div>
  )
}

// Song Viewer: small see-through buttons in the bottom-right corner, stacked above the recording's
// play button when there is one. Leader Note opens full screen; Band Note opens a small panel.
export function SongNoteButtons({ song, showLeader = true, aboveAudio = false, canEdit = false, onSongChange }) {
  const [meta, setMeta] = useState(song?.metadata || {})
  useEffect(() => { setMeta(song?.metadata || {}) }, [song])
  const [open, setOpen] = useState(null)   // 'leader' | 'band'
  const leader = showLeader ? leaderNoteOf(meta) : null
  const band = bandNoteOf(meta)
  if (!leader && !band) return null

  const stop = e => e.stopPropagation()
  const btn = 'w-10 h-10 rounded-full bg-black/35 hover:bg-black/60 border border-white/15 flex items-center justify-center backdrop-blur-sm transition-colors'
  const saveLeader = async note => {
    const metadata = await saveSongMeta(song.id, { leader_note: note, leader_notes: '' })
    setMeta(metadata)
    onSongChange?.({ ...song, metadata })
  }

  return (
    <>
      {open !== 'band' && (
        <div className={`absolute right-3 ${aboveAudio ? 'bottom-[3.75rem]' : 'bottom-3'} z-20 flex flex-col gap-2`}
          onClick={stop} onTouchStart={stop} onTouchEnd={stop}>
          {band && (
            <button onClick={() => setOpen('band')} aria-label="Band Note" title="Band Note" className={`${btn} text-sky-200/90 hover:text-sky-100`}><StickyNote size={15} /></button>
          )}
          {leader && (
            <button onClick={() => setOpen('leader')} aria-label="Worship Leader Note" title="Worship Leader Note" className={`${btn} text-amber-200/90 hover:text-amber-100`}><NotebookPen size={15} /></button>
          )}
        </div>
      )}
      {open === 'band' && (
        <div className={`absolute right-3 ${aboveAudio ? 'bottom-[3.75rem]' : 'bottom-3'} z-30 w-[min(22rem,calc(100%-1.5rem))] max-h-[55%] flex flex-col rounded-xl border border-white/10 bg-black/80 backdrop-blur text-white shadow-2xl`}
          onClick={stop} onTouchStart={stop} onTouchEnd={stop} role="dialog" aria-label="Band Note">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
            <StickyNote size={14} className="text-sky-300" />
            <p className="text-xs font-semibold uppercase tracking-wider text-white/80 flex-1">Band Note</p>
            <button onClick={() => setOpen(null)} aria-label="Close Band Note" className="p-1 rounded-lg text-white/60 hover:text-white hover:bg-white/10"><X size={15} /></button>
          </div>
          <p className="px-3 py-2.5 text-sm leading-relaxed whitespace-pre-wrap overflow-y-auto">{band}</p>
        </div>
      )}
      {open === 'leader' && leader && (
        <LeaderNoteSheet note={leader} title={song.title} artist={song.artist} canEdit={canEdit && !!song.id}
          onSave={saveLeader} onClose={() => setOpen(null)} />
      )}
    </>
  )
}
