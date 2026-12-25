import { abbreviateLabel } from '../components/songs/SongViewer'
import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { openControlChannel } from '../lib/controlChannel'
import TitleSlide from '../components/TitleSlide'
import { buildPresentationSlides } from '../lib/lyricFormatter'
import { groupFit } from '../lib/slideFit'
import { useUpgrade } from '../contexts/UpgradeContext'
import { RemoteQR, RemoteStatus, RemoteDialog, useDisplays, DisplayList, openScreens, ShareLinkPanel } from '../components/present/PresentSetup'
import { hasNativeDisplay, displayStatus, onDisplayChange, showOnDisplay, hideDisplay } from '../lib/externalDisplay'
import {
  ChevronLeft, ChevronRight, ChevronUp, XSquare, X, Tv, ArrowLeft,
  MonitorPlay, ArrowRight, Radio, Wifi, Airplay, Cable, QrCode, Maximize,
  Music, Star, Megaphone, FolderOpen, Layers, LayoutGrid, AlignLeft, Repeat, Link2,
} from 'lucide-react'

// ─── Connect step — open presentation then AirPlay ───────────────────────────

function Bullet({ children }) {
  return (
    <li className="flex items-start gap-2 text-sm text-muted">
      <span className="shrink-0 mt-0.5 text-accent-light">•</span>
      <span>{children}</span>
    </li>
  )
}
const W = ({ children }) => <span className="text-[#f5f5f5]">{children}</span>

