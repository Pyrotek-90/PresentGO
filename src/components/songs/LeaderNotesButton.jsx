import { useState } from 'react'
import { NotebookPen, X } from 'lucide-react'

// The song's Worship Leader notes in the Song Viewer: a small see-through button in the corner
// (above the recording's play button when there is one). Tapping it opens the notes in a small
// panel; × closes it. Nothing covers the chart while it's closed.
export default function LeaderNotesButton({ notes, aboveAudio }) {
  const [open, setOpen] = useState(false)
  if (!notes?.trim()) return null
  const stop = e => e.stopPropagation()
  const bottom = aboveAudio ? 'bottom-[3.75rem]' : 'bottom-3'
  return open ? (
    <div className={`absolute right-3 ${aboveAudio ? 'bottom-[3.75rem]' : 'bottom-3'} z-30 w-[min(22rem,calc(100%-1.5rem))] max-h-[55%] flex flex-col rounded-xl border border-white/10 bg-black/80 backdrop-blur text-white shadow-2xl`}
      onClick={stop} onTouchStart={stop} onTouchEnd={stop} role="dialog" aria-label="Worship Leader notes">
      <div className="flex items-center gap-2 px-3 py-2 border-b border-white/10">
        <NotebookPen size={14} className="text-amber-300" />
        <p className="text-xs font-semibold uppercase tracking-wider text-white/80 flex-1">Worship Leader Notes</p>
        <button onClick={() => setOpen(false)} aria-label="Close notes" className="p-1 rounded-lg text-white/60 hover:text-white hover:bg-white/10"><X size={15} /></button>
      </div>
      <p className="px-3 py-2.5 text-sm leading-relaxed whitespace-pre-wrap overflow-y-auto">{notes}</p>
    </div>
  ) : (
    <button onClick={e => { stop(e); setOpen(true) }} onTouchStart={stop} onTouchEnd={stop}
      aria-label="Worship Leader notes" title="Worship Leader notes"
      className={`absolute right-3 ${bottom} z-20 w-10 h-10 rounded-full bg-black/35 hover:bg-black/60 border border-white/15 text-amber-200/90 hover:text-amber-100 flex items-center justify-center backdrop-blur-sm transition-colors`}>
      <NotebookPen size={15} />
    </button>
  )
}
