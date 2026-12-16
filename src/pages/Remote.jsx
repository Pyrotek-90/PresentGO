import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, EyeOff, Eye, X, Radio, Repeat, ListTree, GalleryHorizontal } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { openControlChannel } from '../lib/controlChannel'
import { buildPresentationSlides } from '../lib/lyricFormatter'

// Phone remote for a running presentation. The iPad, the Mac or the web Controller shows a QR code
// for this page (/sets/:id/remote). It joins the same live channel as every other screen
// (presentgo-<set id>): on opening it says HELLO, the presenting device answers with the current
// slide, and from then on Prev / Next / Blank / a section or song moves every screen together.
// The presenting device stays in charge: if the phone drops off, nothing changes on the screens.
export default function Remote() {
  const { setId } = useParams()
  const navigate = useNavigate()
  const [setName, setSetName] = useState('')
  const [slides, setSlides] = useState([])
  const [current, setCurrent] = useState(0)
  const [blank, setBlank] = useState(false)
  const [linked, setLinked] = useState(false)     // heard from the presenting device
  const [error, setError] = useState(null)
  const [showSongs, setShowSongs] = useState(true)
  const [looping, setLooping] = useState(false)
  // Program first (every item with its song structure) or slide previews; remembered per phone.
  const [layout, setLayout] = useState(() => { try { return localStorage.getItem('stafflist.remoteLayout') || 'program' } catch { return 'program' } })
  const pickLayout = l => { setLayout(l); try { localStorage.setItem('stafflist.remoteLayout', l) } catch { /* ignore */ } }
  const channel = useRef(null)
  const state = useRef({ current: 0, blank: false })
  state.current = { current, blank }

  useEffect(() => {
    (async () => {
      const [{ data: set, error: e }, { data: items }] = await Promise.all([
        supabase.from('sets').select('name').eq('id', setId).single(),
        supabase.from('set_items').select('*').eq('set_id', setId).order('position'),
      ])
      if (e || !set) { setError("This set isn't available to your account."); return }
      setSetName(set.name || '')
      const ids = (items || []).filter(i => i.type === 'song').map(i => i.content?.song_id).filter(Boolean)
      let songs = []
      if (ids.length) songs = (await supabase.from('songs').select('*').in('id', ids)).data || []
      setSlides(buildPresentationSlides(items || [], songs))
    })()
  }, [setId])

  useEffect(() => {
    const ch = openControlChannel(setId, {
      onControl: p => {
        if (p.type === 'GOTO' && Number.isInteger(p.index)) { setCurrent(p.index); setLinked(true) }
        else if (p.type === 'SYNC') {
          if (Number.isInteger(p.index)) setCurrent(p.index)
          if (typeof p.blank === 'boolean') setBlank(p.blank)
          setLinked(true)
        } else if (p.type === 'NEXT') setCurrent(c => c + 1)
        else if (p.type === 'PREV') setCurrent(c => Math.max(0, c - 1))
        else if (p.type === 'BLANK') setBlank(b => !b)
        else if (p.type === 'LOOP' && typeof p.on === 'boolean') setLooping(p.on)
        else if (p.type === 'EXIT') setLinked(false)
      },
      onStatus: p => {
        if (p.type === 'STATUS') {
          if (Number.isInteger(p.current)) setCurrent(p.current)
          if (typeof p.blank === 'boolean') setBlank(p.blank)
          if (typeof p.looping === 'boolean') setLooping(p.looping)
          setLinked(true)
        }
      },
    })
    channel.current = ch
    // Ask the presenting device where it is (it answers with SYNC); again in case it was still connecting.
    const hello = () => ch.sendStatus({ type: 'HELLO', role: 'remote' })
    const t1 = setTimeout(hello, 600)
    const t2 = setTimeout(hello, 2500)
    const onVisible = () => { if (document.visibilityState === 'visible') hello() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(t1); clearTimeout(t2); document.removeEventListener('visibilitychange', onVisible); ch.close() }
  }, [setId])

  const go = useCallback(i => {
    if (!slides.length) return
    const idx = Math.max(0, Math.min(i, slides.length - 1))
    setCurrent(idx)
    channel.current?.sendControl({ type: 'GOTO', index: idx })
    navigator.vibrate?.(10)
  }, [slides.length])

  const toggleBlank = () => {
    const b = !blank
    setBlank(b)
    channel.current?.sendControl({ type: 'SYNC', index: current, blank: b })
  }

  const toggleLoop = () => {
    const on = !looping
    setLooping(on)
    channel.current?.sendControl({ type: 'LOOP', on })
  }

  const groups = useMemo(() => {
    const out = []
    slides.forEach((s, i) => {
      const last = out[out.length - 1]
      if (last && last.itemId === s.itemId) last.range.push(i)
      else out.push({ itemId: s.itemId, title: s.itemTitle || (s.type ? s.type[0].toUpperCase() + s.type.slice(1) : 'Item'), first: i, range: [i] })
    })
    return out
  }, [slides])
  const group = groups.find(g => g.range.includes(current))
  const sections = group ? group.range.filter(i => slides[i].label).map(i => ({ label: slides[i].label, idx: i })) : []
  const activeSection = [...sections].reverse().find(s => s.idx <= current)?.idx
  // Program first: keep the item being shown in view as the service moves on.
  useEffect(() => {
    document.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [group?.itemId, layout])
  const curr = slides[current]
  const next = slides[current + 1]

  if (error) {
    return (
      <div className="h-[100dvh] bg-[#0a0a0a] text-[#f5f5f5] flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted">{error}</p>
        <button className="btn-secondary text-sm" onClick={() => navigate('/')}>Go to StaffList</button>
      </div>
    )
  }

  return (
    <div className="h-[100dvh] bg-[#0a0a0a] text-[#f5f5f5] flex flex-col select-none"
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      <header className="flex items-center gap-2 px-4 h-12 border-b border-border shrink-0">
        <Radio size={15} className={linked ? 'text-green-400' : 'text-muted'} />
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">Remote</span>
        <span className="text-muted">·</span>
        <span className="text-sm font-medium truncate flex-1">{setName}</span>
        <span className="text-xs text-muted tabular-nums">{slides.length ? `${current + 1} / ${slides.length}` : ''}</span>
        <button onClick={() => pickLayout(layout === 'program' ? 'preview' : 'program')} className="p-2 text-accent-light"
          aria-label={layout === 'program' ? 'Show slide previews' : 'Show the program'} title={layout === 'program' ? 'Slide previews' : 'Program first'}>
          {layout === 'program' ? <GalleryHorizontal size={18} /> : <ListTree size={18} />}
        </button>
        <button onClick={() => navigate(`/sets/${setId}`)} className="p-2 -mr-2 text-muted" aria-label="Close remote"><X size={18} /></button>
      </header>

      {!linked && (
        <p className="px-4 py-2 text-xs text-amber-300 bg-amber-500/10 border-b border-amber-500/20">
          Waiting for the presenting iPad, Mac or computer… Start presenting this set there; this remote connects by itself.
        </p>
      )}

      {layout === 'program' ? (
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3">
        <div className="rounded-xl border border-border overflow-hidden bg-[#1a1a1a]">
          {groups.map((g, n) => {
            const on = g.itemId === group?.itemId
            const secs = g.range.filter(i => slides[i].label).map(i => ({ label: slides[i].label, idx: i }))
            const live = on ? [...secs].reverse().find(x => x.idx <= current)?.idx : null
            return (
              <div key={g.itemId + g.first} data-active={on || undefined}
                className={`px-3 py-3 border-b border-border last:border-b-0 ${on ? 'bg-[#2a2a2a]' : ''}`}>
                <button onClick={() => go(g.first)} className="w-full flex items-center gap-2.5 text-left">
                  <span className="w-5 text-xs text-muted">{n + 1}</span>
                  <span className={`w-2 h-2 rounded-full shrink-0 ${on ? 'bg-red-500' : 'border border-[#525252]'}`} />
                  <span className={`flex-1 truncate ${on ? 'font-semibold' : 'text-[#cfcfcf]'}`}>{g.title}</span>
                  {on && <span className="text-xs text-red-400 tabular-nums">{current - g.first + 1}/{g.range.length}</span>}
                </button>
                {secs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2 pl-9">
                    {secs.map((x, i) => (
                      <button key={i} onClick={() => go(x.idx)}
                        className={`min-w-11 h-9 px-3 rounded-lg border text-sm font-semibold ${live === x.idx ? 'border-accent bg-accent/25 text-accent-light' : 'border-border text-muted'}`}>
                        {abbreviate(x.label)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </div>
      ) : (
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
        <section>
          <p className="text-xs font-semibold text-red-400 mb-1.5">● {blank ? 'Screen blanked' : 'Now Showing'}{curr?.label ? ` · ${curr.label}` : ''}</p>
          <SlideCard slide={curr} dim={blank} live />
        </section>
        <section>
          <p className="text-xs font-semibold text-muted mb-1.5 truncate">Up Next{next?.label ? ` · ${next.label}` : next && next.itemId !== curr?.itemId ? ` · ${next.itemTitle}` : ''}</p>
          <button className="w-full text-left" onClick={() => go(current + 1)} disabled={!next}><SlideCard slide={next} small /></button>
        </section>

        {sections.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {sections.map((s, i) => (
              <button key={i} onClick={() => go(s.idx)}
                className={`min-w-11 h-10 px-3 rounded-lg border text-sm font-semibold ${activeSection === s.idx ? 'border-accent bg-accent/25 text-accent-light' : 'border-border text-muted'}`}>
                {abbreviate(s.label)}
              </button>
            ))}
          </div>
        )}

        <div>
          <button onClick={() => setShowSongs(v => !v)} className="text-xs font-semibold text-muted mb-1.5" aria-expanded={showSongs}>
            Run order {showSongs ? '▾' : '▸'} <span className="font-normal">{group ? `· ${group.title}` : ''}</span>
          </button>
          {showSongs && (
            <div className="rounded-xl border border-border overflow-hidden">
              {groups.map(g => {
                const on = g.itemId === group?.itemId
                return (
                  <button key={g.itemId + g.first} onClick={() => go(g.first)}
                    className={`w-full flex items-center gap-2.5 px-3 py-3 border-b border-border last:border-b-0 text-left text-sm ${on ? 'bg-[#2a2a2a] font-semibold' : 'text-muted'}`}>
                    <span className={`w-2 h-2 rounded-full shrink-0 ${on ? 'bg-red-500' : 'border border-[#525252]'}`} />
                    <span className="flex-1 truncate">{g.title}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
      )}

      <footer className="shrink-0 grid grid-cols-[1fr_auto_auto_1.6fr] gap-2 p-3 border-t border-border bg-[#141414]">
        <button onClick={() => go(current - 1)} disabled={current === 0} aria-label="Previous slide"
          className="h-16 rounded-xl border border-border text-muted flex items-center justify-center disabled:opacity-30 active:bg-white/5">
          <ChevronLeft size={30} />
        </button>
        <button onClick={toggleBlank} aria-label={blank ? 'Show the screen' : 'Blank the screen'}
          className={`h-16 w-16 rounded-xl border flex flex-col items-center justify-center text-[11px] font-semibold ${blank ? 'border-white bg-white/10 text-white' : 'border-border text-muted'}`}>
          {blank ? <Eye size={20} /> : <EyeOff size={20} />}{blank ? 'Show' : 'Blank'}
        </button>
        <button onClick={toggleLoop} aria-pressed={looping} aria-label="Loop this item"
          className={`h-16 w-16 rounded-xl border flex flex-col items-center justify-center text-[11px] font-semibold ${looping ? 'border-accent bg-accent/25 text-accent-light' : 'border-border text-muted'}`}>
          <Repeat size={20} />Loop
        </button>
        <button onClick={() => go(current + 1)} disabled={current >= slides.length - 1} aria-label="Next slide"
          className="h-16 rounded-xl border border-accent bg-accent/25 text-accent-light flex items-center justify-center disabled:opacity-30 active:bg-accent/40">
          <ChevronRight size={34} />
        </button>
      </footer>
    </div>
  )
}

function SlideCard({ slide, live = false, small = false, dim = false }) {
  const lines = slide?.lines || []
  return (
    <div className={`w-full aspect-video rounded-xl border-2 bg-black flex flex-col items-center justify-center text-center px-4 overflow-hidden ${live ? 'border-red-500/70' : 'border-border'} ${dim ? 'opacity-40' : ''}`}>
      {!slide ? <span className="text-xs text-[#555]">—</span>
        : slide.image ? <img src={slide.image} alt="" className="max-h-full max-w-full object-contain" />
        : slide.type === 'welcome' ? <>
            <p className={`font-bold ${small ? 'text-base' : 'text-xl'}`}>{slide.title || lines[0]}</p>
            {slide.subtitle && <p className="text-sm text-[#9e9e9e]">{slide.subtitle}</p>}
          </>
        : lines.length === 0 ? <span className="text-xs text-[#555] italic">Blank</span>
        : lines.map((l, i) => (
          <div key={i}>
            <p className={`font-bold leading-snug ${small ? 'text-sm' : 'text-lg'}`}>{l}</p>
            {slide.subs?.[i] && <p className={`font-semibold text-[#9e9e9e] ${small ? 'text-[11px]' : 'text-sm'}`}>[{slide.subs[i]}]</p>}
          </div>
        ))}
    </div>
  )
}

const abbreviate = label => label
  .replace(/^verse\s*/i, 'V').replace(/^chorus$/i, 'C').replace(/^chorus\s*(\d+)$/i, 'C$1')
  .replace(/^bridge$/i, 'B').replace(/^pre-?chorus$/i, 'PC').replace(/^tag$/i, 'T')
  .replace(/^outro$/i, 'Out').replace(/^intro$/i, 'In')
