import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, ChevronDown, EyeOff, Eye, X, Radio, Repeat, ListTree, GalleryHorizontal } from 'lucide-react'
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
  const [programOpen, setProgramOpen] = useState(() => { try { return localStorage.getItem('stafflist.remoteProgramOpen') !== '0' } catch { return true } })
  const toggleProgram = () => setProgramOpen(o => { try { localStorage.setItem('stafflist.remoteProgramOpen', o ? '0' : '1') } catch { /* ignore */ } return !o })
  const [selectedId, setSelectedId] = useState(null)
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
  // The open item follows the service; a tapped item stays open until the service moves to another.
  useEffect(() => { if (group) setSelectedId(group.itemId) }, [group?.itemId]) // eslint-disable-line react-hooks/exhaustive-deps
  const selected = groups.find(g => g.itemId === selectedId) || group || groups[0]
  const selSections = selected ? selected.range.filter(i => slides[i].label).map(i => ({ label: slides[i].label, idx: i })) : []
  const selLive = selected && selected.itemId === group?.itemId ? [...selSections].reverse().find(x => x.idx <= current)?.idx : null
  // Keep the slide on screen in view.
  useEffect(() => {
    if (layout === 'program') document.querySelector('[data-card]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [current, layout])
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
      <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
        {/* Program: fold it away; tap an item to open its lyrics below */}
        <div className="rounded-xl border border-border overflow-hidden bg-[#1a1a1a]">
          <button onClick={toggleProgram} aria-expanded={programOpen} className="w-full flex items-center gap-2 px-3 py-3 text-left">
            <ChevronDown size={15} className={`text-muted transition-transform ${programOpen ? '' : '-rotate-90'}`} />
            <span className="text-sm font-semibold">Program</span>
            <span className="text-xs text-muted">{groups.length}</span>
            {!programOpen && selected && <span className="ml-auto text-sm text-accent-light truncate">{selected.title}</span>}
          </button>
          {programOpen && groups.map((g, n) => {
            const live = g.itemId === group?.itemId
            const open = g.itemId === selected?.itemId
            return (
              <button key={g.itemId + g.first} onClick={() => setSelectedId(g.itemId)}
                className={`w-full flex items-center gap-2.5 px-3 py-3 border-t border-border text-left ${open ? 'bg-accent/15 shadow-[inset_3px_0_0_#22d3ee]' : ''}`}>
                <span className="w-5 text-xs text-muted">{n + 1}</span>
                <span className={`flex-1 truncate ${open ? 'font-semibold' : 'text-[#cfcfcf]'}`}>{g.title}</span>
                {live && <span className="text-xs text-red-400 tabular-nums">● {current - g.first + 1}/{g.range.length}</span>}
              </button>
            )
          })}
        </div>

        {selected && <>
          <div className="flex items-center gap-2">
            <h2 className="font-semibold truncate flex-1">{selected.title}</h2>
            {selected.itemId !== group?.itemId && <span className="text-xs text-muted">Not on screen</span>}
          </div>
          {selSections.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {selSections.map((x, i) => (
                <button key={i} onClick={() => go(x.idx)}
                  className={`min-w-11 h-9 px-3 rounded-lg border text-sm font-semibold ${selLive === x.idx ? 'border-accent bg-accent/25 text-accent-light' : 'border-border text-muted'}`}>
                  {abbreviate(x.label)}
                </button>
              ))}
            </div>
          )}
          {/* The item's slides as lyric cards; the one on screen outlined in red */}
          <div className="grid gap-2.5 sm:grid-cols-2">
            {selected.range.map((i, k) => {
              const sl = slides[i]
              const live = i === current
              return (
                <button key={i} onClick={() => go(i)} data-card={live || undefined}
                  className={`rounded-xl border p-3 text-left ${live ? 'border-red-500 border-2 bg-red-500/10' : 'border-border bg-[#1a1a1a]'}`}>
                  <div className="flex items-center gap-2 mb-2">
                    {sl.label && <span className="text-[11px] font-bold uppercase tracking-wide rounded px-1.5 py-0.5 bg-accent text-white">{sl.label}</span>}
                    <span className="flex-1" />
                    {live && <span className="text-[10px] font-bold text-red-400">{blank ? 'BLANKED' : 'ON SCREEN'}</span>}
                    <span className="text-xs text-muted">{k + 1}</span>
                  </div>
                  <div className="text-center space-y-1.5 py-1">
                    {(sl.lines || []).length === 0 && <p className="text-lg font-bold text-[#9a9a9a]">{sl.title || (sl.image ? 'Picture' : 'Blank')}</p>}
                    {(sl.lines || []).map((l, j) => (
                      <div key={j}>
                        <p className="text-lg font-bold leading-snug">{l}</p>
                        {sl.subs?.[j] && <p className="text-sm font-semibold text-[#a5a5a5]">{sl.subs[j]}</p>}
                      </div>
                    ))}
                  </div>
                </button>
              )
            })}
          </div>
        </>}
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

      {/* Back · Loop · Blank · Next — the same size, evenly spread */}
      <footer className="shrink-0 grid grid-cols-4 gap-2.5 p-3 border-t border-border bg-[#141414]">
        <BarButton label="Back" icon={ChevronLeft} onClick={() => go(current - 1)} disabled={current === 0} />
        <BarButton label="Loop" icon={Repeat} onClick={toggleLoop} on={looping} />
        <BarButton label={blank ? 'Show' : 'Blank'} icon={blank ? Eye : EyeOff} onClick={toggleBlank} on={blank} />
        <BarButton label="Next" icon={ChevronRight} onClick={() => go(current + 1)} disabled={current >= slides.length - 1} accent />
      </footer>
    </div>
  )
}

function BarButton({ label, icon: Icon, onClick, disabled = false, on = false, accent = false }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={accent ? undefined : on}
      className={`h-16 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-xs font-semibold disabled:opacity-30 ${
        accent ? 'border-accent bg-accent/25 text-accent-light active:bg-accent/40'
        : on ? 'border-white bg-white/10 text-white' : 'border-border text-muted active:bg-white/5'}`}>
      <Icon size={24} />{label}
    </button>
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
