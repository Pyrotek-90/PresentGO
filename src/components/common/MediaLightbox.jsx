import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'

// Full view of a picture or a PDF's slides: black, as large as the screen allows.
// Arrow keys / swipe move between slides; Esc or × closes. urls: [string]
export default function MediaLightbox({ urls, start = 0, title, onClose }) {
  const [i, setI] = useState(Math.min(Math.max(0, start), Math.max(0, urls.length - 1)))
  const touch = useRef(null)
  const n = urls.length
  const go = d => setI(v => Math.min(n - 1, Math.max(0, v + d)))

  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose() }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); go(1) }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); go(-1) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [n]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!n) return null
  return (
    <div className="fixed inset-0 z-[70] bg-black flex flex-col select-none" role="dialog" aria-label={title ? `${title} — full view` : 'Full view'}
      onTouchStart={e => { touch.current = e.touches[0].clientX }}
      onTouchEnd={e => {
        if (touch.current == null) return
        const dx = e.changedTouches[0].clientX - touch.current
        touch.current = null
        if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1)
      }}>
      <div className="flex items-center gap-3 px-4 py-2.5 text-white/80 text-sm shrink-0">
        <p className="flex-1 truncate font-medium">{title}</p>
        {n > 1 && <span className="tabular-nums text-white/60">{i + 1} / {n}</span>}
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/10" aria-label="Close full view"><X size={20} /></button>
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center" onClick={onClose}>
        <img src={urls[i]} alt={`Slide ${i + 1}`} draggable={false} onClick={e => e.stopPropagation()}
          className="max-w-full max-h-full object-contain" />
        {n > 1 && (
          <>
            <button onClick={e => { e.stopPropagation(); go(-1) }} disabled={i === 0} aria-label="Previous slide"
              className="absolute left-2 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white disabled:opacity-20"><ChevronLeft size={26} /></button>
            <button onClick={e => { e.stopPropagation(); go(1) }} disabled={i === n - 1} aria-label="Next slide"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white disabled:opacity-20"><ChevronRight size={26} /></button>
          </>
        )}
      </div>
    </div>
  )
}
