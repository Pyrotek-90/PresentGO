import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useParams } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { openControlChannel } from '../lib/controlChannel'
import TitleSlide from '../components/TitleSlide'
import { buildPresentationSlides } from '../lib/lyricFormatter'
import { groupFit } from '../lib/slideFit'
import { isTvScreen } from '../lib/externalDisplay'
import { ChevronLeft, ChevronRight, Square } from 'lucide-react'

export default function PresentMode() {
  const { setId } = useParams()
  const [slides, setSlides] = useState([])
  const [current, setCurrent] = useState(0)
  const [blank, setBlank] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // On the TV in the iPad / iPhone app: just the slide. No controls, no indicators, nothing to
  // tap (the TV can't be touched); the controller on the iPad / iPhone drives it.
  const tv = useMemo(isTvScreen, [])
  // Wired displays from the web controller: ?screen=audience (only the slide) or ?screen=stage
  // (current + next for the singers and band). Like the TV they only follow the controller;
  // one click makes the window full screen on its display.
  const screen = useMemo(() => new URLSearchParams(window.location.search).get('screen'), [])
  const follower = tv || !!screen
  const [isFull, setIsFull] = useState(() => !!document.fullscreenElement)
  useEffect(() => {
    const on = () => setIsFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  const goFull = () => { document.documentElement.requestFullscreen?.().catch(() => {}) }

  // Controls overlay visibility (tap center to toggle)
  const [showControls, setShowControls] = useState(false)
  const controlsTimerRef = useRef(null)

  // Touch/swipe tracking
  const touchStartX = useRef(null)
  const touchStartY = useRef(null)

  // ── Load set + items + songs ────────────────────────────────────────────────
  useEffect(() => {
    async function load() {
      const { data: items } = await supabase
        .from('set_items')
        .select('*')
        .eq('set_id', setId)
        .order('position')

      const songIds = (items || [])
        .filter(i => i.type === 'song')
        .map(i => i.content?.song_id)
        .filter(Boolean)

      let songMap = []
      if (songIds.length) {
        const { data: songData } = await supabase.from('songs').select('*').in('id', songIds)
        songMap = songData || []
      }

      const built = buildPresentationSlides(items || [], songMap)
      setSlides(built)
      setLoaded(true)
    }
    load()
  }, [setId])

  // ── Supabase Realtime — receive control commands from Controller ────────────
  const channelRef = useRef(null)
  useEffect(() => {
    const ch = openControlChannel(setId, {
      onControl: payload => {
        if (payload.type === 'SYNC')  { setCurrent(payload.index ?? 0); setBlank(!!payload.blank) }
        if (payload.type === 'GOTO')  setCurrent(payload.index)
        if (payload.type === 'BLANK') setBlank(b => !b)
        if (payload.type === 'NEXT')  setCurrent(c => Math.min(c + 1, slides.length - 1))
        if (payload.type === 'PREV')  setCurrent(c => Math.max(c - 1, 0))
      },
    })
    channelRef.current = ch
    return () => { ch.close(); channelRef.current = null }
  }, [setId, slides.length])

  // ── Send status back to controller ─────────────────────────────────────────
  // Once loaded, say HELLO: an open controller answers with SYNC (its current slide and blank
  // state), so a screen opened mid-service starts where the controller is instead of resetting
  // it to slide 1. After that, slide changes made here are reported back (not on the TV, which
  // only follows the controller).
  const helloSent = useRef(false)
  useEffect(() => {
    if (!loaded || !channelRef.current) return
    if (!helloSent.current) { helloSent.current = true; channelRef.current.sendStatus({ type: 'HELLO' }); return }
    if (follower) return
    channelRef.current.sendStatus({ type: 'STATUS', current, blank, total: slides.length })
  }, [current, blank, loaded, slides.length, follower])

  // ── Keyboard navigation ─────────────────────────────────────────────────────
  const handleKey = useCallback((e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ')
      setCurrent(c => Math.min(c + 1, slides.length - 1))
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp')
      setCurrent(c => Math.max(c - 1, 0))
    else if (e.key === 'b' || e.key === 'B')
      setBlank(b => !b)
    else if (e.key === 'Escape')
      window.close()
  }, [slides.length])

  useEffect(() => {
    if (follower) return
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [handleKey, follower])

  // ── Controls auto-hide ──────────────────────────────────────────────────────
  const showControlsTemporarily = useCallback(() => {
    setShowControls(true)
    clearTimeout(controlsTimerRef.current)
    controlsTimerRef.current = setTimeout(() => setShowControls(false), 3000)
  }, [])

  useEffect(() => () => clearTimeout(controlsTimerRef.current), [])

  // ── Touch handlers: swipe left/right OR tap left/center/right zone ──────────
  const handleTouchStart = (e) => {
    touchStartX.current = e.touches[0].clientX
    touchStartY.current = e.touches[0].clientY
  }

  const handleTouchEnd = (e) => {
    if (touchStartX.current === null) return
    const dx = e.changedTouches[0].clientX - touchStartX.current
    const dy = e.changedTouches[0].clientY - touchStartY.current
    const absDx = Math.abs(dx)
    const absDy = Math.abs(dy)

    // Swipe gesture (>50px horizontal, more horizontal than vertical)
    if (absDx > 50 && absDx > absDy) {
      if (dx < 0) {
        // Swipe left → next
        setCurrent(c => Math.min(c + 1, slides.length - 1))
      } else {
        // Swipe right → prev
        setCurrent(c => Math.max(c - 1, 0))
      }
      touchStartX.current = null
      return
    }

    // Tap (minimal movement)
    if (absDx < 15 && absDy < 15) {
      const x = e.changedTouches[0].clientX
      const w = window.innerWidth
      if (x < w * 0.25) {
        // Left quarter → prev
        setCurrent(c => Math.max(c - 1, 0))
      } else if (x > w * 0.75) {
        // Right quarter → next
        setCurrent(c => Math.min(c + 1, slides.length - 1))
      } else {
        // Center half → toggle controls overlay
        showControlsTemporarily()
      }
    }

    touchStartX.current = null
  }

  // ── Click handler for non-touch devices ────────────────────────────────────
  const handleClick = (e) => {
    const x = e.clientX
    const w = window.innerWidth
    if (x < w * 0.25) {
      setCurrent(c => Math.max(c - 1, 0))
    } else if (x > w * 0.75) {
      setCurrent(c => Math.min(c + 1, slides.length - 1))
    } else {
      showControlsTemporarily()
    }
  }

  // ── Font size ───────────────────────────────────────────────────────────────
  const slide = slides[current]

  useEffect(() => {
    for (const i of [current + 1, current + 2]) { const u = slides[i]?.image; if (u) { const img = new Image(); img.src = u } }
  }, [current, slides])
  // One text size per song: its longest line spans 85% of the screen width (see slideFit).
  const fits = useMemo(() => {
    const by = {}
    for (const s of slides) (by[s.itemId] = by[s.itemId] || []).push(s)
    return Object.fromEntries(Object.entries(by).map(([id, list]) => [id, groupFit(list).fit('vw', 'vh')]))
  }, [slides])
  const dynamicFontSize = slide ? fits[slide.itemId] || '3rem' : '3rem'

  if (screen === 'stage') {
    return <StageScreen slides={slides} current={current} blank={blank} loaded={loaded} isFull={isFull} goFull={goFull} />
  }

  return (
    <div
      className="fixed inset-0 bg-black flex items-center justify-center select-none"
      style={{ cursor: 'none', touchAction: 'none' }}
      onClick={screen ? (isFull ? undefined : goFull) : tv ? undefined : handleClick}
      onTouchStart={follower ? undefined : handleTouchStart}
      onTouchEnd={follower ? undefined : handleTouchEnd}
    >
      {screen && !isFull && <FullHint label="Audience" />}
      {/* Loading spinner */}
      {!loaded && (
        <div className="w-8 h-8 border-2 border-white/20 border-t-white/80 rounded-full animate-spin" />
      )}

      {/* Slide content */}
      {loaded && !blank && slide?.image && (
        <img src={slide.image} alt="" className="absolute inset-0 w-full h-full object-contain bg-black" draggable={false} />
      )}
      {loaded && !blank && slide?.type === 'welcome' && (
        <TitleSlide title={slide.title} subtitle={slide.subtitle} style={slide.style} />
      )}
      {loaded && !blank && slide && !slide.image && slide.type !== 'welcome' && (
        <div className="w-full text-center" style={{ fontSize: dynamicFontSize }}>
          <div>
            {slide.lines.map((line, i) => (
              <div key={i} style={{ marginTop: i ? '0.5em' : 0 }}>
                <p className="text-white font-bold leading-snug slide-text whitespace-nowrap">
                  {line}
                </p>
                {slide.subs?.[i] && (
                  <p className="text-gray-300 font-bold leading-snug slide-text whitespace-nowrap" style={{ fontSize: '0.55em' }}>
                    [{slide.subs[i]}]
                  </p>
                )}
              </div>
            ))}
          </div>
          {slide.type === 'song' && slide.itemTitle && (
            <p className="absolute bottom-8 right-10 text-gray-800 text-xs tracking-widest uppercase">
              {slide.itemTitle}
            </p>
          )}
        </div>
      )}

      {/* Blank overlay */}
      {blank && <div className="fixed inset-0 bg-black" />}

      {/* Slide dot indicator */}
      {!follower && loaded && !blank && slides.length > 1 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 flex gap-1.5">
          {slides.map((_, i) => (
            <div
              key={i}
              className={`w-1.5 h-1.5 rounded-full transition-colors ${i === current ? 'bg-white/40' : 'bg-white/10'}`}
            />
          ))}
        </div>
      )}

      {/* ── Floating controls overlay — appears on center tap, auto-hides ── */}
      {!follower && <div
        className={`fixed bottom-12 left-1/2 -translate-x-1/2 transition-all duration-300 ${
          showControls ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4 pointer-events-none'
        }`}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 bg-black/80 backdrop-blur-md border border-white/10 rounded-2xl px-5 py-3 shadow-2xl">
          {/* Prev */}
          <button
            className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors"
            onClick={() => { setCurrent(c => Math.max(c - 1, 0)); showControlsTemporarily() }}
          >
            <ChevronLeft size={20} className="text-white" />
          </button>

          {/* Slide counter */}
          <span className="text-white/60 text-sm font-mono w-16 text-center">
            {current + 1} / {slides.length}
          </span>

          {/* Next */}
          <button
            className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors"
            onClick={() => { setCurrent(c => Math.min(c + 1, slides.length - 1)); showControlsTemporarily() }}
          >
            <ChevronRight size={20} className="text-white" />
          </button>

          {/* Divider */}
          <div className="w-px h-7 bg-white/10 mx-1" />

          {/* Blank */}
          <button
            className={`w-11 h-11 rounded-full flex items-center justify-center transition-colors ${
              blank ? 'bg-red-500/40 hover:bg-red-500/50' : 'bg-white/10 hover:bg-white/20'
            }`}
            onClick={() => { setBlank(b => !b); showControlsTemporarily() }}
          >
            <Square size={16} className="text-white" />
          </button>
        </div>

        {/* Gesture hint */}
        <p className="text-center text-white/25 text-xs mt-2">
          swipe left/right · tap edges · tap center to toggle
        </p>
      </div>}
    </div>
  )
}

// "Click for full screen" on a wired display window (browsers need one click in the window).
function FullHint({ label }) {
  return (
    <div className="fixed top-6 left-1/2 -translate-x-1/2 z-10 rounded-full bg-white/10 border border-white/15 px-4 py-2 text-sm text-white/80"
      style={{ cursor: 'pointer' }}>
      {label} screen · drag this window to its display, then click to go full screen
    </div>
  )
}

// Stage display: the current slide large and the next one under it, with the song and section,
// and a warning while the audience screen is blanked. Sizes follow the window.
function StageScreen({ slides, current, blank, loaded, isFull, goFull }) {
  const cur = slides[current]
  const next = slides[current + 1]
  const nextTitle = !next ? 'End of the set'
    : next.itemId !== cur?.itemId && next.itemTitle ? `${next.itemTitle}${next.label ? ` · ${next.label}` : ''}`
    : next.label || ''
  const lines = (s, big) => !s ? null
    : s.lines?.length ? s.lines.map((l, i) => (
        <div key={i} style={{ marginTop: i ? '0.3em' : 0 }}>
          <p className="font-bold leading-tight">{l}</p>
          {s.subs?.[i] && <p className="font-semibold leading-tight opacity-60" style={{ fontSize: '0.55em' }}>[{s.subs[i]}]</p>}
        </div>
      ))
    : <p className="font-bold">{s.title || (big ? '' : '—')}</p>
  return (
    <div className="fixed inset-0 bg-black text-white flex flex-col select-none" style={{ padding: '3vh 3vw', cursor: isFull ? 'none' : 'pointer' }}
      onClick={isFull ? undefined : goFull}>
      {!isFull && <FullHint label="Stage" />}
      <div className="flex items-center gap-4 text-[#9a9a9a] font-semibold" style={{ fontSize: '2.6vh' }}>
        <span className="truncate">{cur?.itemTitle || ''}</span>
        {cur?.label && <span className="px-3 rounded-full bg-white/10 text-white/85 uppercase">{cur.label}</span>}
        <span className="flex-1" />
        {blank && <span className="text-red-400">Audience screen blank</span>}
        <span className="tabular-nums">{loaded ? `${current + 1} / ${slides.length}` : ''}</span>
      </div>
      <div className="flex-[62] min-h-0 flex flex-col items-center justify-center text-center" style={{ fontSize: '6.2vh' }}>
        {lines(cur, true)}
      </div>
      <div className="border-t border-white/15 pt-[1.5vh] flex gap-3 font-semibold" style={{ fontSize: '2.6vh' }}>
        <span className="text-cyan-300">NEXT</span><span className="text-[#9a9a9a] truncate">{nextTitle}</span>
      </div>
      <div className="flex-[26] min-h-0 flex flex-col items-center justify-center text-center text-white/55" style={{ fontSize: '3.8vh' }}>
        {lines(next, false)}
      </div>
    </div>
  )
}
