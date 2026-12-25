import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Minus, Plus, Loader2, Music2, LinkIcon } from 'lucide-react'
import Wordmark from '../components/Wordmark'
import { supabase } from '../lib/supabase'
import { arrangedSlides } from '../lib/arrangement'
import { formatLyrics } from '../lib/lyricFormatter'

// Share Link (Present → Share Link): a public Song Viewer of a set's songs, lyrics only, for the
// people in the room to follow on their phones when there's no TV or Wi-Fi to mirror. The link
// works only on the day of the set (shared_set in the database checks it).

const SIZE_KEY = 'stafflist.sharedTextSize'
const SIZES = ['text-lg', 'text-xl', 'text-2xl', 'text-3xl', 'text-4xl']

// A song's slides grouped into sections: [{ label, lines }].
function sectionsOf(song) {
  const slides = (song.slides?.length ? arrangedSlides(song, song.arrangement) : null)
    || formatLyrics(song.raw_lyrics || '', song.lines_per_slide || 2)
  const out = []
  for (const s of slides || []) {
    const lines = (s.lines || []).map(l => String(l).replace(/\s*\/\s*/g, ' ').trim()).filter(Boolean)
    if (!lines.length) continue
    if (s.label || !out.length) out.push({ label: s.label || '', lines: [...lines] })
    else out[out.length - 1].lines.push(...lines)
  }
  return out
}

const dateText = d => {
  if (!d) return ''
  const [y, m, day] = d.split('-').map(Number)
  return new Date(y, m - 1, day).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
}