// The TV's state in the iPad / iPhone app: a dot and the AirPlay device's name.
function TvStatus({ tv }) {
  return (
    <div className={`flex items-center gap-2 rounded-lg border px-3 py-2.5 text-sm ${tv.connected ? 'border-green-500/40 bg-green-500/10 text-green-400' : 'border-border text-muted'}`}>
      <span className={`w-2 h-2 rounded-full shrink-0 ${tv.connected ? 'bg-green-400' : 'bg-[#555] animate-pulse'}`} />
      {tv.connected ? <span>TV connected{tv.name ? ` — ${tv.name}` : ''}. It's showing only the slide.</span> : <span>Waiting for a TV…</span>}
    </div>
  )
}

// Presentation Mode building blocks: a numbered step card and a big choice button.
const Step = ({ n, title, children }) => (
  <div className="card space-y-3">
    <div className="flex items-center gap-2.5">
      <span className="w-6 h-6 rounded-full bg-accent/20 text-accent-light text-xs flex items-center justify-center font-semibold shrink-0">{n}</span>
      <span className="text-sm font-medium">{title}</span>
    </div>
    {children}
  </div>
)
const Choice = ({ icon: Icon, title, text, onClick }) => (
  <button onClick={onClick} className="card w-full text-left flex items-start gap-4 hover:border-accent/60 transition-colors">
    <span className="w-12 h-12 rounded-xl bg-accent/20 flex items-center justify-center shrink-0"><Icon size={22} className="text-accent-light" /></span>
    <span className="flex-1 min-w-0">
      <span className="block font-semibold">{title}</span>
      <span className="block text-sm text-muted mt-0.5">{text}</span>
    </span>
    <ArrowRight size={18} className="text-muted mt-3 shrink-0" />
  </button>
)


function ConnectStep({ setId, setName, tv, remoteConnected, displays, onContinue, onMirror, onBack }) {
  // How the set is shown: null (asking), 'share' (a link for phones), 'mirror' or 'wired'.
  const [mode, setMode] = useState(null)
  const device = tv.native ? (window.innerWidth >= 768 ? 'iPad' : 'iPhone') : 'computer'

  // Mirroring: as soon as a phone remote joins, show the slide full screen.
  useEffect(() => { if (mode === 'mirror' && remoteConnected) onMirror() }, [mode, remoteConnected]) // eslint-disable-line react-hooks/exhaustive-deps

  const startWired = () => {
    if (!tv.native) openScreens(setId, displays.chosen)
    onContinue(displays.chosen)
  }

  return (
    <div className="flex flex-col h-full bg-[#0a0a0a]">
      <div className="flex items-center gap-3 px-6 py-4 border-b border-border shrink-0">
        <button onClick={mode ? () => setMode(null) : onBack} className="btn-ghost flex items-center gap-1.5 text-sm !px-2 !py-1.5 shrink-0">
          <ArrowLeft size={16} /> {mode ? 'Back' : 'Program'}
        </button>
        <Tv size={18} className="text-accent" />
        <span className="font-medium text-sm truncate">{setName || 'Loading…'}</span>
        <span className="text-xs text-muted shrink-0">· Presentation Mode</span>
      </div>
      <div className="flex-1 overflow-y-auto flex items-start sm:items-center justify-center p-6">
        <div className="w-full max-w-xl space-y-5">
          {!mode && <>
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-accent/20 flex items-center justify-center mx-auto"><Tv size={26} className="text-accent-light" /></div>
              <h2 className="text-xl font-semibold">How will people see the lyrics?</h2>
              <p className="text-muted text-sm">Your program is ready.</p>
            </div>
            <Choice icon={Link2} title="Share Link" onClick={() => setMode('share')}
              text="No TV or Wi-Fi? Share a link and everyone follows the songs' lyrics on their own phone. It works for today only." />
            <Choice icon={Airplay} title="Screen Mirroring (AirPlay)" onClick={() => setMode('mirror')}
              text={`This ${device} shows the slides full screen and is mirrored to the TV. Your phone is the remote: the program, song structure, Next and Back.`} />
            <Choice icon={Cable} title="Wired (HDMI / USB-C)" onClick={() => setMode('wired')}
              text={tv.native ? `The TV shows only the slide; this ${device} keeps the controller.`
                : 'Choose which connected display is the Audience screen and which is the Stage screen. This screen keeps the controller.'} />
            <button onClick={() => onContinue([])} className="w-full text-sm text-accent-light hover:underline">No screen yet? Open the controller to rehearse</button>
          </>}

          {mode === 'share' && <>
            <div className="text-center space-y-1">
              <h2 className="text-xl font-semibold">Share Link</h2>
              <p className="text-muted text-sm">Send this link to your team or the room — they'll see each song's lyrics on their phone.</p>
            </div>
            <div className="card"><ShareLinkPanel setId={setId} /></div>
            <ul className="space-y-2">
              <Bullet>Text it, post it in your group chat, or put the QR code on a screen or sheet of paper to scan.</Bullet>
              <Bullet>Changes to the set today show up on their phones within a couple of minutes.</Bullet>
              <Bullet>The link stops working after the day of the set.</Bullet>
            </ul>
          </>}

          {mode === 'mirror' && <>
            <div className="text-center space-y-1">
              <h2 className="text-xl font-semibold">Screen Mirroring</h2>
              <p className="text-muted text-sm">Mirror this {device} to the TV, then pair your phone as the remote.</p>
            </div>
            <Step n={1} title="Mirror to the TV">
              <ul className="space-y-2">
                {tv.native
                  ? <Bullet>Open <W>Control Center</W> → <W>Screen Mirroring</W> → choose your TV (same Wi-Fi as the TV).</Bullet>
                  : <Bullet>On a Mac: <W>Control Center</W> in the menu bar → <W>Screen Mirroring</W> → your TV. On Windows: <W>Windows key + K</W> (or use an HDMI cable set to Duplicate).</Bullet>}
              </ul>
            </Step>
            <Step n={2} title="Pair your phone as the remote">
              <div className="flex flex-col sm:flex-row items-center gap-5">
                <RemoteQR setId={setId} size={150} />
                <ul className="space-y-2 flex-1">
                  <Bullet>Scan with the phone's camera. The remote shows the <W>program</W>, each song's <W>structure</W>, and <W>Next</W>, <W>Back</W>, <W>Blank</W> and <W>Loop</W>.</Bullet>
                  <li><RemoteStatus connected={remoteConnected} /></li>
                </ul>
              </div>
            </Step>
            <p className="text-center text-xs text-muted">When the phone connects, this screen switches to the full-screen slide. Press Esc (or tap the top-left corner) for the controller.</p>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => onContinue([])} className="btn-ghost border border-border rounded-lg py-3 text-sm font-medium">Use the controller</button>
              <button onClick={onMirror} className="btn-primary py-3 flex items-center justify-center gap-2">Show the slide <ArrowRight size={16} /></button>
            </div>
          </>}

          {mode === 'wired' && <>
            <div className="text-center space-y-1">
              <h2 className="text-xl font-semibold">Wired displays</h2>
              <p className="text-muted text-sm">Choose what each display shows.</p>
            </div>
            {tv.native ? (
              <Step n={1} title="Connect the TV">
                <ul className="space-y-2">
                  <Bullet>Plug the TV into the {device} with a <W>USB-C to HDMI adapter</W>. It shows <W>only the slide</W>; this {device} keeps the controller.</Bullet>
                </ul>
                <TvStatus tv={tv} />
              </Step>
            ) : <>
              <Step n={1} title="Connect your displays">
                <ul className="space-y-2">
                  <Bullet>Plug the projector or TV into the computer (<W>HDMI</W> or <W>USB-C</W>) and set it to <W>extend</W> the desktop, not mirror it.</Bullet>
                </ul>
              </Step>
              <Step n={2} title="Choose what each display shows">
                {displays.supported ? (
                  displays.screens.length ? <DisplayList displays={displays} /> : (
                    <div className="space-y-2">
                      <button onClick={displays.find} className="btn-primary w-full py-2.5 flex items-center justify-center gap-2"><MonitorPlay size={16} /> Find my displays</button>
                      <p className="text-xs text-muted">Your browser asks once to allow window management, so StaffList can open a window on each display.</p>
                    </div>
                  )
                ) : (
                  <div className="space-y-2">
                    <p className="text-sm text-muted">This browser can't see your displays (Chrome and Edge can). Open the windows here, drag each one to its display, then click it to go full screen.</p>
                    <div className="grid grid-cols-2 gap-2">
                      <button onClick={() => openScreens(setId, [{ role: 'audience' }])} className="btn-ghost border border-border rounded-lg py-2.5 text-sm">Open Audience window</button>
                      <button onClick={() => openScreens(setId, [{ role: 'stage' }])} className="btn-ghost border border-border rounded-lg py-2.5 text-sm">Open Stage window</button>
                    </div>
                  </div>
                )}
                {displays.error && <p className="text-xs text-amber-300">{displays.error}</p>}
                {displays.supported && displays.screens.length === 1 && (
                  <p className="text-sm text-muted">Only this display is connected. Plug in the projector or TV; it appears here by itself.</p>
                )}
              </Step>
              <Step n={3} title="Run the service from here">
                <ul className="space-y-2">
                  <Bullet><W>Audience</W> shows only the slide; <W>Stage</W> shows the current and next slide for the singers and band. Click each window once to make it full screen.</Bullet>
                  <Bullet>Pair a phone as a remote any time from <W>Remote</W> at the top of the controller.</Bullet>
                </ul>
              </Step>
            </>}
            <button onClick={startWired} className="btn-primary w-full flex items-center justify-center gap-2 py-3 text-base">
              Start Presenting <ArrowRight size={18} />
            </button>
          </>}
        </div>
      </div>
    </div>
  )
}

