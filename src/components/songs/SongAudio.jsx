import { useEffect, useRef, useState } from 'react'
import { Play, Pause, X } from 'lucide-react'

// The song's YouTube recording as a reference track while practicing in the Song Viewer.
// Closed: a small see-through play button in the corner. Open: a slim bar along the bottom with
// play/pause, a scrubber and the time (m:ss). Closing the bar keeps the music going; the button
// then shows the progress, and tapping it opens the bar again. Nothing covers the lyrics.

export function youTubeId(url) {
  if (!url) return null
  const m = String(url).match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/)
  return m ? m[1] : null
}

let apiReady = null
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT)
  if (!apiReady) {
    apiReady = new Promise(resolve => {
      const prev = window.onYouTubeIframeAPIReady
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT) }
      const s = document.createElement('script')
      s.src = 'https://www.youtube.com/iframe_api'
      document.head.appendChild(s)
    })
  }
  return apiReady
}

export const clock = s => {
  const t = Math.max(0, Math.floor(s || 0))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

export default function SongAudio({ url, title }) {
  const id = youTubeId(url)
  const holder = useRef(null)
  const player = useRef(null)
  const [open, setOpen] = useState(false)
  const [started, setStarted] = useState(false)
  const [ready, setReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const [drag, setDrag] = useState(null)
  const [failed, setFailed] = useState(false)

  // A new song: stop the old recording.
  useEffect(() => () => { try { player.current?.destroy() } catch { /* ignore */ } player.current = null }, [id])
  useEffect(() => { setStarted(false); setReady(false); setPlaying(false); setTime(0); setLength(0); setOpen(false); setFailed(false) }, [id])

  useEffect(() => {
    if (!started || !id || player.current) return
    let live = true
    loadApi().then(YT => {
      if (!live || !holder.current) return
      const el = document.createElement('div')   // YouTube replaces this with its player; React doesn't own it
      holder.current.replaceChildren(el)
      player.current = new YT.Player(el, {
        videoId: id,
        width: '100%', height: '100%',
        playerVars: { autoplay: 1, controls: 0, playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: e => { setReady(true); setLength(e.target.getDuration() || 0); e.target.playVideo() },
          onStateChange: e => { setPlaying(e.data === 1 || e.data === 3); if (e.data === 0) setTime(0) },
          onError: () => setFailed(true),
        },
      })
    })
    return () => { live = false }
  }, [started, id])

  useEffect(() => {
    if (!ready) return
    const t = setInterval(() => {
      const p = player.current
      if (!p?.getCurrentTime) return
      setTime(p.getCurrentTime() || 0)
      const d = p.getDuration?.() || 0
      if (d) setLength(d)
    }, 250)
    return () => clearInterval(t)
  }, [ready])

  if (!id) return null

  const toggle = e => {
    e?.stopPropagation()
    if (!started) { setStarted(true); setOpen(true); return }
    const p = player.current
    if (!p?.getPlayerState) return
    if (playing) p.pauseVideo(); else p.playVideo()
  }
  const seekTimer = useRef(null)
  const seek = v => {
    clearTimeout(seekTimer.current)
    setDrag(null); setTime(v)
    player.current?.seekTo?.(v, true)
  }
  // Moving the slider jumps the music there (a moment after it stops moving, and again on release).
  const scrub = v => {
    setDrag(v)
    clearTimeout(seekTimer.current)
    seekTimer.current = setTimeout(() => seek(v), 200)
  }
  const shown = drag ?? time
  const pct = length ? Math.min(100, (shown / length) * 100) : 0
  const stop = e => e.stopPropagation()

  return (
    <>
      {/* YouTube's player, kept out of sight — only its sound is used. */}
      <div className="absolute w-px h-px overflow-hidden opacity-0 pointer-events-none" style={{ left: 0, bottom: 0 }} aria-hidden="true">
        <div ref={holder} style={{ width: 200, height: 113 }} />
      </div>

      {open ? (
        <div className="absolute inset-x-2 bottom-2 z-20 flex items-center gap-2.5 rounded-xl border border-white/10 bg-black/70 backdrop-blur px-2.5 py-1.5 text-white"
          onClick={stop} onTouchStart={stop} onTouchEnd={stop}>
          <button onClick={toggle} aria-label={playing ? 'Pause recording' : 'Play recording'}
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0">
            {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
          </button>
          <span className="text-xs tabular-nums text-white/80 w-10 text-right shrink-0">{clock(shown)}</span>
          <input type="range" min={0} max={Math.max(1, Math.floor(length))} step={1} value={Math.floor(shown)} disabled={!ready}
            onChange={e => scrub(Number(e.target.value))} onPointerUp={e => seek(Number(e.target.value))}
            aria-label={`Position in ${title || 'the recording'}`}
            className="flex-1 min-w-0 accent-[#22d3ee] h-1 cursor-pointer" style={{ background: `linear-gradient(90deg,#22d3ee ${pct}%,rgba(255,255,255,.2) ${pct}%)` }} />
          <span className="text-xs tabular-nums text-white/50 w-10 shrink-0">{failed ? '—' : clock(length)}</span>
          <button onClick={e => { stop(e); setOpen(false) }} aria-label="Hide the player bar (music keeps playing)" title="Hide"
            className="p-1.5 rounded-lg text-white/60 hover:text-white hover:bg-white/10 shrink-0"><X size={15} /></button>
        </div>
      ) : (
        <button onClick={e => { stop(e); if (started) setOpen(true); else toggle(e) }} onTouchStart={stop} onTouchEnd={stop}
          aria-label={started ? `Recording ${playing ? 'playing' : 'paused'} at ${clock(time)} — show player` : 'Play the recording'}
          title={started ? `${clock(time)} / ${clock(length)}` : 'Play the recording'}
          className="absolute right-3 bottom-3 z-20 w-10 h-10 rounded-full bg-black/35 hover:bg-black/60 border border-white/15 text-white/80 hover:text-white flex items-center justify-center backdrop-blur-sm transition-colors"
          style={started && length ? { background: `conic-gradient(rgba(34,211,238,.55) ${pct}%, rgba(0,0,0,.35) ${pct}%)` } : undefined}>
          {playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" className="ml-0.5" />}
        </button>
      )}
      {failed && open && <p className="absolute left-3 bottom-14 z-20 text-xs text-amber-300 bg-black/70 rounded px-2 py-1">This video can't be played here.</p>}
    </>
  )
}