export default function SharedSet() {
  const { token } = useParams()
  const [set, setSet] = useState(null)
  const [state, setState] = useState('loading')     // loading | ready | ended | error
  const [index, setIndex] = useState(0)
  const [size, setSize] = useState(() => { try { const n = Number(localStorage.getItem(SIZE_KEY)); return Number.isInteger(n) && n >= 0 && n < SIZES.length ? n : 2 } catch { return 2 } })
  const topRef = useRef(null)

  const load = useCallback(async (quiet = false) => {
    const { data, error } = await supabase.rpc('shared_set', { p_token: token })
    if (error) { if (!quiet) setState('error'); return }
    if (!data) { setState('ended'); return }
    setSet(data); setState('ready')
  }, [token])

  // Load now, then every two minutes so changes to the set show up during the day.
  useEffect(() => {
    load()
    const t = setInterval(() => load(true), 120000)
    return () => clearInterval(t)
  }, [load])

  useEffect(() => { document.title = set?.name ? `${set.name} · StaffList` : 'StaffList' }, [set?.name])

  const songs = set?.songs || []
  const song = songs[Math.min(index, Math.max(songs.length - 1, 0))]
  const sections = useMemo(() => (song ? sectionsOf(song) : []), [song])

  const go = useCallback(i => {
    if (i < 0 || i >= songs.length) return
    setIndex(i)
    topRef.current?.scrollIntoView({ block: 'start' })
    window.scrollTo({ top: 0 })
  }, [songs.length])

  // Arrow keys, and a sideways swipe, move between songs.
  useEffect(() => {
    const onKey = e => { if (e.key === 'ArrowRight') go(index + 1); if (e.key === 'ArrowLeft') go(index - 1) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, index])
  const touch = useRef(null)
  const onTouchStart = e => { const t = e.touches[0]; touch.current = { x: t.clientX, y: t.clientY } }
  const onTouchEnd = e => {
    if (!touch.current) return
    const t = e.changedTouches[0]
    const dx = t.clientX - touch.current.x, dy = t.clientY - touch.current.y
    touch.current = null
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) go(index + (dx < 0 ? 1 : -1))
  }

  const setTextSize = n => {
    const v = Math.max(0, Math.min(SIZES.length - 1, n))
    setSize(v)
    try { localStorage.setItem(SIZE_KEY, String(v)) } catch { /* private mode */ }
  }

  if (state === 'loading') {
    return <div className="min-h-[100dvh] bg-black text-white flex items-center justify-center"><Loader2 className="animate-spin text-muted" /></div>
  }
  if (state !== 'ready') {
    return (
      <div className="min-h-[100dvh] bg-black text-white flex flex-col items-center justify-center gap-4 p-8 text-center">
        <Wordmark className="text-3xl" />
        <LinkIcon size={28} className="text-muted mt-4" />
        <h1 className="text-xl font-semibold">{state === 'ended' ? 'This link isn\'t active' : 'Couldn\'t open the lyrics'}</h1>
        <p className="text-sm text-muted max-w-sm">
          {state === 'ended'
            ? 'A shared set link works only on the day of the set. Ask your worship leader for today\'s link.'
            : 'Check your connection and try again.'}
        </p>
        {state === 'error' && <button onClick={() => { setState('loading'); load() }} className="btn-primary">Try again</button>}
      </div>
    )
  }

  return (
    <div className="min-h-[100dvh] bg-black text-[#f5f5f5] flex flex-col" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {/* Set name, then the songs as tabs */}
      <header className="sticky top-0 z-10 bg-black/90 backdrop-blur border-b border-white/10" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="max-w-3xl mx-auto px-4 pt-3 pb-2 flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-semibold truncate leading-tight">{set.name}</p>
            <p className="text-xs text-muted truncate">{dateText(set.date)}</p>
          </div>
          <div className="flex items-center rounded-lg border border-white/15 shrink-0" role="group" aria-label="Text size">
            <button onClick={() => setTextSize(size - 1)} disabled={size === 0} aria-label="Smaller text" className="w-9 h-9 flex items-center justify-center text-muted hover:text-white disabled:opacity-30"><Minus size={15} /></button>
            <span className="text-xs text-muted w-6 text-center select-none">Aa</span>
            <button onClick={() => setTextSize(size + 1)} disabled={size === SIZES.length - 1} aria-label="Larger text" className="w-9 h-9 flex items-center justify-center text-muted hover:text-white disabled:opacity-30"><Plus size={15} /></button>
          </div>
        </div>
        {songs.length > 1 && (
          <nav className="max-w-3xl mx-auto px-4 pb-2.5 flex gap-1.5 overflow-x-auto" style={{ scrollbarWidth: 'none' }} aria-label="Songs">
            {songs.map((s, i) => (
              <button key={i} onClick={() => go(i)} aria-current={i === index ? 'true' : undefined}
                className={`shrink-0 h-8 px-3 rounded-full text-xs font-medium border transition-colors ${
                  i === index ? 'bg-accent border-accent text-white' : 'border-white/15 text-gray-300 hover:border-white/40'}`}>
                {i + 1}. {s.title}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main ref={topRef} className="flex-1 w-full max-w-3xl mx-auto px-5 sm:px-8 pt-6 pb-28">
        {!song ? (
          <div className="text-center text-muted pt-20 space-y-2"><Music2 className="mx-auto" /><p>No songs in this set yet.</p></div>
        ) : (
          <article className="space-y-7">
            <div>
              <h1 className="text-2xl sm:text-4xl font-bold leading-tight">{song.title}</h1>
              {song.artist && <p className="text-gray-400 mt-1">{song.artist}</p>}
            </div>
            {sections.map((sec, i) => (
              <section key={i} className="space-y-1.5">
                {sec.label && <h2 className="text-xs font-bold uppercase tracking-widest text-accent-light">{sec.label}</h2>}
                <div className={`${SIZES[size]} leading-snug font-medium space-y-0.5`}>
                  {sec.lines.map((l, j) => <p key={j}>{l}</p>)}
                </div>
              </section>
            ))}
            {!sections.length && <p className="text-muted">No lyrics for this song yet.</p>}
          </article>
        )}
      </main>

      {/* Back / Next song */}
      {songs.length > 1 && (
        <footer className="fixed bottom-0 inset-x-0 bg-black/90 backdrop-blur border-t border-white/10" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          <div className="max-w-3xl mx-auto px-3 py-2.5 flex items-center gap-2">
            <button onClick={() => go(index - 1)} disabled={index === 0}
              className="flex-1 h-12 rounded-xl border border-white/15 flex items-center justify-center gap-1.5 text-sm disabled:opacity-30 min-w-0">
              <ChevronLeft size={18} className="shrink-0" /><span className="truncate">{index > 0 ? songs[index - 1].title : 'Back'}</span>
            </button>
            <span className="text-xs text-muted w-12 text-center shrink-0">{index + 1} / {songs.length}</span>
            <button onClick={() => go(index + 1)} disabled={index === songs.length - 1}
              className="flex-1 h-12 rounded-xl bg-accent/90 hover:bg-accent text-white flex items-center justify-center gap-1.5 text-sm disabled:opacity-30 min-w-0">
              <span className="truncate">{index < songs.length - 1 ? songs[index + 1].title : 'Next'}</span><ChevronRight size={18} className="shrink-0" />
            </button>
          </div>
        </footer>
      )}
      <p className="text-center text-[11px] text-muted/70 pb-24 px-6">Lyrics shared by your worship team for today. <Wordmark className="text-sm align-middle opacity-60" /></p>
    </div>
  )
}