// Screen Mirroring: the slide full screen on this device (mirrored to the TV); a phone is the
// remote. Click / tap the right of the screen for next, the left for back; Esc for the controller.
function MirrorSlide({ slide, blank, fit, onPrev, onNext, onExit, remote }) {
  const [hint, setHint] = useState(true)
  useEffect(() => { const t = setTimeout(() => setHint(false), 4000); return () => clearTimeout(t) }, [])
  useEffect(() => { document.documentElement.requestFullscreen?.().catch(() => {}) ; return () => { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}) } }, [])
  return (
    <div className="fixed inset-0 z-[65] bg-black flex items-center justify-center select-none" style={{ cursor: 'none' }}
      onClick={e => { setHint(false); (e.clientX < window.innerWidth / 3 ? onPrev : onNext)() }}>
      <div className="w-full max-h-full aspect-video" style={{ maxWidth: 'calc(100vh * 16 / 9)' }}>
        {!blank && <SlideThumb slide={slide} live={false} onClick={() => {}} large fit={fit} className="!border-0 !rounded-none !shadow-none pointer-events-none" />}
      </div>
      <button onClick={e => { e.stopPropagation(); onExit() }} aria-label="Back to the controller"
        className="fixed top-0 left-0 w-16 h-16 opacity-0 focus:opacity-100" />
      {hint && <p className="fixed bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-white/10 px-4 py-1.5 text-xs text-white/60">
        {remote ? 'Phone remote connected · ' : 'Click the edges to move · '}Esc for the controller
      </p>}
    </div>
  )
}

// ─── Slide thumbnail ──────────────────────────────────────────────────────────

// `fit` is the song's text size in container units (cqw/cqh), so previews match the TV.
function SlideThumb({ slide, live, onClick, className = '', large = false, fit = null }) {
  const lines = slide?.lines || []
  return (
    <button
      onClick={onClick}
      style={{ containerType: 'size' }}
      className={`w-full h-full rounded-xl bg-black border-2 flex flex-col items-center justify-center overflow-hidden transition-all ${
        live ? 'border-red-500/70 shadow-[0_0_20px_rgba(239,68,68,0.15)]' : 'border-border hover:border-[#555]'
      } ${className}`}
    >
      {slide?.image ? (
        <img src={slide.image} alt="" className="w-full h-full object-contain" draggable={false} />
      ) : slide?.type === 'welcome' ? (
        <TitleSlide title={slide.title} subtitle={slide.subtitle} style={slide.style} unit="cqw" />
      ) : slide ? (
        <div className="text-center w-full" style={{ fontSize: fit || '6cqw' }}>
          {lines.map((line, i) => (
            <div key={i} style={{ marginTop: i ? '0.5em' : 0 }}>
              <p className="text-white font-bold leading-snug whitespace-nowrap">{line}</p>
              {slide.subs?.[i] && <p className="text-gray-400 font-bold leading-snug whitespace-nowrap" style={{ fontSize: '0.55em' }}>[{slide.subs[i]}]</p>}
            </div>
          ))}
          {lines.length === 0 && <p className="text-gray-700 italic" style={{ fontSize: large ? '1rem' : '10px' }}>Blank</p>}
        </div>
      ) : (
        <p className="text-gray-700 text-xs">—</p>
      )}
    </button>
  )
}

// ─── Item type icons ──────────────────────────────────────────────────────────

const ITEM_ICONS = { song: Music, welcome: Star, announcement: Megaphone, media: FolderOpen }
const ITEM_COLORS = {
  song: 'text-accent-light', welcome: 'text-yellow-400',
  announcement: 'text-orange-400', media: 'text-purple-400',
}

// ─── Slide matrix (bottom) ───────────────────────────────────────────────────

// All slides of one item in a grid. `focus` = { idx, n } scrolls that slide's row to the top
// (used by the section buttons); otherwise the live slide is kept in view.
function SlideMatrix({ group, current, blank, onGo, fits, focus, mode = 'tiles' }) {
  const boxRef = useRef(null)

  // Bring idx's row to the top of the grid. Scrolling stops on its own once the end of the
  // song is in view, so further Nexts just move the highlight.
  const scrollToIdx = (idx) => {
    const box = boxRef.current
    const cell = box?.querySelector(`[data-idx="${idx}"]`)
    if (!box || !cell) return
    const top = Math.min(Math.max(0, cell.offsetTop - 12), box.scrollHeight - box.clientHeight)
    if (Math.abs(box.scrollTop - top) > 2) box.scrollTo({ top, behavior: 'smooth' })
  }
  useEffect(() => { if (focus) scrollToIdx(focus.idx) }, [focus?.n])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scrollToIdx(current) }, [current, group?.itemId, mode])  // eslint-disable-line react-hooks/exhaustive-deps

  if (!group) return <div className="flex-1 min-h-0" />
  const Icon = ITEM_ICONS[group.type] || Layers

  return (
    <div ref={boxRef} className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-6 select-none relative">
      {mode === 'text' ? (
        // Text mode: just the words, large and readable, like ProPresenter's text view
        <div className="grid gap-2.5 grid-cols-2 md:grid-cols-3 xl:grid-cols-4">
          {group.slides.map(s => {
            const live = s.idx === current && !blank
            return (
              <button key={s.idx} data-idx={s.idx} onClick={() => onGo(s.idx)}
                className={`relative flex flex-col justify-start text-center rounded-lg border-2 px-3 pt-2 pb-3 transition-colors ${
                  live ? 'border-red-500/70 bg-red-500/10' : 'border-border bg-[#1a1a1a] hover:border-[#555]'}`}>
                <div className="w-full flex items-center gap-2 mb-1.5">
                  <span className={`text-[10px] font-semibold uppercase tracking-wider ${live ? 'text-red-400' : 'text-gray-500'}`}>{s.label || '\u00a0'}</span>
                  <span className="ml-auto text-[10px] text-gray-600">{s.idx + 1}</span>
                </div>
                {s.image ? (
                  <img src={s.image} alt="" className="w-full aspect-video object-contain bg-black rounded" draggable={false} />
                ) : s.type === 'welcome' ? (
                  <p className="text-[15px] font-bold text-white leading-snug">{s.title}{s.subtitle ? <span className="block text-sm font-semibold text-gray-400">{s.subtitle}</span> : null}</p>
                ) : (s.lines || []).length ? (
                  <div className="space-y-1">
                    {s.lines.map((line, i) => (
                      <div key={i}>
                        <p className="text-[15px] font-bold text-white leading-snug">{line}</p>
                        {s.subs?.[i] && <p className="text-xs font-semibold text-gray-400 leading-snug">[{s.subs[i]}]</p>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm italic text-gray-600">Blank</p>
                )}
              </button>
            )
          })}
        </div>
      ) : (
      <div className="grid gap-2.5 grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
        {group.slides.map(s => {
          const live = s.idx === current && !blank
          return (
            <div key={s.idx} data-idx={s.idx} className="relative aspect-video">
              <SlideThumb slide={s} live={live} onClick={() => onGo(s.idx)} fit={fits[s.itemId]} className="!rounded-lg" />
              {s.label && (
                <span className="absolute top-1 left-1.5 text-[9px] font-semibold uppercase tracking-wider text-gray-400 bg-black/70 px-1 rounded pointer-events-none">{s.label}</span>
              )}
              {live && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500 pointer-events-none" />}
              <span className="absolute bottom-1 right-1.5 text-[9px] text-gray-600 pointer-events-none">{s.idx + 1}</span>
            </div>
          )
        })}
      </div>
      )}
      {group.slides.length === 0 && (
        <p className="text-xs text-muted flex items-center gap-1.5"><Icon size={13} /> No slides</p>
      )}
    </div>
  )
}

// ─── Main Controller ──────────────────────────────────────────────────────────

const LOOP_SECS = 6   // Loop button: seconds per slide

export default function Controller() {
  const { present } = useUpgrade()
  const { setId } = useParams()
  // Presenting is Solo and up (the Present button explains it; this covers a saved link).
  if (!present && setId !== 'mock') return <ProOnly setId={setId} />
  return <ControllerInner />
}

function ProOnly({ setId }) {
  const navigate = useNavigate()
  const { requirePresent } = useUpgrade()
  return (
    <div className="flex h-full items-center justify-center p-6 bg-[#0a0a0a]">
      <div className="max-w-sm text-center space-y-3">
        <p className="font-semibold">Presenting is part of Solo and Pro</p>
        <p className="text-sm text-muted">Your team is on the Free plan.</p>
        <div className="flex gap-2 justify-center">
          <button onClick={() => requirePresent('Presenting')} className="btn-primary text-sm">See the plans</button>
          <button onClick={() => navigate(`/sets/${setId}`)} className="btn-ghost text-sm border border-border rounded-lg">Back to the set</button>
        </div>
      </div>
    </div>
  )
}

function ControllerInner() {
  const { setId } = useParams()
  const navigate = useNavigate()
  const [slides, setSlides]       = useState([])
  const [current, setCurrent]     = useState(0)
  const [blank, setBlank]         = useState(false)
  const [setName, setSetName]     = useState('')
  const [connected, setConnected] = useState(false)
  const [selectedGroupId, setSelectedGroupId] = useState(null)
  const [gridMode, setGridMode] = useState(() => { try { return localStorage.getItem('controller-grid-mode') || 'tiles' } catch { return 'tiles' } })
  const chooseGridMode = m => { setGridMode(m); try { localStorage.setItem('controller-grid-mode', m) } catch { /* ignore */ } }
  // Loop: advance through the current item's slides every LOOP_SECS seconds, back to its first slide after the last
  const [looping, setLooping] = useState(false)
  const loopingRef = useRef(false)
  loopingRef.current = looping
  // Phone remote and Screen Mirroring
  const [remoteConnected, setRemoteConnected] = useState(false)
  const [mirroring, setMirroring] = useState(false)
  // The Now Showing / Up Next row can be folded away for more room for the slides.
  const [previewsCollapsed, setPreviewsCollapsed] = useState(() => { try { return localStorage.getItem('stafflist.previewsCollapsed') === '1' } catch { return false } })
  const togglePreviews = () => setPreviewsCollapsed(c => { try { localStorage.setItem('stafflist.previewsCollapsed', c ? '0' : '1') } catch { /* ignore */ } return !c })
  const [showRemote, setShowRemote] = useState(false)
  const [screens, setScreens] = useState([])   // wired Audience / Stage windows, to reopen
  const displays = useDisplays()
  const [stripFocus, setStripFocus] = useState(null)   // { idx, n }: scroll the strip so idx comes first
  const channelRef = useRef(null)
  const currentRef = useRef(0), blankRef = useRef(false)
  currentRef.current = current
  blankRef.current = blank

  // iPad / iPhone app: the TV is a second screen showing only the slide (see lib/externalDisplay)
  const [tv, setTv] = useState(() => ({ native: hasNativeDisplay(), connected: false, name: '' }))
  useEffect(() => {
    if (!tv.native || setId === 'mock') return
    showOnDisplay(`${window.location.origin}/present/${setId}?tv=1`)   // shown now, or when a TV connects
    displayStatus().then(st => setTv(t => ({ ...t, ...st })))
    const off = onDisplayChange(st => setTv(t => ({ ...t, ...st })))
    return () => { off(); hideDisplay() }
  }, [tv.native, setId])

  useEffect(() => {
    async function load() {
      if (setId === 'mock') {
        setSetName('Sunday Morning — March 23')
        const mockSong = {
          id: 'mock-song-1', title: 'Holy Forever', artist: 'Bethel Music', lines_per_slide: 2,
          raw_lyrics: '[Verse 1]\nA thousand generations falling down in worship\nTo sing the song of ages to the Lamb\n\n[Chorus]\nHoly forever\nA story never ending\nHoly forever\nTo sing Your praise unceasing',
          slides: [],
        }
        const mockItems = [
          { id: 'i1', type: 'welcome',      position: 0, content: { title: 'Welcome', subtitle: "Glad you're here!" } },
          { id: 'i2', type: 'song',         position: 1, content: { song_id: 'mock-song-1', song_title: 'Holy Forever' } },
          { id: 'i3', type: 'announcement', position: 2, content: { title: 'Announcements', slides: [{ lines: ['Join us for small groups', 'Every Wednesday at 7pm'] }] } },
          { id: 'i4', type: 'blank',        position: 3, content: {} },
        ]
        setSlides(buildPresentationSlides(mockItems, [mockSong]))
        return
      }

      const [{ data: setData }, { data: items }] = await Promise.all([
        supabase.from('sets').select('name').eq('id', setId).single(),
        supabase.from('set_items').select('*').eq('set_id', setId).order('position'),
      ])
      setSetName(setData?.name || '')
      const songIds = (items || []).filter(i => i.type === 'song').map(i => i.content?.song_id).filter(Boolean)
      let songs = []
      if (songIds.length) {
        const { data } = await supabase.from('songs').select('*').in('id', songIds)
        songs = data || []
      }
      setSlides(buildPresentationSlides(items || [], songs))
    }
    load()
  }, [setId])

  // Group slides by item
  const groups = useMemo(() => {
    const result = []
    for (let i = 0; i < slides.length; i++) {
      const s = slides[i]
      const last = result[result.length - 1]
      if (last && last.itemId === s.itemId) {
        last.slides.push({ ...s, idx: i })
      } else {
        result.push({ itemId: s.itemId, itemTitle: s.itemTitle, type: s.type, firstIdx: i, slides: [{ ...s, idx: i }] })
      }
    }
    return result
  }, [slides])

  // Short section labels, the same everywhere: Verse 1 → V1, Chorus 2 → C2, Pre-Chorus → PC.
  const abbreviate = (label) => (label ? abbreviateLabel(label) : label)

  // The group containing the current slide
  const currentGroup = useMemo(
    () => groups.find(g => g.slides.some(s => s.idx === current)),
    [groups, current]
  )

  // The song's arrangement for this set, in order with repeats (V1 C V2 C B C): one button per section.
  const currentSections = useMemo(() => {
    if (!currentGroup) return []
    return currentGroup.slides.filter(s => s.label).map(s => ({ label: s.label, idx: s.idx }))
  }, [currentGroup])

  // One text size per item (song): longest line = 85% of the slide width. Container units for previews.
  const fits = useMemo(() => Object.fromEntries(groups.map(g => [g.itemId, groupFit(g.slides).fit('cqw', 'cqh')])), [groups])

  // Auto-select the active item in the strip when navigation changes
  useEffect(() => {
    if (currentGroup) setSelectedGroupId(currentGroup.itemId)
  }, [currentGroup?.itemId])

  // Supabase Realtime channel — persists for the session
  useEffect(() => {
    const ch = openControlChannel(setId, {
      // A phone remote (/sets/:id/remote) moves the slides too: follow it.
      onControl: p => {
        if (p.type === 'GOTO' && Number.isInteger(p.index)) setCurrent(p.index)
        else if (p.type === 'LOOP' && typeof p.on === 'boolean') setLooping(p.on)
        else if (p.type === 'SYNC') {
          if (Number.isInteger(p.index)) setCurrent(p.index)
          if (typeof p.blank === 'boolean') setBlank(p.blank)
        }
      },
      onStatus: payload => {
        if (payload.type === 'STATUS') { if (Number.isInteger(payload.current)) setCurrent(payload.current); if (typeof payload.blank === 'boolean') setBlank(payload.blank) }
        // a presentation screen (or the TV) just opened: bring it to where we are
        else if (payload.type === 'HELLO') {
          ch.sendControl({ type: 'SYNC', index: currentRef.current, blank: blankRef.current })
          if (payload.role === 'remote') {
            setRemoteConnected(true)
            ch.sendStatus({ type: 'STATUS', current: currentRef.current, blank: blankRef.current, looping: loopingRef.current })
          }
        }
      },
    })
    channelRef.current = ch
    return () => { ch.close(); channelRef.current = null }
  }, [setId])

  const send = useCallback((msg) => {
    channelRef.current?.sendControl(msg)
  }, [])

  const go = useCallback((idx) => {
    const clamped = Math.max(0, Math.min(idx, slides.length - 1))
    setCurrent(clamped)
    send({ type: 'GOTO', index: clamped })
  }, [slides.length, send])

  const toggleBlank = useCallback(() => {
    setBlank(b => !b)
    send({ type: 'BLANK' })
  }, [send])

  // Loop timer: restarts on every slide change, so moving by hand carries on looping from there.
  // Paused while the screen is blanked; does nothing on a one-slide item.
  useEffect(() => {
    if (!looping || blank || !currentGroup || currentGroup.slides.length < 2) return
    const list = currentGroup.slides
    const at = list.findIndex(s => s.idx === current)
    const t = setTimeout(() => go(list[(at + 1) % list.length].idx), LOOP_SECS * 1000)
    return () => clearTimeout(t)
  }, [looping, blank, current, currentGroup, go])

  useEffect(() => {
    channelRef.current?.sendStatus({ type: 'STATUS', current: currentRef.current, blank: blankRef.current, looping })
  }, [looping])

  const handleDisconnect = useCallback(() => {
    send({ type: 'EXIT' })
    navigate(`/sets/${setId}`)
  }, [send, navigate, setId])

  useEffect(() => {
    const handler = (e) => {
      if (!connected) return
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === ' ') go(current + 1)
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') go(current - 1)
      else if (e.key === 'b' || e.key === 'B') toggleBlank()
      else if (e.key === 'Escape') { if (mirroring) setMirroring(false); else handleDisconnect() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [current, go, toggleBlank, handleDisconnect, connected, mirroring])


  if (!connected) {
    return <ConnectStep setId={setId} setName={setName} tv={tv} remoteConnected={remoteConnected} displays={displays}
      onContinue={chosen => { setScreens(chosen || []); setConnected(true) }}
      onMirror={() => { setConnected(true); setMirroring(true) }}
      onBack={() => navigate(`/sets/${setId}`)} />
  }

  const curr = slides[current]
  const next = slides[current + 1]

  // Which section occurrence is live (the last one starting at or before the current slide)
  const activeSection = [...currentSections].reverse().find(sec => sec.idx <= current)
  const jumpToSection = idx => { go(idx); setStripFocus(f => ({ idx, n: (f?.n || 0) + 1 })) }

  const groupForGrid = groups.find(g => g.itemId === selectedGroupId) || currentGroup

  return (
    <div className="flex flex-col h-full bg-[#0a0a0a]">
      {mirroring && <MirrorSlide slide={curr} blank={blank} fit={curr ? fits[curr.itemId] : null} remote={remoteConnected}
        onPrev={() => go(current - 1)} onNext={() => go(current + 1)} onExit={() => setMirroring(false)} />}
      {showRemote && <RemoteDialog setId={setId} onClose={() => setShowRemote(false)} />}

      {/* Header */}
      <div className="flex items-center gap-2 px-4 h-[52px] border-b border-border shrink-0">
        <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
        <span className="text-xs text-red-400 font-semibold uppercase tracking-wide shrink-0">Live</span>
        <span className="text-muted shrink-0">·</span>
        <span className="font-medium text-sm truncate">{setName}</span>
        {tv.native && (
          <span title={tv.connected ? `TV: ${tv.name || 'connected'}` : 'No TV — Control Center → Screen Mirroring'}
            className={`ml-auto flex items-center gap-1.5 text-xs shrink-0 px-2 h-7 rounded-md border ${tv.connected ? 'border-green-500/40 text-green-400' : 'border-border text-muted'}`}>
            <Tv size={13} /> {tv.connected ? 'TV' : 'No TV'}
          </span>
        )}
        <div className={`${tv.native ? '' : 'ml-auto '}flex items-center gap-1.5 shrink-0`}>
          {screens.length > 0 && (
            <button onClick={() => openScreens(setId, screens)} title="Open the Audience and Stage windows again"
              className="flex items-center gap-1.5 text-xs px-2 h-7 rounded-md border border-border text-muted hover:text-[#f5f5f5]">
              <MonitorPlay size={13} /> <span className="hidden md:inline">Displays</span>
            </button>
          )}
          <button onClick={() => setMirroring(true)} title="Show the slide full screen here (for Screen Mirroring)"
            className="flex items-center gap-1.5 text-xs px-2 h-7 rounded-md border border-border text-muted hover:text-[#f5f5f5]">
            <Maximize size={13} /> <span className="hidden md:inline">Show Slide</span>
          </button>
          <button onClick={() => setShowRemote(true)} title="Use a phone as a remote"
            className={`flex items-center gap-1.5 text-xs px-2 h-7 rounded-md border ${remoteConnected ? 'border-green-500/40 text-green-400' : 'border-border text-muted hover:text-[#f5f5f5]'}`}>
            <QrCode size={13} /> <span className="hidden md:inline">Remote</span>
          </button>
        </div>
        <span className="text-xs text-muted shrink-0 hidden sm:inline">Slide {current + 1} of {slides.length}</span>
        <button onClick={handleDisconnect} className="btn-danger flex items-center gap-1.5 text-sm px-3 h-9 shrink-0 ml-auto sm:ml-0">
          <X size={14} /> End
        </button>
      </div>

      {/* Top row: Now Showing | Up Next | Run Order — equal slides; Run Order matches their height */}
      <div className="shrink-0 bg-[#1a1a1a] border-b border-border">
      {!previewsCollapsed && <div className="flex justify-center gap-3 px-4 pt-3 shrink-0">
        <section className="min-w-0 flex flex-col gap-1.5" style={{ flex: '1 1 0', maxWidth: 'calc(26vh * 16 / 9)' }}>
          <p className="text-xs font-semibold text-red-400 shrink-0 truncate">● {blank ? 'Screen Blanked' : 'Now Showing'}</p>
          <div className="w-full aspect-video">
            <SlideThumb slide={blank ? null : curr} live={!blank} onClick={() => {}} large fit={curr ? fits[curr.itemId] : null} />
          </div>
        </section>
        <section className="min-w-0 flex flex-col gap-1.5" style={{ flex: '1 1 0', maxWidth: 'calc(26vh * 16 / 9)' }}>
          <p className="text-xs font-semibold text-muted shrink-0 truncate">Up Next{next?.label ? ` · ${next.label}` : next && next.itemId !== curr?.itemId ? ` · ${next.itemTitle}` : ''}</p>
          <div className="w-full aspect-video">
            <SlideThumb slide={next} live={false} onClick={() => go(current + 1)} fit={next ? fits[next.itemId] : null} />
          </div>
        </section>
        <section className="w-[200px] lg:w-[250px] shrink-0 hidden md:flex flex-col gap-1.5">
          <p className="text-xs font-semibold text-muted shrink-0">Run Order</p>
          <div className="relative flex-1 min-h-0">
            <div className="absolute inset-0 overflow-y-auto rounded-xl border-2 border-border bg-[#242424]">
              {groups.map(group => {
                const isActive = currentGroup?.itemId === group.itemId
                const isSelected = selectedGroupId === group.itemId
                return (
                  <button key={group.itemId} onClick={() => { setSelectedGroupId(group.itemId); go(group.firstIdx) }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 border-b border-border text-left text-sm transition-colors ${
                      isActive ? 'bg-[#333] text-white font-semibold' : isSelected ? 'bg-card/30 text-muted' : 'text-muted hover:bg-card/30'}`}>
                    {isActive ? <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" /> : <span className="w-2 h-2 rounded-full border border-[#525252] shrink-0" />}
                    <span className="flex-1 truncate">{group.itemTitle}</span>
                    {isActive && <span className="text-[11px] text-red-400 shrink-0">{current - group.firstIdx + 1}/{group.slides.length}</span>}
                  </button>
                )
              })}
            </div>
          </div>
        </section>
      </div>}

      {/* Sections (left, for the thumb) | song title (center) | Blank, Back, Next (right) */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-3">
        <div className="flex items-center gap-1.5 overflow-x-auto min-w-0 [&::-webkit-scrollbar]:hidden" style={{ scrollbarWidth: 'none' }}>
          <button onClick={togglePreviews} aria-expanded={!previewsCollapsed}
            title={previewsCollapsed ? 'Show Now Showing and Up Next' : 'Hide Now Showing and Up Next for more room'}
            aria-label={previewsCollapsed ? 'Show Now Showing and Up Next' : 'Hide Now Showing and Up Next'}
            className="shrink-0 h-8 w-8 rounded-lg border border-border text-muted hover:text-[#f5f5f5] flex items-center justify-center">
            <ChevronUp size={15} className={`transition-transform ${previewsCollapsed ? 'rotate-180' : ''}`} />
          </button>
          {groupForGrid?.itemId === currentGroup?.itemId && currentSections.map(sec => (
            <button key={sec.idx} onClick={() => jumpToSection(sec.idx)} title={sec.label}
              className={`shrink-0 h-8 min-w-[2.5rem] max-w-[11rem] truncate px-2.5 rounded-lg border text-xs font-semibold transition-colors ${
                activeSection?.idx === sec.idx ? 'border-accent bg-accent/25 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5] hover:border-[#555]'}`}>
              {abbreviate(sec.label)}
            </button>
          ))}
        </div>
        <span className="text-sm font-semibold truncate max-w-[16rem] text-center">{groupForGrid?.itemTitle}</span>
        <div className="flex justify-end gap-1.5">
          <button onClick={() => setLooping(l => !l)} aria-pressed={looping}
            title={looping ? 'Stop looping' : `Loop this item's slides every ${LOOP_SECS} seconds`}
            className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors ${looping ? 'border-accent bg-accent/25 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5] hover:border-[#555]'}`}>
            <Repeat size={14} /> Loop
          </button>
          <button onClick={toggleBlank} title="Blank the screen (B)"
            className={`h-8 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors ${blank ? 'border-white bg-white/10 text-white' : 'border-border text-muted hover:text-[#f5f5f5] hover:border-[#555]'}`}>
            <XSquare size={14} /> {blank ? 'Unblank' : 'Blank'}
          </button>
          <div className="flex rounded-lg border border-border overflow-hidden">
            {[['tiles', LayoutGrid, 'Tile view'], ['text', AlignLeft, 'Text view']].map(([m, I, t]) => (
              <button key={m} onClick={() => chooseGridMode(m)} title={t} aria-label={t} aria-pressed={gridMode === m}
                className={`h-8 w-10 flex items-center justify-center transition-colors ${gridMode === m ? 'bg-accent/25 text-accent-light' : 'text-muted hover:text-[#f5f5f5]'}`}>
                <I size={15} />
              </button>
            ))}
          </div>
          <button onClick={() => go(current - 1)} disabled={current === 0} aria-label="Previous slide"
            className="h-8 min-w-[2.5rem] px-2.5 rounded-lg border border-border text-muted hover:text-[#f5f5f5] hover:border-[#555] flex items-center justify-center transition-colors disabled:opacity-30"><ChevronLeft size={16} /></button>
          <button onClick={() => go(current + 1)} disabled={current >= slides.length - 1} aria-label="Next slide"
            className="h-8 min-w-[2.5rem] px-2.5 rounded-lg border border-accent bg-accent/25 text-accent-light hover:bg-accent/35 flex items-center justify-center transition-colors disabled:opacity-30"><ChevronRight size={16} /></button>
        </div>
      </div>
      </div>

      {/* Slide grid */}
      <SlideMatrix group={groupForGrid} current={current} blank={blank} onGo={go} fits={fits} focus={stripFocus} mode={gridMode} />
    </div>
  )
}
