import { useState, useEffect, useRef, useMemo } from 'react'
import { ClipboardCheck } from 'lucide-react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { useChurch } from '../../contexts/ChurchContext'
import { useUpgrade, locked } from '../../contexts/UpgradeContext'
import { aiFetch } from '../../lib/ai'
import { parseKey, formatKey, transposeKeyOptions, hasChords, transposeChart } from '../../lib/chords'
import { reconcileChart, replaceSectionInRaw, lyricsFromChart } from '../../lib/chart'
import { parseChordPro, looksLikeChordPro } from '../../lib/chordpro'
import ArrangementBuilder from './ArrangementBuilder'
import { LeaderNoteSheet, writeLeaderNote } from './SongNotes'
import { leaderNoteOf } from '../../lib/songNotes'
import { looksNonEnglish, guessLanguage } from '../../lib/language'
import { translationForSlides } from '../../lib/translationLines'
import { breakFor, isLong, lineKey, slideTextSize, SMALL_TEXT } from '../../lib/lineBreaks'
import { REVIEW_CHECKS, newReview, reviewHints } from '../../lib/songReview'
import { THEMES, OCCASIONS, LANGUAGES, DEFAULT_LIBRARY_LANGUAGE, songThemes, songOccasions } from '../../lib/songTags'
import {
  X, Wand2, Plus, Trash2, SplitSquareHorizontal,
  ArrowUp, ArrowDown, ArrowLeft, ArrowRight, Search, Loader2, Lock,
  ChevronDown, Tag, Sparkles, ListOrdered, Check, Music2, ChevronRight, Youtube, ExternalLink, FileUp, Save, Star, Languages, Play, Pencil, NotebookPen, StickyNote,
} from 'lucide-react'

// ─── Add Key: pick a key and a note (e.g. "Male key", "Sunday team") ───────────
function AddKeyDialog({ songKey, existing, editing, note: startNote, saving, onClose, onSave, preferred, onPreferred, onRemove }) {
  const songMode = parseKey(songKey)?.mode || 'Major'
  const [mode, setMode] = useState(editing ? (parseKey(editing)?.mode || songMode) : songMode)
  const options = editing ? [editing] : transposeKeyOptions(songKey, mode).filter(k => !existing.includes(k))
  const [key, setKey] = useState(editing || '')
  const [note, setNote] = useState(startNote || '')
  const short = k => k.replace(/ Major$/, '').replace(/ Minor$/, 'm')
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70" onClick={onClose}>
      <div className="bg-surface border border-border rounded-2xl w-full max-w-sm p-4 space-y-3" onClick={e => e.stopPropagation()} role="dialog" aria-label={editing ? 'Edit key' : 'Add a key'}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">{editing ? `Key of ${short(editing)}` : 'Add a Key'}</h3>
          <button onClick={onClose} className="btn-ghost p-1.5 rounded-lg" aria-label="Close"><X size={16} /></button>
        </div>
        {!editing && (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted">Key</span>
              <div className="ml-auto flex rounded-lg border border-border overflow-hidden text-xs">
                {['Major', 'Minor'].map(m => (
                  <button key={m} type="button" onClick={() => { setMode(m); setKey('') }}
                    className={`px-2.5 h-7 ${mode === m ? 'bg-accent/20 text-accent-light' : 'text-muted hover:text-[#f5f5f5]'}`}>{m}</button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-6 gap-1">
              {options.map(k => (
                <button key={k} type="button" onClick={() => setKey(k)} aria-pressed={key === k}
                  className={`h-9 rounded-lg border text-sm font-semibold transition-colors ${key === k ? 'border-accent bg-accent/20 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5] hover:border-accent/40'}`}>{short(k)}</button>
              ))}
            </div>
            {!options.length && <p className="text-[11px] text-muted">Every {mode.toLowerCase()} key is already added.</p>}
          </div>
        )}
        <div>
          <label className="label !mb-1">Note</label>
          <input className="input" value={note} onChange={e => setNote(e.target.value)} placeholder="e.g. Male key · Sunday team · Youth" autoFocus={!!editing}
            onKeyDown={e => { if (e.key === 'Enter' && key) onSave(key, note) }} />
        </div>
        <button type="button" disabled={!key || saving} onClick={() => onSave(key, note)}
          className="btn-primary w-full flex items-center justify-center gap-1.5 disabled:opacity-40">
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} {editing ? 'Save Note' : 'Save Key'}
        </button>
        {editing && (onPreferred || onRemove) && (
          <div className="flex items-center gap-2 pt-1">
            {onPreferred && (preferred
              ? <span className="text-xs text-accent-light flex items-center gap-1"><Star size={12} fill="currentColor" /> Preferred key</span>
              : <button type="button" onClick={onPreferred} className="h-8 px-3 rounded-lg border border-border text-xs text-muted hover:text-accent-light hover:border-accent/40 flex items-center gap-1"><Star size={12} /> Make preferred</button>)}
            {onRemove && <button type="button" onClick={onRemove} className="ml-auto h-8 px-3 rounded-lg text-xs text-muted hover:text-red-400 flex items-center gap-1"><Trash2 size={12} /> Remove key</button>}
          </div>
        )}
      </div>
    </div>
  )
}

const ytIdOf = url => (url || '').match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/)?.[1] || ''

// A label column and its fields beside it, to keep each section compact.
function FieldRow({ label, children, top = false }) {
  return (
  <div className={`grid grid-cols-[5.5rem_minmax(0,1fr)] sm:grid-cols-[7rem_minmax(0,1fr)] gap-x-3 py-2 ${top ? 'items-start' : 'items-center'}`}>
    <p className={`text-[11px] font-semibold uppercase tracking-wider text-muted ${top ? 'pt-1.5' : ''}`}>{label}</p>
    <div className="min-w-0">{children}</div>
  </div>
  )
}
function Chip({ on, onClick, tone = 'accent', children, onRemove, removeLabel }) {
  return (
  <span className={`inline-flex items-center h-7 rounded-full border text-xs transition-colors ${
    on ? (tone === 'amber' ? 'border-amber-500/60 bg-amber-500/15 text-amber-200' : 'border-accent bg-accent/20 text-accent-light')
       : 'border-border text-muted hover:text-[#f5f5f5] hover:border-[#555]'}`}>
    <button type="button" aria-pressed={on} onClick={onClick} className={`h-full flex items-center gap-1 ${onRemove ? 'pl-2.5 pr-1' : 'px-2.5'}`}>
      {on && <Check size={11} />}{children}
    </button>
    {onRemove && (
      <button type="button" onClick={onRemove} aria-label={removeLabel} title="Delete" className="h-full pr-2 pl-0.5 text-current opacity-60 hover:opacity-100 hover:text-red-400"><X size={11} /></button>
    )}
  </span>
  )
}

// ─── Wizard steps ─────────────────────────────────────────────────────────────
const STEPS = [
  { num: 1, label: 'Chord Chart' },
  { num: 2, label: 'Slides'      },
  { num: 3, label: 'Details'     },
]

// ─── Chord chart data ─────────────────────────────────────────────────────────
const KEY_ROOTS = ['C', 'D', 'E', 'F', 'G', 'A', 'B']
// Maps (root, accidental) → DIATONIC key string
const DIATONIC_KEY_MAP = {
  C: { '': 'C', '#': 'C#/Db', b: null    },
  D: { '': 'D', '#': 'Eb',    b: 'C#/Db' },
  E: { '': 'E', '#': null,    b: 'Eb'    },
  F: { '': 'F', '#': 'F#/Gb', b: null    },
  G: { '': 'G', '#': 'Ab',    b: 'F#/Gb' },
  A: { '': 'A', '#': 'Bb',    b: 'Ab'    },
  B: { '': 'B', '#': null,    b: 'Bb'    },
}
const NUMERALS = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°']
const DIATONIC = {
  'C':     ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim'],
  'C#/Db': ['Db', 'Ebm', 'Fm', 'Gb', 'Ab', 'Bbm', 'Cdim'],
  'D':     ['D', 'Em', 'F#m', 'G', 'A', 'Bm', 'C#dim'],
  'Eb':    ['Eb', 'Fm', 'Gm', 'Ab', 'Bb', 'Cm', 'Ddim'],
  'E':     ['E', 'F#m', 'G#m', 'A', 'B', 'C#m', 'D#dim'],
  'F':     ['F', 'Gm', 'Am', 'Bb', 'C', 'Dm', 'Edim'],
  'F#/Gb': ['F#', 'G#m', 'A#m', 'B', 'C#', 'D#m', 'Fdim'],
  'G':     ['G', 'Am', 'Bm', 'C', 'D', 'Em', 'F#dim'],
  'Ab':    ['Ab', 'Bbm', 'Cm', 'Db', 'Eb', 'Fm', 'Gdim'],
  'A':     ['A', 'Bm', 'C#m', 'D', 'E', 'F#m', 'G#dim'],
  'Bb':    ['Bb', 'Cm', 'Dm', 'Eb', 'F', 'Gm', 'Adim'],
  'B':     ['B', 'C#m', 'D#m', 'E', 'F#', 'G#m', 'A#dim'],
}
const NOTE_OPTIONS = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
// "+ Add" row that turns into a small text box (Enter or tapping away adds it).
function AddRow({ placeholder, onAdd, list, label = 'Add' }) {
  const [open, setOpen] = useState(false)
  const [val, setVal] = useState('')
  const done = () => { const v = val.trim(); if (v) onAdd(v); setVal(''); setOpen(false) }
  return open ? (
    <input autoFocus list={list} className="input !h-8 !py-0 !px-2 text-xs" placeholder={placeholder}
      value={val} onChange={e => setVal(e.target.value)} onBlur={done}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done() } if (e.key === 'Escape') { setVal(''); setOpen(false) } }} />
  ) : (
    <button type="button" onClick={() => setOpen(true)}
      className="w-full flex items-center gap-1.5 px-2 h-8 rounded-lg border border-dashed border-border text-xs text-muted hover:text-[#f5f5f5]">
      <Plus size={11} /> {label}
    </button>
  )
}

const PRESET_LABELS = [
  'Verse 1', 'Verse 2', 'Verse 3', 'Verse 4',
  'Chorus', 'Pre-Chorus', 'Bridge', 'Outro', 'Intro', 'Tag',
]

// ─── Progress stepper ─────────────────────────────────────────────────────────
// Needs Review: one chip per check (tap to tick or untick), hints for what probably needs work,
// and Mark as Ready.
function ReviewBar({ review, step, hints, onToggle, onJump, onReady, saving }) {
  const checks = review.checks || {}
  const done = REVIEW_CHECKS.filter(c => checks[c.key]).length
  const all = done === REVIEW_CHECKS.length
  const here = REVIEW_CHECKS.filter(c => c.step === step).flatMap(c => hints[c.key] || [])
  return (
    <div className="px-4 py-2 border-b border-amber-500/30 bg-amber-500/[0.07] shrink-0 space-y-1.5">
      <div className="flex items-center gap-2 flex-wrap">
        <ClipboardCheck size={15} className="text-amber-300 shrink-0" />
        <span className="text-sm font-medium">Needs review</span>
        <span className="text-xs text-muted">{done} of {REVIEW_CHECKS.length} checked</span>
        <div className="flex flex-wrap gap-1 ml-1">
          {REVIEW_CHECKS.map(c => {
            const on = !!checks[c.key], warn = (hints[c.key] || []).length > 0
            return (
              <span key={c.key} className="inline-flex">
                <button onClick={() => onToggle(c.key)} aria-pressed={on} title={`${c.hint}${warn ? ` — ${hints[c.key].join('; ')}` : ''}`}
                  className={`h-6 pl-1.5 pr-2 rounded-l-full border text-[11px] font-medium flex items-center gap-1 transition-colors ${
                    on ? 'border-green-500/50 bg-green-500/15 text-green-300' : 'border-border text-muted hover:text-[#f5f5f5]'}`}>
                  <span className={`w-3 h-3 rounded-sm border flex items-center justify-center ${on ? 'border-green-400 bg-green-500/40' : 'border-muted'}`}>
                    {on && <Check size={9} />}
                  </span>
                  {c.label}
                  {warn && !on && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-label="may need attention" />}
                </button>
                <button onClick={() => onJump(c.step)} title={`Go to ${c.label}`} aria-label={`Go to ${c.label}`}
                  className="h-6 px-1 rounded-r-full border border-l-0 border-border text-muted hover:text-[#f5f5f5]"><ChevronRight size={11} /></button>
              </span>
            )
          })}
        </div>
        <button onClick={onReady} disabled={saving}
          className={`ml-auto h-7 px-3 rounded-full text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 ${
            all ? 'bg-accent text-white hover:bg-accent/90' : 'border border-border text-muted hover:text-[#f5f5f5]'}`}>
          <Check size={13} /> Mark as Ready
        </button>
      </div>
      {here.length > 0 && <p className="text-xs text-amber-200/90">Check: {here.join(' · ')}</p>}
    </div>
  )
}

function Stepper({ current, maxReached, isNew, onSelect }) {
  const canGo = n => !isNew || n <= maxReached
  // Five equal columns so the bubbles are evenly spaced at any width; each line runs from
  // one bubble's edge to the next one's.
  return (
    <div className="grid grid-cols-5 px-2 sm:px-4 py-3 border-b border-border bg-card/50 shrink-0">
      {STEPS.map((s, i) => (
        <div key={s.num} className="relative flex justify-center min-w-0">
          {i < STEPS.length - 1 && (
            <div aria-hidden="true" className={`absolute top-3 left-[calc(50%+16px)] right-[calc(-50%+16px)] h-px transition-colors ${canGo(s.num + 1) ? 'bg-accent/60' : 'bg-border'}`} />
          )}
          <button type="button" onClick={() => canGo(s.num) && onSelect(s.num)} disabled={!canGo(s.num)}
            className="relative flex flex-col items-center gap-0.5 group disabled:cursor-default">
            <div className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold transition-colors ${
              s.num === current ? 'bg-accent text-white ring-2 ring-accent/40' :
              (!isNew || s.num < current) && canGo(s.num) ? 'bg-accent/20 border-2 border-accent text-accent-light group-hover:bg-accent/30' :
              'bg-card border border-border text-muted'
            }`}>
              {s.num !== current && canGo(s.num) && (!isNew ? false : s.num < current) ? <Check size={11} /> : s.num}
            </div>
            <span className={`text-[9px] tracking-wide uppercase font-medium transition-colors ${
              s.num === current ? 'text-accent-light' :
              canGo(s.num) ? 'text-[#aaa] group-hover:text-[#f5f5f5]' : 'text-muted/50'
            }`}>{s.label}</span>
          </button>
        </div>
      ))}
    </div>
  )
}

// ─── Label picker (slide preview label) ───────────────────────────────────────
function LabelPicker({ onSelect, onClose }) {
  const [custom, setCustom] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    const h = e => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [onClose])
  return (
    <div ref={ref} className="absolute left-0 top-full mt-1 z-50 w-56 bg-surface border border-border rounded-xl shadow-xl overflow-hidden">
      <div className="p-2 grid grid-cols-2 gap-1">
        {PRESET_LABELS.map(l => (
          <button key={l} onClick={() => { onSelect(l); onClose() }}
            className="text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-accent/20 hover:text-accent-light transition-colors text-muted">
            {l}
          </button>
        ))}
      </div>
      <div className="border-t border-border p-2 flex gap-1.5">
        <input autoFocus className="input text-xs py-1 flex-1" placeholder="Custom…"
          value={custom} onChange={e => setCustom(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && custom.trim()) { onSelect(custom.trim()); onClose() }
            if (e.key === 'Escape') onClose()
          }} />
        <button onClick={() => { if (custom.trim()) { onSelect(custom.trim()); onClose() } }}
          className="btn-primary px-2.5 py-1 text-xs shrink-0">Add</button>
      </div>
    </div>
  )
}

// ─── Insert section label dropdown (lyrics textarea) ──────────────────────────
function InsertLabelMenu({ onInsert, onClose }) {
  const [custom, setCustom] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    const h = e => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [onClose])
  return (
    <div ref={ref} className="absolute left-0 top-full mt-1 z-50 w-52 bg-surface border border-border rounded-xl shadow-xl overflow-hidden">
      <p className="text-[10px] text-muted px-3 pt-2 pb-1 uppercase tracking-wider">Insert section label</p>
      <div className="p-1.5 grid grid-cols-2 gap-0.5">
        {PRESET_LABELS.map(l => (
          <button key={l} onClick={() => { onInsert(l); onClose() }}
            className="text-left px-2.5 py-1.5 rounded-lg text-xs hover:bg-accent/20 hover:text-accent-light transition-colors text-muted">
            {l}
          </button>
        ))}
      </div>
      <div className="border-t border-border p-2 flex gap-1.5">
        <input autoFocus className="input text-xs py-1 flex-1" placeholder="Custom…"
          value={custom} onChange={e => setCustom(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && custom.trim()) { onInsert(custom.trim()); onClose() }
            if (e.key === 'Escape') onClose()
          }} />
        <button onClick={() => { if (custom.trim()) { onInsert(custom.trim()); onClose() } }}
          className="btn-primary px-2.5 py-1 text-xs shrink-0">Add</button>
      </div>
    </div>
  )
}

// ─── Lyrics search ─────────────────────────────────────────────────────────────
async function tryLrclib(query) {
  const res = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(query)}`)
  if (!res.ok) throw new Error('lrclib down')
  const json = await res.json()
  return (json || []).slice(0, 10).map(item => ({
    title: item.trackName, artist: item.artistName || '',
    album: item.albumName || '', plainLyrics: item.plainLyrics || '',
  }))
}
async function tryLyricsOvh(query) {
  const res = await fetch(`https://api.lyrics.ovh/suggest/${encodeURIComponent(query)}`)
  if (!res.ok) throw new Error('lyrics.ovh down')
  const json = await res.json()
  const results = (json.data || []).slice(0, 8)
  const withLyrics = await Promise.allSettled(
    results.map(async item => {
      try {
        const lr = await fetch(`https://api.lyrics.ovh/v1/${encodeURIComponent(item.artist.name)}/${encodeURIComponent(item.title)}`)
        const lj = await lr.json()
        return { title: item.title, artist: item.artist?.name || '', album: '', plainLyrics: lj.lyrics || '' }
      } catch {
        return { title: item.title, artist: item.artist?.name || '', album: '', plainLyrics: '' }
      }
    })
  )
  return withLyrics.filter(r => r.status === 'fulfilled').map(r => r.value)
}
async function searchSongs(query) {
  try {
    const hits = await tryLrclib(query)
    if (hits.length > 0) return { hits, source: 'lrclib' }
  } catch { /* fall through */ }
  try {
    const hits = await tryLyricsOvh(query)
    return { hits, source: 'lyrics.ovh' }
  } catch { /* fall through */ }
  throw new Error('all_down')
}

function LyricsSearch({ onSongFound }) {
  const [query, setQuery]         = useState('')
  const [results, setResults]     = useState([])
  const [searching, setSearching] = useState(false)
  const [searchErr, setSearchErr] = useState(null)
  const [showGoogle, setShowGoogle] = useState(false)
  const inputRef = useRef(null)
  useEffect(() => { inputRef.current?.focus() }, [])

  const handleSearch = async e => {
    e?.preventDefault()
    if (!query.trim()) return
    setSearching(true); setSearchErr(null); setResults([]); setShowGoogle(false)
    try {
      const { hits } = await searchSongs(query.trim())
      setResults(hits)
      if (hits.length === 0) { setSearchErr('No results found.'); setShowGoogle(true) }
    } catch (err) {
      setSearchErr(err.message === 'all_down' ? 'Both lyrics services are down right now.' : 'Search failed — check your connection.')
      setShowGoogle(true)
    } finally { setSearching(false) }
  }

  const handlePick = result => {
    if (!result.plainLyrics) {
      setSearchErr(`No lyrics found for "${result.title}". Try another result or paste manually.`)
      setShowGoogle(true)
      return
    }
    onSongFound({ title: result.title, artist: result.artist, lyrics: result.plainLyrics })
  }

  return (
    <div className="space-y-3">
      <form onSubmit={handleSearch} className="flex gap-2">
        <input ref={inputRef} className="input flex-1" placeholder="Search by song title or artist…"
          value={query} onChange={e => setQuery(e.target.value)} />
        <button type="submit" disabled={searching || !query.trim()}
          className="btn-primary px-4 flex items-center gap-1.5 shrink-0">
          {searching ? <Loader2 size={15} className="animate-spin" /> : <Search size={15} />}
          {searching ? 'Searching…' : 'Search'}
        </button>
      </form>
      {results.length > 0 && (
        <ul className="rounded-xl border border-border overflow-hidden divide-y divide-border">
          {results.map((r, i) => (
            <li key={i}>
              <button onClick={() => handlePick(r)}
                className="w-full text-left px-4 py-2.5 hover:bg-[#222] transition-colors flex items-center justify-between gap-3 group">
                <span className="min-w-0">
                  <span className="block text-sm text-[#f5f5f5] truncate">{r.title}</span>
                  <span className="block text-xs text-muted truncate">{r.artist}{r.album ? ` · ${r.album}` : ''}</span>
                </span>
                <span className={`text-xs shrink-0 ${r.plainLyrics ? 'text-muted group-hover:text-accent-light' : 'text-red-400/60'}`}>
                  {r.plainLyrics ? 'Select →' : 'No lyrics'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {searchErr && (
        <div className="space-y-1.5">
          <p className="text-xs text-red-400">{searchErr}</p>
          {showGoogle && query.trim() && (
            <button onClick={() => window.open(`https://www.google.com/search?q=${encodeURIComponent(query + ' lyrics')}`, '_blank')}
              className="flex items-center gap-2 text-xs text-accent-light hover:underline">
              <Search size={12} /> Search "{query} lyrics" on Google — then paste below
            </button>
          )}
        </div>
      )}
      <div className="flex items-start gap-2">
        <Lock size={11} className="text-muted shrink-0 mt-0.5" />
        <p className="text-[10px] text-muted leading-snug">
          Song lyrics are protected by copyright.{' '}
          <span className="text-[#f5f5f5]">Churches</span> should verify coverage via{' '}
          <a href="https://ccli.com" target="_blank" rel="noreferrer" className="underline hover:text-accent-light">CCLI</a>.
        </p>
      </div>
    </div>
  )
}

// ─── ChordPro import ──────────────────────────────────────────────────────────
function ChordProImport({ onImport, hasExisting }) {
  const [text, setText] = useState('')
  const [err, setErr]   = useState(null)
  const fileRef = useRef(null)

  const run = src => {
    setErr(null)
    if (!looksLikeChordPro(src)) { setErr("That doesn't look like a ChordPro file — expected lines like {title: …} or chords in [brackets]."); return }
    const parsed = parseChordPro(src)
    if (!parsed.rawLyrics.trim() && !parsed.chordChart.trim()) { setErr('No lyrics or chords found in that file.'); return }
    if (hasExisting && !window.confirm('Replace this song\'s lyrics and chord chart with the imported file?')) return
    onImport(parsed)
    setText('')
  }

  const handleFile = async e => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (file.size > 512 * 1024) { setErr('That file is too large to be a ChordPro chart.'); return }
    run(await file.text())
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted leading-snug">
        Import a ChordPro file from SongSelect (Download → ChordPro), PraiseCharts, OnSong, or any chart app.
        Lyrics, chords, key, tempo, writers, and CCLI number are filled in automatically.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input ref={fileRef} type="file" accept=".chordpro,.cho,.crd,.chopro,.pro,.txt,text/plain" className="hidden" onChange={handleFile} />
        <button onClick={() => fileRef.current?.click()} className="btn-primary px-4 flex items-center gap-1.5 text-sm">
          <FileUp size={15} /> Choose File
        </button>
        <span className="text-xs text-muted">or paste below</span>
      </div>
      <textarea className="input resize-y font-mono text-xs leading-relaxed min-h-[6rem]"
        placeholder={'{title: Song Title}\n{key: G}\n\n{comment: Verse 1}\n[G]Line of [D]lyrics here'}
        value={text} onChange={e => setText(e.target.value)} />
      {text.trim() && (
        <button onClick={() => run(text)} className="btn-primary px-4 flex items-center gap-1.5 text-sm">
          <Check size={15} /> Import Pasted Chart
        </button>
      )}
      {err && <p className="text-xs text-red-400">{err}</p>}
    </div>
  )
}

// ─── Main editor ──────────────────────────────────────────────────────────────
// Step 2: a lyric line, read-only, with its slide split. Click it to choose where it splits.
function LineWithBreak({ line, breaks, auto, editing, onEdit, onChoose }) {
  const { at, source } = breakFor(line, breaks, auto)
  const words = line.trim().split(/\s+/).filter(Boolean)
  const long = isLong(line)
  if (!line.trim()) return <p className="text-sm text-muted italic py-0.5">—</p>
  if (editing) {
    return (
      <div className="rounded-lg border border-accent/50 bg-accent/5 px-2 py-1.5 my-1 space-y-1.5">
        <p className="text-[11px] text-muted">Click the gap where this line should split on the slide:</p>
        <p className="text-sm text-[#f5f5f5] leading-7">
          {words.map((w, i) => (
            <span key={i}>
              {i > 0 && (
                <button onClick={() => onChoose(i)} aria-label={`Split before "${w}"`}
                  className={`mx-0.5 px-1 rounded font-bold ${at === i ? 'bg-accent text-white' : 'text-accent-light/60 hover:bg-accent/30 hover:text-white'}`}>/</button>
              )}
              {w}
            </span>
          ))}
        </p>
        <div className="flex flex-wrap gap-1.5">
          <button onClick={() => onChoose('none')} className={`h-7 px-2.5 rounded-full border text-xs ${source === 'none' ? 'border-accent bg-accent/20 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5]'}`}>Keep on one line</button>
          {source === 'manual' || source === 'none'
            ? <button onClick={() => onChoose(undefined)} className="h-7 px-2.5 rounded-full border border-border text-xs text-muted hover:text-[#f5f5f5]">Automatic</button>
            : null}
          <button onClick={onEdit} className="h-7 px-2.5 rounded-full text-xs text-muted hover:text-[#f5f5f5]">Done</button>
        </div>
      </div>
    )
  }
  return (
    <button onClick={onEdit} title={long ? 'Choose where this line splits on the slide' : 'Short line — it stays on one row'}
      className="w-full text-left text-sm py-0.5 text-[#f5f5f5] rounded hover:bg-white/5 flex items-baseline gap-2">
      <span className="flex-1 min-w-0">
        {at ? <>{words.slice(0, at).join(' ')} <span className="text-accent-light font-bold">/</span> {words.slice(at).join(' ')}</> : line}
      </span>
      {source === 'manual' && <span className="text-[9px] uppercase tracking-wide text-accent-light shrink-0">Your split</span>}
      {source === 'none' && <span className="text-[9px] uppercase tracking-wide text-muted shrink-0">One line</span>}
    </button>
  )
}

// Step 2: the slide as it will look (rows after splitting), with a text-size check.
function SlideMini({ lines, subs, breaks, auto }) {
  const rows = []
  let subRows = 0
  lines.forEach((l, i) => {
    const { at } = breakFor(l, breaks, auto)
    const w = l.trim().split(/\s+/)
    const parts = at ? [w.slice(0, at).join(' '), w.slice(at).join(' ')] : [l]
    parts.forEach((p, j) => rows.push({ text: p, sub: j === parts.length - 1 ? subs?.[i] : null }))
    if (subs?.[i]) subRows++
  })
  const size = slideTextSize(rows.map(r => r.text).filter(Boolean), subRows)
  const small = size !== null && size < SMALL_TEXT
  return (
    <div className="hidden sm:flex w-44 shrink-0 flex-col gap-1 px-2 py-2 border-l border-border/40">
      <div className="aspect-video rounded bg-black border border-border/60 flex flex-col items-center justify-center px-1.5 overflow-hidden" style={{ containerType: 'inline-size' }}>
        {rows.map((r, i) => (
          <div key={i} className="text-center leading-tight">
            <p className="text-white font-bold whitespace-nowrap" style={{ fontSize: `${Math.max(4, (size || 60) / 1920 * 100)}cqw` }}>{r.text}</p>
            {r.sub && <p className="text-gray-400 font-semibold whitespace-nowrap" style={{ fontSize: `${Math.max(3, (size || 60) * 0.55 / 1920 * 100)}cqw` }}>[{r.sub}]</p>}
          </div>
        ))}
      </div>
      {size !== null && (
        <span className={`text-[10px] ${small ? 'text-amber-300' : 'text-muted'}`}>{small ? 'Small text' : size >= 90 ? 'Large text' : 'Good size'}</span>
      )}
    </div>
  )
}

// A slide at the preview column's full width (the Slides step's right-hand pane).
function SlidePreview({ lines, subs, breaks, auto }) {
  const rows = []
  let subRows = 0
  lines.forEach((l, i) => {
    const { at } = breakFor(l, breaks, auto)
    const w = l.trim().split(/\s+/)
    const parts = at ? [w.slice(0, at).join(' '), w.slice(at).join(' ')] : [l]
    parts.forEach((p, j) => rows.push({ text: p, sub: j === parts.length - 1 ? subs?.[i] : null }))
    if (subs?.[i]) subRows++
  })
  const size = slideTextSize(rows.map(r => r.text).filter(Boolean), subRows)
  const small = size !== null && size < SMALL_TEXT
  return (
    <div className="relative">
      <div className="aspect-video rounded bg-black border border-border/60 flex flex-col items-center justify-center px-2 overflow-hidden" style={{ containerType: 'inline-size' }}>
        {rows.map((r, i) => (
          <div key={i} className="text-center leading-tight">
            <p className="text-white font-bold whitespace-nowrap" style={{ fontSize: `${Math.max(4, (size || 60) / 1920 * 100)}cqw` }}>{r.text}</p>
            {r.sub && <p className="text-gray-400 font-semibold whitespace-nowrap" style={{ fontSize: `${Math.max(3, (size || 60) * 0.55 / 1920 * 100)}cqw` }}>[{r.sub}]</p>}
          </div>
        ))}
      </div>
      {small && <span className="absolute bottom-1 right-1.5 text-[9px] text-amber-300 bg-black/70 rounded px-1">Small text</span>}
    </div>
  )
}

export default function SongEditor({ libraryLanguages = [], song, onClose, onSaved, onDelete }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const { user } = useAuth()
  const { scope } = useChurch()
  const { pro, requirePro } = useUpgrade()   // AI tools are Pro
  const isNew = !song

  // Core song fields
  const [title, setTitle]           = useState(song?.title || '')
  const [artist, setArtist]         = useState(song?.artist || '')
  const [ccliNumber, setCcliNumber] = useState(song?.ccli_number || '')
  // The song as one chord chart (lyrics + chords); the lyrics are read from it.
  const initialChart = useMemo(() => {
    const c = song?.metadata?.chord_chart || '', r = song?.raw_lyrics || ''
    return r.trim() ? reconcileChart(r, c) : c
  }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  const initialLyrics = initialChart.trim() ? lyricsFromChart(initialChart) : (song?.raw_lyrics || '')
  const [rawLyrics, setRawLyrics]   = useState(initialLyrics)
  const [linesPerSlide, setLinesPerSlide] = useState(song?.lines_per_slide || 2)
  const [slides, setSlides]         = useState(song?.slides || [])

  // Step navigation
  const [step, setStep]             = useState(1)
  const [maxReached, setMaxReached] = useState(song ? 3 : 1)

  // Needs Review (imported songs): checks tick as each step is visited; the leader can change them.
  const [review, setReview]         = useState(song?.metadata?.review || null)
  const reviewManual                = useRef(new Set())   // checks the leader ticked or unticked by hand
  const tickStep = (rv, n) => {
    if (!rv || rv.status !== 'needs_review') return rv
    const checks = { ...(rv.checks || {}) }
    for (const c of REVIEW_CHECKS) if (c.step === n && !reviewManual.current.has(c.key)) checks[c.key] = true
    return { ...rv, checks }
  }
  const prevStep = useRef(1)
  useEffect(() => {
    if (prevStep.current !== step) setReview(rv => tickStep(rv, prevStep.current))
    prevStep.current = step
  }, [step])  // eslint-disable-line react-hooks/exhaustive-deps
  const toggleCheck = key => {
    reviewManual.current.add(key)
    setReview(rv => rv && ({ ...rv, checks: { ...(rv.checks || {}), [key]: !rv.checks?.[key] } }))
  }
  const startReview = source => { if (isNew) setReview(rv => rv || newReview(source)) }

  // Lyrics step UI
  const [showSearch, setShowSearch] = useState(isNew)
  const [showImport, setShowImport] = useState(false)
  const [importNote, setImportNote] = useState(null)
  const [cleaningUp, setCleaningUp] = useState(false)
  const [cleanupErr, setCleanupErr] = useState(null)
  const [showInsertMenu, setShowInsertMenu] = useState(false)
  // The Song pane on the Chord Chart step folds away (remembered); a new song always starts open.
  const [songOpen, setSongOpen] = useState(() => { if (isNew) return true; try { return localStorage.getItem('stafflist.songPaneOpen') !== '0' } catch { return true } })
  const toggleSongPane = open => { setSongOpen(open); try { localStorage.setItem('stafflist.songPaneOpen', open ? '1' : '0') } catch { /* private mode */ } }
  // English (or other) translations shown with the slides: [{ title, text, from? }], text uses [Section] labels.
  const [translations, setTranslations] = useState(song?.metadata?.translations || [])
  const [lyricsTab, setLyricsTab] = useState(0)          // 0 = lyrics, n = translations[n-1]
  const [translating, setTranslating] = useState(false)
  const [translateErr, setTranslateErr] = useState(null)
  const lyricsForeign = useMemo(() => looksNonEnglish(rawLyrics), [rawLyrics])
  // Name of the lyrics' language, shown on the first tab (e.g. "Hindi").
  const [language, setLanguage] = useState(song?.metadata?.language || song?.metadata?.translations?.find(t => t.from)?.from || '')
  const guessedLanguage = useMemo(() => guessLanguage(rawLyrics), [rawLyrics])
  const lyricsLanguage = language || guessedLanguage || (lyricsForeign ? 'Original' : 'Lyrics')
  // Which translation goes under each lyric line on the slides ('' = none).
  const [slideTranslation, setSlideTranslation] = useState(song?.metadata?.slide_translation || '')
  // Long lines on slides (lineBreaks.js): where each splits into two rows, and whether to split automatically.
  const [lineBreaks, setLineBreaks] = useState(song?.metadata?.line_breaks || {})
  const [autoBreaks, setAutoBreaks] = useState(song?.metadata?.auto_line_breaks !== false)
  const [breakEditing, setBreakEditing] = useState(null)   // line key whose split is being chosen
  const setBreak = (line, value) => setLineBreaks(b => {
    const next = { ...b }
    if (value === undefined) delete next[lineKey(line)]; else next[lineKey(line)] = value
    return next
  })
  const detectTried = useRef(false)
  useEffect(() => {
    if (!pro || language || detectTried.current || !translations.length || !rawLyrics.trim() || guessedLanguage) return
    detectTried.current = true
    aiFetch('/api/translate-lyrics', { lyrics: rawLyrics, detect: true })
      .then(r => (r.ok ? r.json() : null)).then(j => { if (j?.language) setLanguage(j.language) }).catch(() => {})
  }, [translations.length, rawLyrics, language, guessedLanguage, pro])

  // Slides step
  const [showSlides, setShowSlides] = useState(!!song?.slides?.length)
  const [pickerIdx, setPickerIdx]   = useState(-1)

  // Arrangement step
  const [sectionsMap, setSectionsMap]   = useState({})
  const [sectionOrder, setSectionOrder] = useState([])
  const [arrangement, setArrangement]   = useState([])
  const [sectionsRaw, setSectionsRaw]   = useState({})   // { label: string[] } raw lines per section
  const [sectionLPS, setSectionLPS]     = useState({})   // { label: number } lines-per-slide per section

  // Chords step
  const [songKey, setSongKey]   = useState(song?.metadata?.key || '')
  // The Chord Chart step is where the song is written: one text with section labels, chords
  // and lyrics. The lyrics (for slides) are read from it — see editChart / lyricsFromChart.
  const [chordChart, setChordChart] = useState(initialChart)
  // "Edit in" key: the chart can be shown (and edited) in another key; it's saved back in the song's key.
  const [editKey, setEditKey] = useState('')
  const [viewText, setViewText] = useState('')
  // Notes saved with the song: the Worship Leader Note (AI-written, editable) and the Band Note.
  const [leaderNote, setLeaderNote] = useState(() => leaderNoteOf(song?.metadata))
  const [bandNote, setBandNote] = useState(song?.metadata?.band_note || '')
  const [noteSheet, setNoteSheet] = useState(null)        // null | 'view' | 'edit'
  const [noteBusy, setNoteBusy] = useState(false)
  const [noteErr, setNoteErr] = useState(null)
  const [addKeyOpen, setAddKeyOpen] = useState(false)
  const [chordInput, setChordInput] = useState('')
  // Key selector components — parsed from saved songKey on edit
  const [keyRoot, setKeyRoot] = useState(() => {
    const k = song?.metadata?.key || ''
    if (!k || k === 'Nashville Number System') return k === 'Nashville Number System' ? 'Nashville' : ''
    return k.match(/^([A-G])/)?.[1] || ''
  })
  const [keyAccidental, setKeyAccidental] = useState(() => {
    const k = song?.metadata?.key || ''
    const m = k.match(/^[A-G]([#♭b])/)
    return m ? (m[1] === '♭' ? 'b' : m[1]) : ''
  })
  const [keyMode, setKeyMode] = useState(() => {
    const k = song?.metadata?.key || ''
    return k.includes('Minor') ? 'Minor' : 'Major'
  })

  // Details step
  const [bpm, setBpm]           = useState(song?.metadata?.bpm || '')
  const [themes, setThemes]     = useState(() => songThemes(song))
  const [occasions, setOccasions] = useState(() => songOccasions(song))
  const [rotation, setRotation] = useState(song?.metadata?.rotation ?? null)   // true / false / null (not answered)
  const [addingTheme, setAddingTheme] = useState(false)
  const [themeInput, setThemeInput] = useState('')
  const [author, setAuthor]     = useState(song?.metadata?.author || '')
  const [transposedKeys, setTransposedKeys] = useState(song?.metadata?.transposed_keys || [])
  const [keyNotes, setKeyNotes] = useState(song?.metadata?.key_notes || {})          // { "A Major": "Male key" }
  const [preferredKey, setPreferredKey] = useState(song?.metadata?.preferred_key || '')
  const [youtubeUrl, setYoutubeUrl] = useState(song?.metadata?.youtube_url || '')
  const [ytOpen, setYtOpen] = useState(false)
  // The linked video's title and channel, shown with its thumbnail the way YouTube shows it.
  const [ytInfo, setYtInfo] = useState(() => song?.metadata?.youtube_title
    ? { id: (song.metadata.youtube_url || '').match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/)?.[1], title: song.metadata.youtube_title, channel: song.metadata.youtube_channel || '' }
    : null)
  const [yt, setYt] = useState({ status: 'idle', results: [] }) // idle | loading | done | error | unconfigured
  const [wantTransposed, setWantTransposed] = useState(false) // key picker open
  const [pendingKeys, setPendingKeys] = useState([])
  const [tMode, setTMode] = useState(() => parseKey(song?.metadata?.transposed_keys?.[0])?.mode || '')
  const [lookup, setLookup] = useState({ status: 'idle', filled: [] }) // idle | loading | done | none
  const songKeyRef = useRef(song?.metadata?.key || '')
  songKeyRef.current = songKey

  // Save state
  const [saving, setSaving]     = useState(false)
  const [error, setError]       = useState(null)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [savedId, setSavedId] = useState(song?.id || null)   // set once a new song is first saved
  const [keysSaved, setKeysSaved] = useState(false)
  // Example text only guides a brand-new song; when editing a saved song the empty boxes stay empty.
  const hint = t => (isNew && !savedId ? t : undefined)

  const lyricsRef = useRef(null)

  useEffect(() => {
    if (song?.slides) setSlides(song.slides)
  }, [song])

  // Rebuild the Slides/Arrangement working state from a saved song's slides.
  useEffect(() => {
    if (!song?.slides?.length) return
    const occ = []
    for (const sl of song.slides) {
      if (sl.label || !occ.length) occ.push({ label: sl.label || 'Song', slides: [] })
      occ[occ.length - 1].slides.push(sl)
    }
    const map = {}, order = [], raw = {}, lpsMap = {}
    for (const o of occ) {
      if (map[o.label]) continue
      order.push(o.label)
      map[o.label] = o.slides.map((sl, i) => ({ ...sl, label: i === 0 ? o.label : null }))
      raw[o.label] = o.slides.flatMap(sl => sl.lines)
      lpsMap[o.label] = song.lines_per_slide || 2
    }
    setSectionsMap(map); setSectionOrder(order); setSectionsRaw(raw); setSectionLPS(lpsMap)
    setArrangement(occ.map(o => ({ id: crypto.randomUUID(), label: o.label })))
    setShowSlides(true)
  }, [song])

  // ── Helpers ─────────────────────────────────────────────────────────────────
  const buildSlidesFromArrangement = (map, arr) =>
    arr.flatMap(entry =>
      (map[entry.label] || []).map((s, i) => ({ ...s, label: i === 0 ? entry.label : null }))
    )

  // Section labels in the order they appear in the lyrics, repeats included
  // (a bare "[Chorus]" later in the lyrics means "sing the chorus again").
  const lyricsOrder = (text, map) => {
    const labels = []
    let pending = false
    for (const line of (text || '').split('\n')) {
      const m = line.match(/^\[(.+?)\]$/)
      if (m) { labels.push(m[1].trim()); pending = true }
      else if (!labels.length && line.trim() && !pending) { labels.push(map.Intro ? 'Intro' : 'Song'); pending = true }
    }
    return labels.filter(l => map[l])
  }

  const setOrder = arr => {
    setArrangement(arr)
    setSlides(buildSlidesFromArrangement(sectionsMap, arr))
    setShowSlides(arr.length > 0 || sectionOrder.length > 0)
  }

  const handleChordProImport = p => {
    if (p.title) setTitle(p.title)
    if (p.artist) setArtist(p.artist)
    if (p.ccli) setCcliNumber(p.ccli)
    if (p.author) setAuthor(p.author)
    if (p.bpm) setBpm(p.bpm)
    if (p.key) {
      const m = p.key.match(/^([A-G])([#♭]?)\s+(Major|Minor)$/)
      if (m) {
        setKeyRoot(m[1]); setKeyAccidental(m[2] === '♭' ? 'b' : m[2]); setKeyMode(m[3])
        setSongKey(p.key); songKeyRef.current = p.key
      }
    }
    setEditKey(''); setViewText('')
    editChart(p.chordChart?.trim() ? (p.rawLyrics ? reconcileChart(p.rawLyrics, p.chordChart) : p.chordChart) : p.rawLyrics)
    if (p.translations?.length) { setTranslations(p.translations); setLyricsTab(0) }
    setSlides([]); setShowSlides(false)
    setSectionsMap({}); setSectionOrder([]); setArrangement([])
    setSectionsRaw({}); setSectionLPS({})
    setShowImport(false); setShowSearch(false)
    const got = [p.rawLyrics && 'lyrics', p.chordChart.trim() && 'chords', p.key && 'key', p.bpm && 'tempo', p.author && 'writers', p.ccli && 'CCLI #'].filter(Boolean)
    setImportNote(`Imported ${got.join(', ')}. Review the lyrics, then continue to build slides.`)
    startReview('chart')
    if (!p.key && !p.bpm && (p.title || title)) lookupSongDetails(p.title || title, p.artist || artist)
  }

  const handleSongFound = ({ title: t, artist: a, lyrics }) => {
    startReview('search')
    if (t) setTitle(t)
    if (a) setArtist(a)
    setEditKey(''); setViewText('')
    editChart(lyrics)
    setSlides([]); setShowSlides(false)
    setSectionsMap({}); setSectionOrder([]); setArrangement([])
    setSectionsRaw({}); setSectionLPS({})
    setShowSearch(false)
    setTimeout(() => lyricsRef.current?.focus(), 50)
    lookupSongDetails(t, a)
  }

  const lookupSongDetails = async (t, a) => {
    if (!pro) return   // key / BPM lookup is a Pro AI tool
    setLookup({ status: 'loading', filled: [] })
    try {
      const res = await aiFetch('/api/song-details', { title: t, artist: a })
      const json = await res.json()
      if (!res.ok || json.error) throw new Error(json.error)
      const filled = []
      if (json.bpm) { setBpm(prev => prev || String(json.bpm)); filled.push('Tempo') }
      const k = parseKey(json.key)
      if (k && !songKeyRef.current) {
        setKeyRoot(k.root); setKeyAccidental(k.accidental); setKeyMode(k.mode)
        setSongKey(formatKey(k.root, k.accidental, k.mode))
        filled.push('Original Key')
      }
      setLookup({ status: filled.length ? 'done' : 'none', filled, bpmSource: json.sources?.bpm })
    } catch {
      setLookup({ status: 'none', filled: [] })
    }
  }

  // The chart changed: the lyrics follow (chord lines and chord-only sections left out).
  const editChart = text => { setChordChart(text); setRawLyrics(lyricsFromChart(text)) }

  const viewing = !!(editKey && songKey && editKey !== songKey)
  const chartText = viewing ? viewText : chordChart
  const setChartText = v => (viewing ? setViewText(v) : editChart(v))
  // Puts what's shown in another key back into the song's key; returns the song-key chart.
  const commitView = () => {
    if (!viewing) return chordChart
    const back = transposeChart(viewText, editKey, songKey)
    editChart(back)
    return back
  }
  const pickEditKey = k => {
    const base = commitView()
    const key = k === songKey ? '' : k
    setEditKey(key)
    setViewText(key ? transposeChart(base, songKey, key) : '')
  }

  // Insert Section: the label goes on its own line at the cursor — on the cursor's line if it's
  // empty, otherwise just above the line the cursor is in.
  const insertSectionLabel = label => {
    const ta = lyricsRef.current
    const text = chartText
    const start = ta ? ta.selectionStart : text.length
    const lineStart = text.lastIndexOf('\n', start - 1) + 1
    const lineEnd = text.indexOf('\n', start) === -1 ? text.length : text.indexOf('\n', start)
    const lineEmpty = !text.slice(lineStart, lineEnd).trim()
    let newText, pos
    if (lineEmpty) {
      newText = text.slice(0, lineStart) + `[${label}]` + text.slice(lineEnd)
      pos = lineStart + label.length + 2
      if (pos >= newText.length || newText[pos] !== '\n') { newText = newText.slice(0, pos) + '\n' + newText.slice(pos) }
      pos += 1
    } else {
      const before = lineStart > 0 && text[lineStart - 2] !== '\n' && text[lineStart - 1] === '\n' ? '\n' : ''
      const ins = `${before}[${label}]\n`
      newText = text.slice(0, lineStart) + ins + text.slice(lineStart)
      pos = lineStart + ins.length
    }
    setChartText(newText)
    setTimeout(() => { if (ta) { ta.selectionStart = pos; ta.selectionEnd = pos; ta.focus() } }, 0)
  }

  const handleSmartCleanup = async () => {
    if (!rawLyrics.trim()) return
    setCleaningUp(true); setCleanupErr(null)
    try {
      const res = await aiFetch('/api/cleanup-lyrics', { lyrics: rawLyrics })
      let json
      try { json = await res.json() } catch {
        throw new Error(
          res.status === 404
            ? 'Smart Cleanup only runs on the deployed app (stafflist.app), not locally.'
            : `Server error (${res.status}) — try again or paste lyrics manually.`
        )
      }
      if (!res.ok || json.error) throw new Error(json.error || 'Cleanup failed')
      setEditKey(''); setViewText('')
      editChart(reconcileChart(json.cleaned, chordChart))
      setSlides([]); setShowSlides(false)
      setSectionsMap({}); setSectionOrder([]); setArrangement([])
      setSectionsRaw({}); setSectionLPS({})
    } catch (e) {
      setCleanupErr(e.message || 'Smart cleanup unavailable.')
    } finally { setCleaningUp(false) }
  }

  const handleTranslate = async () => {
    if (!rawLyrics.trim() || translating) return
    setTranslating(true); setTranslateErr(null)
    try {
      const res = await aiFetch('/api/translate-lyrics', { lyrics: rawLyrics })
      let json
      try { json = await res.json() } catch {
        throw new Error(res.status === 404
          ? 'Translate only runs on the deployed app (stafflist.app), not locally.'
          : `Server error (${res.status}) — try again.`)
      }
      if (!res.ok || json.error) throw new Error(json.error || 'Translation failed')
      const entry = { title: 'English', text: json.text, ...(json.language ? { from: json.language } : {}), ai: true }
      if (json.language) setLanguage(json.language)
      // Replace an earlier English translation; keep any others (e.g. from an imported PDF).
      const i = translations.findIndex(t => /english/i.test(t.title))
      const next = i >= 0 ? translations.map((t, ti) => (ti === i ? entry : t)) : [...translations, entry]
      setTranslations(next)
      setLyricsTab((i >= 0 ? i : next.length - 1) + 1)
    } catch (e) {
      setTranslateErr(e.message || 'Translation unavailable.')
    } finally { setTranslating(false) }
  }

  // The lyrics split into sections: [{ label, lines }] (text before the first label is Intro/Song).
  const lyricSectionsOf = text => {
    const sections = []
    let currentLabel = null, buffer = []
    for (const line of text.split('\n')) {
      const match = line.match(/^\[(.+?)\]$/)
      if (match) {
        if (currentLabel !== null) sections.push({ label: currentLabel, lines: [...buffer] })
        else if (buffer.some(l => l.trim())) sections.push({ label: 'Intro', lines: [...buffer] })
        currentLabel = match[1].trim(); buffer = []
      } else { buffer.push(line) }
    }
    if (currentLabel !== null && buffer.some(l => l.trim())) sections.push({ label: currentLabel, lines: [...buffer] })
    else if (currentLabel === null && buffer.some(l => l.trim())) sections.push({ label: 'Song', lines: buffer })
    return sections
  }

  // The lyrics the Slides / Arrangement were last built from. When the Lyrics step changes them
  // (a section removed, added, renamed or edited), the slides follow — keeping each section's
  // lines-per-slide and the arrangement's order for sections that are still there.
  const builtLyrics = useRef(initialLyrics)
  const syncFromLyrics = (text = rawLyrics) => {
    if (!text.trim() || !showSlides || text === builtLyrics.current) return slides
    const sections = lyricSectionsOf(text)
    const map = {}, order = [], raw = {}, lpsMap = {}
    for (const sec of sections) {
      if (map[sec.label]) continue
      order.push(sec.label)
      raw[sec.label] = sec.lines
      lpsMap[sec.label] = sectionLPS[sec.label] || linesPerSlide
      map[sec.label] = parseSectionSlides(sec.label, sec.lines, lpsMap[sec.label])
    }
    const fromLyrics = lyricsOrder(text, map)
    const newDefault = fromLyrics.length ? fromLyrics : order
    // If the arrangement was just the old lyrics' order, take the new lyrics' order; otherwise
    // keep the leader's order, dropping removed sections and adding new ones at the end.
    const oldDefault = lyricsOrder(builtLyrics.current, Object.fromEntries(lyricSectionsOf(builtLyrics.current).map(x => [x.label, true])))
    const wasDefault = arrangement.map(e => e.label).join('\u0000') === oldDefault.join('\u0000')
    let arr
    if (wasDefault || !arrangement.length) {
      arr = newDefault.map(label => ({ id: crypto.randomUUID(), label }))
    } else {
      arr = arrangement.filter(e => map[e.label])
      const have = new Set(arr.map(e => e.label))
      for (const label of newDefault) if (!have.has(label)) { arr.push({ id: crypto.randomUUID(), label }); have.add(label) }
    }
    const next = buildSlidesFromArrangement(map, arr)
    setSectionsRaw(raw); setSectionLPS(lpsMap)
    setSectionsMap(map); setSectionOrder(order)
    setArrangement(arr)
    setSlides(next)
    builtLyrics.current = text
    return next
  }

  const handleFormatSong = (text = rawLyrics) => {
    const sections = lyricSectionsOf(text)

    // Build sectionsMap (deduplicate same label with same content)
    const map = {}, order = [], raw = {}, lpsMap = {}
    for (const sec of sections) {
      if (map[sec.label]) continue
      order.push(sec.label)
      raw[sec.label] = sec.lines
      lpsMap[sec.label] = linesPerSlide
      map[sec.label] = parseSectionSlides(sec.label, sec.lines, linesPerSlide)
    }

    setSectionsRaw(raw); setSectionLPS(lpsMap)
    setSectionsMap(map); setSectionOrder(order)
    const fromLyrics = lyricsOrder(text, map)
    const defaultArr = (fromLyrics.length ? fromLyrics : order).map(label => ({ id: crypto.randomUUID(), label }))
    setArrangement(defaultArr)
    setSlides(buildSlidesFromArrangement(map, defaultArr))
    setShowSlides(true)
    builtLyrics.current = text
  }

  // Parse raw lines for one section into slide objects
  const parseSectionSlides = (label, rawLines, lps) => {
    const contentLines = rawLines.join('\n').trim().split('\n')
    const secSlides = []
    let cur = []
    for (const l of contentLines) {
      if (l.trim() === '') {
        if (cur.length > 0) { secSlides.push({ lines: cur, label: null }); cur = [] }
      } else {
        cur.push(l)
        if (cur.length >= lps) { secSlides.push({ lines: cur, label: null }); cur = [] }
      }
    }
    if (cur.length > 0) secSlides.push({ lines: cur, label: null })
    if (secSlides.length > 0) secSlides[0] = { ...secSlides[0], label }
    return secSlides
  }

  // Reformat a single section at a new LPS, keep all other sections intact
  const reformatSection = (label, lps) => {
    const newSlides = parseSectionSlides(label, sectionsRaw[label] || [], lps)
    const newMap = { ...sectionsMap, [label]: newSlides }
    setSectionsMap(newMap)
    setSectionLPS(prev => ({ ...prev, [label]: lps }))
    setSlides(buildSlidesFromArrangement(newMap, arrangement))
  }

  // Edits made on the Slides step flow back into the saved lyrics text (the single source for the
  // song viewer). Arrangement order/repeats are presentation-only and never touch the lyrics.
  const applySections = (label, newMap) => {
    applySections(label, newMap)
    const lines = newMap[label].flatMap(sl => sl.lines)
    setSectionsRaw(prev => ({ ...prev, [label]: lines }))
    setRawLyrics(raw => replaceSectionInRaw(raw, label, lines))
  }

  // Edit a line in sectionsMap directly
  const updateSecLine = (label, si, li, value) => {
    const newMap = {
      ...sectionsMap,
      [label]: sectionsMap[label].map((s, idx) =>
        idx === si ? { ...s, lines: s.lines.map((l, li2) => li2 === li ? value : l) } : s
      ),
    }
    applySections(label, newMap)
  }

  // Remove a slide from a section
  const removeSecSlide = (label, si) => {
    const kept = sectionsMap[label].filter((_, idx) => idx !== si)
    const newMap = { ...sectionsMap, [label]: kept }
    applySections(label, newMap)
  }

  // Reorder slides within a section
  const moveSecSlide = (label, si, dir) => {
    const arr = [...sectionsMap[label]]
    const target = si + dir
    if (target < 0 || target >= arr.length) return
    ;[arr[si], arr[target]] = [arr[target], arr[si]]
    const newMap = { ...sectionsMap, [label]: arr }
    applySections(label, newMap)
  }

  const insertChordAtCursor = chord => {
    const ta = document.getElementById('chord-chart-area')
    if (!ta) { setChartText(chartText + chord + ' '); return }
    const start = ta.selectionStart
    const newText = chartText.substring(0, start) + chord + ' ' + chartText.substring(start)
    setChartText(newText)
    setTimeout(() => { ta.selectionStart = start + chord.length + 1; ta.selectionEnd = start + chord.length + 1; ta.focus() }, 0)
  }

  const addTheme = tag => {
    const t = tag.trim()
    if (t && !themes.some(x => x.toLowerCase() === t.toLowerCase())) {
      const occ = OCCASIONS.find(o => o.toLowerCase() === t.toLowerCase())
      if (occ) setOccasions(prev => (prev.includes(occ) ? prev : [...prev, occ]))
      else setThemes(prev => [...prev, THEMES.find(x => x.toLowerCase() === t.toLowerCase()) || t])
    }
    setThemeInput(''); setAddingTheme(false)
  }

  // ── Navigation ───────────────────────────────────────────────────────────────
  const goTo = nextStep => {
    // Leaving the Chord Chart: put a chart shown in another key back into the song's key, and
    // read the lyrics from it for the slides.
    const chart = step === 1 ? commitView() : chordChart
    const lyricsNow = chart.trim() ? lyricsFromChart(chart) : rawLyrics
    if (nextStep === 2 && !showSlides && lyricsNow.trim()) handleFormatSong(lyricsNow)
    else if (nextStep !== 1) syncFromLyrics(lyricsNow)   // chart edited: slides and arrangement follow
    if (nextStep === 1 && viewing) setViewText(transposeChart(chart, songKey, editKey))
    setStep(nextStep)
    setMaxReached(m => Math.max(m, nextStep))
  }

  const jumpTo = n => {
    if (n === step) return
    if (n > 1 && (!chartText.trim() || !title.trim())) return
    goTo(n)
  }

  const canAdvance = () => {
    if (step === 1) return !!chartText.trim() && !!title.trim()
    return true
  }

  // ── Save ─────────────────────────────────────────────────────────────────────
  // Saves the song. `opts.keys` overrides the transposed keys (used by "Save keys", which
  // saves straight away and keeps the editor open).
  const handleSave = async (opts = {}) => {
    if (!title.trim()) { setError('Song title is required.'); setStep(1); return false }
    setSaving(true); setError(null)
    const tKeys = opts.keys || transposedKeys
    // The chart (in the song's key) is the song; the lyrics are read from it.
    const chartNow = step === 1 ? commitView() : chordChart
    const lyricsNow = chartNow.trim() ? lyricsFromChart(chartNow) : rawLyrics
    const slidesNow = showSlides ? syncFromLyrics(lyricsNow) : slides
    // Saving counts as having gone through the step you're on. With every check done (each step
    // gone through), saving also marks an imported song Ready; a step skipped keeps it in review.
    let reviewNow = opts.review || tickStep(review, step)
    if (!opts.review && !opts.keys && !opts.notes && reviewNow?.status === 'needs_review' && REVIEW_CHECKS.every(c => reviewNow.checks?.[c.key])) {
      reviewNow = { ...reviewNow, status: 'ready', reviewed_at: new Date().toISOString(),
        reviewed_by: user?.user_metadata?.full_name || user?.email || '' }
    }
    if (reviewNow !== review) setReview(reviewNow)

    const payload = {
      title: title.trim(),
      artist: artist.trim(),
      ccli_number: ccliNumber.trim(),
      raw_lyrics: lyricsNow,
      lines_per_slide: linesPerSlide,
      slides: slidesNow,
      metadata: {
        ...(song?.metadata || {}),   // keep fields this editor doesn't show (import details)
        translations: translations.filter(t => t.text?.trim()),
        language: language || guessedLanguage || 'English',
        slide_translation: translations.some(t => t.title === slideTranslation && t.text?.trim()) ? slideTranslation : '',
        line_breaks: lineBreaks,
        auto_line_breaks: autoBreaks,
        key: songKey,
        chord_chart: chartNow,
        leader_note: leaderNote,
        leader_notes: '',
        band_note: bandNote.trim(),
        bpm,
        themes,
        occasions,
        rotation: rotation === true,
        author,
        youtube_url: youtubeUrl.trim(),
        youtube_title: ytInfo && ytInfo.id === ytIdOf(youtubeUrl) ? ytInfo.title : '',
        youtube_channel: ytInfo && ytInfo.id === ytIdOf(youtubeUrl) ? ytInfo.channel : '',
        original_key: songKey,
        transposed_keys: tKeys,
        key_notes: Object.fromEntries(Object.entries(opts.notes || keyNotes).filter(([k, v]) => v && (k === songKey || tKeys.includes(k)))),
        preferred_key: preferredKey && (preferredKey === songKey || tKeys.includes(preferredKey)) ? preferredKey : '',
        ...(reviewNow ? { review: reviewNow } : {}),
      },
    }

    let result
    if (savedId) {
      result = await supabase.from('songs').update(payload).eq('id', savedId).select().single()
    } else {
      result = await supabase.from('songs').insert(scope.owned(payload)).select().single()
    }

    setSaving(false)
    if (result.error) { setError(result.error.message); return false }
    setSavedId(result.data.id)
    onSaved?.(result.data)
    if (opts.stayOpen) { initialSnapshot.current = null; return true }
    onClose()
    return true
  }

  // ── Step content ─────────────────────────────────────────────────────────────
  const renderStep1 = () => (
    <div className="flex flex-col gap-3 min-h-full">
      {/* Search */}
      {isNew && (
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <button onClick={() => setShowSearch(v => !v)}
          className="w-full flex items-center justify-between px-3 py-2 hover:bg-[#1e1e1e] transition-colors">
          <div className="flex items-center gap-2.5">
            <Search size={14} className="text-accent-light" />
            <span className="text-sm font-medium">Search Lyrics Online</span>
          </div>
          <ChevronDown size={15} className={`text-muted transition-transform ${showSearch ? 'rotate-180' : ''}`} />
        </button>
        {showSearch && (
          <div className="px-4 pb-4 pt-1 border-t border-border">
            <LyricsSearch onSongFound={handleSongFound} />
          </div>
        )}
      </div>
      )}

      {/* ChordPro import */}
      <div className="rounded-xl border border-border bg-card overflow-hidden">
        <button onClick={() => setShowImport(v => !v)}
          className="w-full flex items-center justify-between px-3 py-2 hover:bg-[#1e1e1e] transition-colors">
          <div className="flex items-center gap-2.5">
            <FileUp size={14} className="text-accent-light" />
            <span className="text-sm font-medium">Import ChordPro Chart</span>
            <span className="text-[10px] text-muted hidden sm:inline">SongSelect · PraiseCharts · OnSong</span>
          </div>
          <ChevronDown size={15} className={`text-muted transition-transform ${showImport ? 'rotate-180' : ''}`} />
        </button>
        {showImport && (
          <div className="px-4 pb-4 pt-3 border-t border-border">
            <ChordProImport onImport={handleChordProImport} hasExisting={!!(rawLyrics.trim() || chordChart.trim())} />
          </div>
        )}
      </div>
      {importNote && (
        <p className="text-xs text-emerald-400 flex items-center gap-1.5"><Check size={12} /> {importNote}</p>
      )}

      {/* Song: title, artist, key, tempo, CCLI — folds away for more room to edit the chart */}
      <div className="rounded-xl border border-border bg-card">
        <button type="button" onClick={() => toggleSongPane(!songOpen)} aria-expanded={songOpen}
          className={`w-full flex items-center gap-2 px-3 text-left ${songOpen ? 'pt-2.5 pb-1' : 'py-2.5'}`}>
          <ChevronDown size={14} className={`text-muted shrink-0 transition-transform ${songOpen ? '' : '-rotate-90'}`} />
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted shrink-0">Song</span>
          {!songOpen && (
            <span className="min-w-0 truncate text-sm">
              <span className="font-semibold">{title || 'Untitled song'}</span>
              <span className="text-muted">{[artist, songKey && shortKeyName(songKey), bpm && `${bpm} BPM`, ccliNumber && `CCLI ${ccliNumber}`].filter(Boolean).map(t => ` · ${t}`).join('')}</span>
            </span>
          )}
        </button>
        {songOpen && (
          <div className="px-3 pb-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.7fr)] gap-2.5 items-end">
            <div>
              <label className="label !mb-1">Song Title *</label>
              <input className="input !h-9 !py-0" placeholder={hint("Amazing Grace")} value={title} onChange={e => setTitle(e.target.value)} />
            </div>
            <div>
              <label className="label !mb-1">Artist</label>
              <input className="input !h-9 !py-0" placeholder={hint("John Newton")} value={artist} onChange={e => setArtist(e.target.value)} />
            </div>
            <div className="sm:col-span-2 lg:col-span-1 min-w-0">
              <label className="label !mb-1">Key · Tempo · CCLI</label>
              {songDetailsRow()}
            </div>
          </div>
        )}
      </div>

      {/* The chord chart: section labels, chords and lyrics in one place */}
      <div className="flex flex-col gap-1.5 flex-1 min-h-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <label className="label mb-0 mr-auto" title="Label sections like [Verse 1], put chords on the line above the words">Chord Chart</label>
          {songKey && songKey !== 'Nashville Number System' && (
            <label className="flex items-center gap-1.5 text-xs text-muted" title="Show and edit the chart in another key — it's saved back in the song's key">
              Edit in
              <select className="input !w-auto !h-8 !py-0 !px-2 text-sm font-semibold" value={editKey || songKey} onChange={e => pickEditKey(e.target.value)} aria-label="Key to edit the chart in">
                <option value={songKey}>{shortKeyName(songKey)} · song key</option>
                {transposeKeyOptions(songKey, keyMode).map(k => <option key={k} value={k}>{shortKeyName(k)}</option>)}
              </select>
            </label>
          )}
          <button onClick={() => requirePro('Smart Cleanup') && handleSmartCleanup()} disabled={cleaningUp || (pro && !rawLyrics.trim())} title={pro ? 'Smart Cleanup — tidies the lyrics; chords stay on their lines' : 'Smart Cleanup (Pro)'}
            className={`flex items-center gap-1.5 text-xs bg-accent/10 hover:bg-accent/20 text-accent-light border border-accent/30 rounded-lg px-2.5 py-1.5 transition-colors disabled:opacity-40 ${locked(pro)}`}>
            {cleaningUp ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
            {cleaningUp ? 'Cleaning…' : <span><span className="hidden sm:inline">Smart </span>Cleanup</span>}
          </button>
          <div className="relative">
            <button onClick={() => setShowInsertMenu(v => !v)} onMouseDown={e => e.preventDefault()}
              className="flex items-center gap-1.5 text-xs bg-accent/10 hover:bg-accent/20 text-accent-light border border-accent/30 rounded-lg px-2.5 py-1.5 transition-colors">
              <Tag size={12} /> Insert Section
              <ChevronDown size={11} className={`transition-transform ${showInsertMenu ? 'rotate-180' : ''}`} />
            </button>
            {showInsertMenu && <InsertLabelMenu onInsert={insertSectionLabel} onClose={() => setShowInsertMenu(false)} />}
          </div>
        </div>
        {chordPalette()}
        {viewing && (
          <p className="text-[11px] text-amber-300/90">Showing the chart in {shortKeyName(editKey)}. Your edits are saved in the song's key ({shortKeyName(songKey)}).</p>
        )}
        {cleanupErr && <p className="text-xs text-amber-400">{cleanupErr}</p>}
        <textarea ref={lyricsRef} id="chord-chart-area"
          className="input resize-none font-mono text-sm leading-relaxed flex-1"
          style={{ minHeight: 'max(16rem, calc(92dvh - 470px))' }}
          placeholder={hint(`[Verse 1]\nG         D      Em    C\nAmazing grace how sweet the sound\nG         D         G\nThat saved a wretch like me\n\n[Chorus]\nC    G      D        Em\nMy chains are gone I've been set free`)}
          value={chartText}
          onChange={e => setChartText(e.target.value)}
        />
        <p className="text-[11px] text-muted">Put chords on the line above the words, spaced to line up. The slides use the words only{songKey ? '' : ' — set the Key above to get a chord palette'}.</p>
        {!song?.id && (!title.trim() || !chartText.trim()) && (
          <p className="text-[11px] text-muted">Add a {[!title.trim() && 'title', !chartText.trim() && 'chart or lyrics'].filter(Boolean).join(' and ')} to continue.</p>
        )}
      </div>
    </div>
  )

  const renderStep2 = () => {
    if (!showSlides || sectionOrder.length === 0) {
      return (
        <div className="text-center py-12 text-muted space-y-4">
          <Wand2 size={36} className="mx-auto opacity-25" />
          <p className="text-sm">Go back and click <strong>Format Slides</strong> to generate your slides.</p>
          <button onClick={() => { handleFormatSong(); }} className="btn-primary mx-auto flex items-center gap-2">
            <Wand2 size={14} /> Format Now
          </button>
        </div>
      )
    }

    const subTextAll = slideTranslation ? translations.find(t => t.title === slideTranslation)?.text : ''
    return (
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,0.8fr)] lg:gap-4 lg:items-start">
      <div className="space-y-3 min-w-0">
        {/* Summary bar */}
        <div className="flex items-center justify-between text-xs text-muted px-1">
          <span>{sectionOrder.length} sections · {slides.length} total slides</span>
          <button onClick={() => handleFormatSong()} className="flex items-center gap-1.5 hover:text-[#f5f5f5] transition-colors">
            <Wand2 size={12} /> Reset all sections
          </button>
        </div>

        {/* Translation (moved here from the chart): make one, fix it, choose it for the slides */}
        {(lyricsForeign || translations.length > 0) && (
          <div className="rounded-xl border border-border bg-card px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Translation</p>
              <button onClick={() => requirePro('Translate') && handleTranslate()} disabled={translating || (pro && !rawLyrics.trim())}
                title={!pro ? 'Translate (Pro)' : translations.some(t => /english/i.test(t.title)) ? 'Translate again into English' : 'Translate into English'}
                className={`flex items-center gap-1.5 text-xs bg-accent/10 hover:bg-accent/20 text-accent-light border border-accent/30 rounded-lg px-2.5 py-1.5 transition-colors disabled:opacity-40 ${locked(pro)}`}>
                {translating ? <Loader2 size={12} className="animate-spin" /> : <Languages size={12} />}
                {translating ? 'Translating…' : translations.length ? 'Translate again' : 'Translate'}
              </button>
            </div>
            {translateErr && <p className="text-xs text-amber-400">{translateErr}</p>}
            {translations.length > 0 && (
              <>
                <div className="flex items-center gap-1 overflow-x-auto">
                  {translations.map((t, i) => (
                    <button key={i} onClick={() => setLyricsTab(i + 1)}
                      className={`shrink-0 h-7 px-3 rounded-full border text-xs font-medium transition-colors ${
                        (lyricsTab || 1) === i + 1 ? 'border-accent bg-accent/20 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5]'
                      }`}>{t.title}</button>
                  ))}
                </div>
                {(() => {
                  const ti = (lyricsTab || 1) - 1
                  const tr = translations[ti]
                  if (!tr) return null
                  return (
                    <>
                      <textarea className="input resize-y font-mono text-xs leading-relaxed min-h-[7rem]" value={tr.text}
                        onChange={e => setTranslations(ts => ts.map((t, i) => (i === ti ? { ...t, text: e.target.value } : t)))} />
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted">
                        <span>{tr.ai ? `Translated${tr.from ? ` from ${tr.from}` : ''} by AI — check it reads right before Sunday.` : 'Saved with the song.'}</span>
                        <button onClick={() => { if (slideTranslation === tr.title) setSlideTranslation(''); setTranslations(ts => ts.filter((_, i) => i !== ti)); setLyricsTab(0) }}
                          className="shrink-0 flex items-center gap-1 hover:text-red-400 transition-colors"><Trash2 size={11} /> Remove</button>
                      </div>
                    </>
                  )
                })()}
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-border/60">
                  <span className="text-[11px] text-muted mr-1">On the slides, under each line:</span>
                  {[{ title: '' }, ...translations].map(t => (
                    <button key={t.title || 'none'} onClick={() => setSlideTranslation(t.title)}
                      className={`h-7 px-3 rounded-full border text-xs font-medium transition-colors ${
                        slideTranslation === t.title ? 'border-accent bg-accent/20 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5]'
                      }`}>{t.title || 'None'}</button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Long lines: split onto two rows on the slide (the lyrics themselves don't change) */}
        <div className="rounded-xl border border-border bg-card px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium">Long lines</p>
            <label className="flex items-center gap-2 text-xs text-muted cursor-pointer">
              <input type="checkbox" checked={autoBreaks} onChange={e => setAutoBreaks(e.target.checked)} className="accent-[#0e7490]" />
              Split long lines automatically
            </label>
          </div>
          <p className="text-[11px] text-muted leading-snug">
            A long line shows as two rows on the slide so the text stays large. <span className="text-accent-light">/</span> marks the split — click the line to move it to where the singers breathe, or keep it on one line. The words come from the <strong>Chord Chart</strong> — change them there.
          </p>
        </div>

        {/* Title slide: added automatically before the song's first slide */}
        <div className="rounded-xl border border-border bg-card flex items-center gap-3 overflow-hidden">
          <div className="flex-1 px-3 py-2.5 min-w-0">
            <p className="text-sm font-medium">Title slide</p>
            <p className="text-[11px] text-muted leading-snug">Shown first when the song is presented — the song's name and artist, made automatically.</p>
          </div>
          <div className="w-44 shrink-0 px-2 py-2 border-l border-border/40">
            <div className="aspect-video rounded bg-black border border-border/60 flex flex-col items-center justify-center px-1.5 text-center overflow-hidden" style={{ containerType: 'inline-size' }}>
              <p className="text-white font-bold leading-tight" style={{ fontSize: '9cqw' }}>{title || 'Song title'}</p>
              {artist && <p className="text-white/70 font-semibold leading-tight mt-0.5" style={{ fontSize: '5cqw' }}>{artist}</p>}
            </div>
          </div>
        </div>

        {/* One card per section */}
        {sectionOrder.map(label => {
          const secSlides = sectionsMap[label] || []
          const lps = sectionLPS[label] || linesPerSlide
          const subText = slideTranslation ? translations.find(t => t.title === slideTranslation)?.text : ''
          const secSubs = subText ? translationForSlides(secSlides.map((sl, i) => ({ ...sl, label: i === 0 ? label : null })), subText, rawLyrics) : []
          return (
            <div key={label} className="rounded-xl border border-border bg-card overflow-hidden">
              {/* Section header — compact */}
              <div className="flex items-center justify-between px-3 py-2 bg-accent/5 border-b border-border">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-widest text-accent-light">{label}</span>
                  <span className="text-[10px] text-muted">{secSlides.length} slide{secSlides.length !== 1 ? 's' : ''}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-muted">Lines/slide</span>
                  <div className="flex gap-0.5">
                    {[2, 3, 4].map(n => (
                      <button key={n} onClick={() => reformatSection(label, n)}
                        className={`w-6 h-6 rounded border text-[11px] font-medium transition-colors ${
                          lps === n
                            ? 'border-accent bg-accent/20 text-accent-light'
                            : 'border-border text-muted hover:text-[#f5f5f5] hover:border-accent/40'
                        }`}>{n}</button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Slides — label column | lyrics column */}
              <div className="divide-y divide-border/40">
                {secSlides.map((slide, si) => (
                  <div key={si} className="group/slide flex items-stretch hover:bg-[#1a1a1a] transition-colors">
                    {/* Left: slide label + reorder/delete controls */}
                    <div className="w-20 shrink-0 flex flex-col justify-between px-3 py-2.5 border-r border-border/40">
                      <span className="text-[9px] font-semibold uppercase tracking-wider text-muted">Slide {si + 1}</span>
                      <div className="flex items-center gap-0.5 opacity-0 group-hover/slide:opacity-100 transition-opacity mt-2">
                        <button disabled={si === 0} onClick={() => moveSecSlide(label, si, -1)}
                          className="p-0.5 rounded hover:bg-[#333] text-muted hover:text-[#f5f5f5] disabled:opacity-20">
                          <ArrowUp size={10} />
                        </button>
                        <button disabled={si === secSlides.length - 1} onClick={() => moveSecSlide(label, si, 1)}
                          className="p-0.5 rounded hover:bg-[#333] text-muted hover:text-[#f5f5f5] disabled:opacity-20">
                          <ArrowDown size={10} />
                        </button>
                        <button onClick={() => removeSecSlide(label, si)}
                          className="p-0.5 rounded hover:bg-red-700/30 text-muted hover:text-red-400">
                          <Trash2 size={10} />
                        </button>
                      </div>
                    </div>

                    {/* Right: editable lyric lines */}
                    <div className="flex-1 px-3 py-2 space-y-0.5">
                      {slide.lines.map((line, li) => (
                        <div key={li}>
                        <LineWithBreak line={line} breaks={lineBreaks} auto={autoBreaks}
                          editing={breakEditing === lineKey(line)}
                          onEdit={() => setBreakEditing(k => (k === lineKey(line) ? null : lineKey(line)))}
                          onChoose={v => { setBreak(line, v); setBreakEditing(null) }} />
                        {secSubs[si]?.[li] && <p className="text-xs italic text-muted pb-1 leading-snug">{secSubs[si][li]}</p>}
                        </div>
                      ))}
                    </div>
                    <div className="lg:hidden"><SlideMini lines={slide.lines} subs={secSubs[si]} breaks={lineBreaks} auto={autoBreaks} /></div>
                  </div>
                ))}
              </div>


            </div>
          )
        })}
      </div>

      {/* The slides as they'll look, in the song's order — beside the editing pane */}
      <aside className="hidden lg:block sticky top-0 max-h-[calc(100dvh-12rem)] overflow-y-auto rounded-xl border border-border bg-card p-2.5 space-y-2">
        <p className="text-[10px] font-semibold uppercase tracking-widest text-muted px-0.5">Preview · {slides.length + 1} slides</p>
        <div className="aspect-video rounded bg-black border border-border/60 flex flex-col items-center justify-center px-2 text-center overflow-hidden" style={{ containerType: 'inline-size' }}>
          <p className="text-white font-bold leading-tight" style={{ fontSize: '8cqw' }}>{title || 'Song title'}</p>
          {artist && <p className="text-white/70 font-semibold leading-tight mt-0.5" style={{ fontSize: '4.5cqw' }}>{artist}</p>}
        </div>
        {(() => {
          const subs = subTextAll ? translationForSlides(slides, subTextAll, rawLyrics) : []
          return slides.map((sl, i) => (
            <div key={i}>
              {sl.label && <p className="text-[10px] font-semibold uppercase tracking-wider text-accent-light px-0.5 pt-1">{sl.label}</p>}
              <SlidePreview lines={sl.lines} subs={subs[i]} breaks={lineBreaks} auto={autoBreaks} />
            </div>
          ))
        })()}
      </aside>
      </div>
    )
  }

  const songOrderSection = () => {
    if (sectionOrder.length === 0) return (
      <div className="text-center py-10 text-muted space-y-3">
        <ListOrdered size={32} className="mx-auto opacity-30" />
        <p className="text-sm">No sections detected. Go back to the <strong>Chord Chart</strong> and add <code className="bg-card px-1 rounded">[Verse 1]</code>, <code className="bg-card px-1 rounded">[Chorus]</code> etc., then reformat.</p>
      </div>
    )
    const fromLyrics = lyricsOrder(rawLyrics, sectionsMap)
    const same = fromLyrics.length === arrangement.length && fromLyrics.every((l, i) => arrangement[i].label === l)
    return (
      <div className="space-y-3">
        <ArrangementBuilder
          title="Arrangement"
          sections={sectionOrder}
          slideCounts={Object.fromEntries(sectionOrder.map(l => [l, (sectionsMap[l] || []).length]))}
          arrangement={arrangement}
          onChange={setOrder}
          canReset={fromLyrics.length > 0 && !same}
          onReset={() => setOrder(fromLyrics.map(label => ({ id: crypto.randomUUID(), label })))}
        />
        <p className="text-xs text-muted text-center">Drag <span className="inline-block align-middle">⋮⋮</span> to reorder · change the words in the <strong>Chord Chart</strong></p>
      </div>
    )
  }

  const youtubeId = ytIdOf(youtubeUrl)
  const ytSearchPage = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${title} ${artist}`.trim())}`

  const findOnYoutube = async () => {
    setYt({ status: 'loading', results: [] })
    try {
      const res = await fetch('/api/youtube-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: `${title} ${artist}`.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 501 || res.status === 404) { setYt({ status: 'unconfigured', results: [] }); return }
      if (!res.ok) throw new Error(json.error)
      setYt({ status: json.results?.length ? 'done' : 'error', results: json.results || [] })
    } catch {
      setYt({ status: 'error', results: [] })
    }
  }

  // ── Chord Chart step helpers ──────────────────────────────────────────────────
  const shortKeyName = k => (k || '').replace(/ Major$/, '').replace(/ Minor$/, 'm')
  const applyKey = (root, acc, mode) => {
    const isNash = root === 'Nashville'
    const noteDisplay = !root || isNash ? '' : acc === 'b' ? `${root}♭` : acc === '#' ? `${root}#` : root
    const composed = isNash ? 'Nashville Number System' : root ? `${noteDisplay} ${mode}` : ''
    // The chart is in the song's key: a different "Edit in" view is folded back first.
    commitView(); setEditKey(''); setViewText('')
    setSongKey(composed)
  }
  const handleRoot = r => { setKeyRoot(r); applyKey(r, keyAccidental, keyMode) }
  const handleAcc  = a => { setKeyAccidental(a); applyKey(keyRoot, a, keyMode) }
  const handleMode = m => { setKeyMode(m); applyKey(keyRoot, keyAccidental, m) }

  // Chords in the key being edited, to tap into the chart at the cursor.
  const chordPalette = () => {
    const k = parseKey(editKey || songKey)
    const lookup = k ? DIATONIC_KEY_MAP[k.root]?.[k.accidental || ''] : null
    const diatonic = (lookup ? DIATONIC[lookup] : null) || []
    if (!diatonic.length) return null
    return (
      <div className="flex flex-wrap items-center gap-1">
        {diatonic.map((chord, i) => (
          <button key={chord} onClick={() => insertChordAtCursor(chord)} onMouseDown={e => e.preventDefault()} title={`Insert ${chord}`}
            className="h-7 px-1.5 rounded-lg border border-border bg-surface text-sm font-medium hover:bg-accent/10 hover:border-accent/40 hover:text-accent-light transition-colors">
            <span className="text-[9px] text-muted mr-1">{NUMERALS[i]}</span>{chord}
          </button>
        ))}
      </div>
    )
  }

  const songDetailsRow = () => (
    <>
      {/* Song details on one line: key, tempo, CCLI # (the recording is on the Details step) */}
      <div className="grid grid-cols-[minmax(0,1.6fr)_1fr_1fr] gap-1.5 sm:gap-2">
        <div className="h-9 min-w-0 flex items-center gap-0.5 px-1 rounded-lg border border-border bg-card" title="The key the chart is written in">
          <span className="text-[9px] uppercase tracking-normal sm:tracking-wider text-muted shrink-0 px-0.5">Key</span>
          <select className="min-w-0 flex-1 bg-transparent text-sm font-semibold focus:outline-none" value={keyRoot} onChange={e => handleRoot(e.target.value)} aria-label="Key note">
            <option value="">—</option>
            {KEY_ROOTS.map(r => <option key={r} value={r}>{r}</option>)}
            <option value="Nashville">Nashville</option>
          </select>
          {keyRoot && keyRoot !== 'Nashville' && (
            <>
              <select className="w-8 bg-transparent text-sm focus:outline-none" value={keyAccidental} onChange={e => handleAcc(e.target.value)} aria-label="Sharp or flat">
                {[['', '♮'], ['#', '♯'], ['b', '♭']].map(([val, sym]) => (
                  <option key={val} value={val} disabled={!DIATONIC_KEY_MAP[keyRoot]?.[val]}>{sym}</option>
                ))}
              </select>
              <select className="w-11 bg-transparent text-xs focus:outline-none" value={keyMode} onChange={e => handleMode(e.target.value)} aria-label="Major or minor">
                <option value="Major">Maj</option><option value="Minor">Min</option>
              </select>
            </>
          )}
        </div>
        <label className="h-9 min-w-0 flex items-center justify-center gap-1 px-1 sm:px-1.5 rounded-lg border border-border bg-card focus-within:border-accent cursor-text">
          <span className="text-[9px] uppercase tracking-normal sm:tracking-wider text-muted shrink-0">BPM</span>
          <input className="w-full min-w-0 max-w-[2.75rem] bg-transparent text-[13px] sm:text-sm font-semibold tracking-tight sm:tracking-normal focus:outline-none placeholder:font-normal placeholder:text-muted/40 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            type="number" inputMode="numeric" min="40" max="240" placeholder={hint("75")} value={bpm} onChange={e => setBpm(e.target.value)} />
        </label>
        <label className="h-9 min-w-0 flex items-center justify-center gap-1 px-1 sm:px-1.5 rounded-lg border border-border bg-card focus-within:border-accent cursor-text">
          <span className="text-[9px] uppercase tracking-normal sm:tracking-wider text-muted shrink-0">CCLI</span>
          <input className="w-full min-w-0 max-w-[4.5rem] bg-transparent text-[13px] sm:text-sm font-semibold tracking-tight sm:tracking-normal focus:outline-none placeholder:font-normal placeholder:text-muted/40" inputMode="numeric" placeholder={hint("22025")} value={ccliNumber}
            onChange={e => setCcliNumber(e.target.value.replace(/[^\d]/g, ''))} />
        </label>
      </div>

    </>
  )

  // ── Details step: recording, song order, notes, keys, song filters ───────────
  // The linked video's title and channel: from the search result, or looked up for a pasted link.
  useEffect(() => {
    const id = ytIdOf(youtubeUrl)
    if (!id || ytInfo?.id === id) return
    let gone = false
    const t = setTimeout(async () => {
      try {
        const res = await fetch('/api/youtube-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
        const json = await res.json().catch(() => ({}))
        if (!gone && res.ok && json.title) setYtInfo({ id, title: json.title, channel: json.channel || '' })
      } catch { /* the thumbnail still shows */ }
    }, 400)
    return () => { gone = true; clearTimeout(t) }
  }, [youtubeUrl])   // eslint-disable-line react-hooks/exhaustive-deps

  const recordingCard = () => {
    const info = ytInfo?.id === youtubeId ? ytInfo : null
    return (
      <div className="rounded-xl border border-border bg-card p-3 space-y-2">
        <div className="flex items-center gap-2">
          <Youtube size={15} className="text-red-400" />
          <p className="text-sm font-semibold mr-auto">Audio</p>
          {youtubeId && !ytOpen && (
            <button type="button" onClick={() => setYtOpen(true)} className="h-7 px-2.5 rounded-lg border border-border text-xs text-muted hover:text-[#f5f5f5] flex items-center gap-1"><Pencil size={11} /> Change</button>
          )}
        </div>
        {youtubeId && !ytOpen ? (
          <a href={youtubeUrl} target="_blank" rel="noreferrer" title="Open on YouTube (new tab)"
            className="flex gap-3 rounded-lg hover:bg-[#1a1a1a] p-1 -m-1 transition-colors group">
            <span className="relative shrink-0 w-40 sm:w-48 aspect-video rounded-lg overflow-hidden bg-black">
              <img src={`https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg`} alt="" className="w-full h-full object-cover" />
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="w-10 h-7 rounded-lg bg-red-600/90 group-hover:bg-red-600 flex items-center justify-center"><Play size={13} fill="white" className="text-white" /></span>
              </span>
            </span>
            <span className="min-w-0 py-0.5">
              <span className="block text-sm font-semibold leading-snug line-clamp-2">{info?.title || title || 'YouTube video'}</span>
              <span className="block text-xs text-muted mt-1 truncate">{info?.channel || artist}</span>
              <span className="block text-[11px] text-muted/70 mt-1">Plays from the Song Library's Song Viewer, for practice</span>
            </span>
          </a>
        ) : !ytOpen ? (
          <button type="button" onClick={() => setYtOpen(true)}
            className="w-full h-16 rounded-lg border border-dashed border-border text-sm text-muted hover:text-[#f5f5f5] hover:border-red-500/50 flex items-center justify-center gap-2">
            <Youtube size={16} className="text-red-400" /> Link a YouTube recording for practice
          </button>
        ) : null}
      {ytOpen && (
        <div className="rounded-xl border border-red-500/30 bg-surface/60 p-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <input className="input flex-1 min-w-[12rem] !h-9 text-sm" placeholder="Paste a YouTube link, or find one →" autoFocus
              value={youtubeUrl} onChange={e => setYoutubeUrl(e.target.value)} />
            <button type="button" onClick={findOnYoutube} disabled={!title.trim() || yt.status === 'loading'}
              className="btn-secondary flex items-center gap-1.5 !h-9 !py-0 text-sm shrink-0 disabled:opacity-40">
              {yt.status === 'loading' ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />} Find on YouTube
            </button>
          </div>
          {(yt.status === 'unconfigured' || yt.status === 'error') && (
            <p className="text-[11px] text-amber-400/90">
              {yt.status === 'unconfigured' ? 'Automatic search isn\'t set up on this server yet.' : 'No results, or the search failed.'}{' '}
              <a href={ytSearchPage} target="_blank" rel="noreferrer" className="underline hover:text-accent-light">Search YouTube</a> and paste the link above.
            </p>
          )}
          {yt.status === 'done' && (
            <ul className="space-y-1">
              {yt.results.map(v => (
                <li key={v.id}>
                  <button type="button" onClick={() => { setYoutubeUrl(`https://www.youtube.com/watch?v=${v.id}`); setYtInfo({ id: v.id, title: v.title, channel: v.channel }); setYt({ status: 'idle', results: [] }) }}
                    className="w-full flex items-center gap-2.5 p-1.5 rounded-lg border border-border hover:border-accent/50 hover:bg-[#1a1a1a] text-left transition-colors">
                    {v.thumbnail && <img src={v.thumbnail} alt="" className="w-16 h-9 rounded object-cover shrink-0" />}
                    <span className="min-w-0">
                      <span className="block text-sm truncate">{v.title}</span>
                      <span className="block text-[11px] text-muted truncate">{v.channel}</span>
                    </span>
                    <span className="ml-auto text-xs text-accent-light shrink-0">Select</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-2">
            {youtubeId && <img src={`https://img.youtube.com/vi/${youtubeId}/mqdefault.jpg`} alt="" className="w-20 h-11 rounded object-cover" />}
            {youtubeUrl && <button type="button" onClick={() => setYoutubeUrl('')} className="flex items-center gap-1 text-xs text-muted hover:text-red-400"><Trash2 size={12} /> Remove</button>}
            <button type="button" onClick={() => { setYtOpen(false); setYt({ status: 'idle', results: [] }) }}
              className="ml-auto btn-primary !h-8 !py-0 !px-3 text-sm flex items-center gap-1.5">
              {youtubeId ? <><Check size={13} /> Save</> : 'Done'}
            </button>
          </div>
          {youtubeUrl && !youtubeId && <p className="text-[11px] text-amber-400/90">That doesn't look like a YouTube video link.</p>}
        </div>
      )}
      </div>
    )
  }

  const createLeaderNote = async () => {
    setNoteBusy(true); setNoteErr(null)
    try {
      const chartNow = step === 1 ? commitView() : chordChart
      const note = await writeLeaderNote({ title: title.trim(), artist: artist.trim(), lyrics: chartNow.trim() ? lyricsFromChart(chartNow) : rawLyrics })
      setLeaderNote(note)
      setNoteSheet('view')
    } catch (e) { setNoteErr(e.message || 'Could not write the note.') }
    setNoteBusy(false)
  }

  const notesCards = () => (
    <>
      {/* Worship Leader Note: actions above the pane (like Add Key); the note listed like a file below. */}
      <div className="rounded-xl border border-border bg-card px-3 py-2 space-y-2">
        <div className="flex items-center gap-2 py-1">
          <p className="text-sm font-semibold mr-auto">Worship Leader Note</p>
          {leaderNote ? (
            <button type="button" onClick={() => setNoteSheet('edit')}
              className="h-8 px-3 rounded-lg border border-accent/50 bg-accent/10 text-xs font-medium text-accent-light hover:bg-accent/20 transition-colors flex items-center gap-1">
              <Pencil size={12} /> Edit
            </button>
          ) : (
            <>
              <button type="button" onClick={() => requirePro('AI Worship Leader Notes') && createLeaderNote()} disabled={noteBusy || (pro && !title.trim())}
                className={`h-8 px-3 rounded-lg border border-accent/50 bg-accent/10 text-xs font-medium text-accent-light hover:bg-accent/20 transition-colors disabled:opacity-40 flex items-center gap-1 ${locked(pro)}`}>
                {noteBusy ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} {noteBusy ? 'Writing…' : 'Create with AI'}
              </button>
              <button type="button" onClick={() => { setLeaderNote({ summary: '', reflection: '', verses: [] }); setNoteSheet('edit') }} disabled={noteBusy}
                className="h-8 px-3 rounded-lg border border-accent/50 bg-accent/10 text-xs font-medium text-accent-light hover:bg-accent/20 transition-colors disabled:opacity-40 flex items-center gap-1">
                <Plus size={12} /> Write My Own
              </button>
            </>
          )}
        </div>
        {leaderNote ? (
          <div className="flex items-center gap-2 rounded-lg border border-border hover:border-[#555] bg-surface/60 transition-colors">
            <button type="button" onClick={() => setNoteSheet('view')} className="flex-1 min-w-0 flex items-center gap-3 p-2 text-left" title="Open the note">
              <span className="w-10 h-10 shrink-0 rounded-lg bg-amber-400/15 flex items-center justify-center"><NotebookPen size={18} className="text-amber-300" /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium truncate">Worship Leader Note{title.trim() ? ` · ${title.trim()}` : ''}</span>
                <span className="block text-xs text-muted truncate">{leaderNote.summary || leaderNote.reflection || 'No text yet'}</span>
                {leaderNote.verses?.length > 0 && <span className="block text-[11px] text-muted truncate">{leaderNote.verses.map(v => v.reference).join(' · ')}</span>}
              </span>
            </button>
            <button type="button" onClick={() => window.confirm('Remove this Worship Leader Note from the song?') && setLeaderNote(null)} aria-label="Remove the Worship Leader Note" title="Remove"
              className="w-8 h-8 mr-1.5 shrink-0 rounded-lg flex items-center justify-center text-muted hover:text-red-400 hover:bg-[#2e2e2e]"><Trash2 size={14} /></button>
          </div>
        ) : (
          <p className="text-[11px] text-muted leading-snug pb-1">None yet. A summary, a reflection and 2–3 Scripture verses for leading this song, saved with the song and opened from the note button in the Song Viewer.</p>
        )}
        {noteErr && <p className="text-xs text-red-400">{noteErr}</p>}
      </div>

      <div className="rounded-xl border border-border bg-card p-3 space-y-1.5">
        <div className="flex items-center gap-2">
          <StickyNote size={15} className="text-sky-300" />
          <p className="text-sm font-semibold mr-auto">Band Note</p>
          <p className="text-[11px] text-muted">Everyone in the set sees it</p>
        </div>
        <textarea className="input resize-y text-sm min-h-[4.5rem]" value={bandNote} onChange={e => setBandNote(e.target.value)}
          placeholder="e.g. Keys only on V1 · drums in at the chorus · tag the last chorus twice" />
      </div>

      {noteSheet && leaderNote && (
        <LeaderNoteSheet key={noteSheet} note={leaderNote} title={title} artist={artist} canEdit startEditing={noteSheet === 'edit'}
          onSave={async note => { setLeaderNote(note.summary || note.reflection || note.verses.length ? note : null) }}
          onClose={() => { setNoteSheet(null); setLeaderNote(n => (n && (n.summary || n.reflection || n.verses?.length) ? n : null)) }} />
      )}
    </>
  )

  const renderStep3 = () => {
    const removeKey = k => setTransposedKeys(prev => prev.filter(x => x !== k))
    const others = transposedKeys.filter(k => k !== songKey)
    const pref = preferredKey && (preferredKey === songKey || transposedKeys.includes(preferredKey)) ? preferredKey : songKey
    const keyChip = k => (
      <button key={k} type="button" onClick={() => setAddKeyOpen({ key: k })} title="Note, preferred key, remove"
        className={`h-8 pl-2.5 pr-2 rounded-lg border flex items-center gap-1.5 text-left transition-colors max-w-full ${pref === k ? 'border-accent/60 bg-accent/10' : 'border-border hover:border-[#555]'}`}>
        <span className="text-sm font-bold">{shortKeyName(k)}</span>
        {pref === k && <Star size={11} fill="currentColor" className="text-accent-light shrink-0" aria-label="Preferred" />}
        {keyNotes[k] && <span className="text-xs text-muted truncate max-w-[10rem]">{keyNotes[k]}</span>}
        <Pencil size={10} className="text-muted shrink-0" />
      </button>
    )
    const current = language || guessedLanguage || 'English'
    const main = user?.user_metadata?.library_language || DEFAULT_LIBRARY_LANGUAGE
    const langs = [...new Set([main, current, ...libraryLanguages])]
    const customOcc = occasions.filter(o => !OCCASIONS.includes(o))
    const hiddenBy = [...occasions, ...(current !== main ? [current] : [])]

    return (
    <div className="space-y-4">
      {lookup.status === 'loading' && (
        <div className="flex items-center gap-2 text-xs text-muted"><Loader2 size={12} className="animate-spin" /> Looking up original song details…</div>
      )}
      {lookup.status === 'done' && (
        <div className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-[11px] text-accent-light flex items-start gap-2">
          <Sparkles size={12} className="shrink-0 mt-0.5" />
          <span>Auto-filled from the original song: {lookup.filled.join(', ')}. These are best-effort suggestions — please verify and edit as needed.</span>
        </div>
      )}

      {/* Order: Arrangement, Keys, Worship Leader Note, Band Note, Song Filters, Audio, Delete Song */}
      {songOrderSection()}

      {/* Keys: label column, keys beside it */}
      <div className="rounded-xl border border-border bg-card px-3 py-2">
        <div className="flex items-center gap-2 py-1">
          <p className="text-sm font-semibold mr-auto">Keys</p>
          {keysSaved && <span className="flex items-center gap-1 text-[11px] text-green-400"><Check size={12} /> Saved</span>}
          <button type="button" disabled={!songKey || songKey === 'Nashville Number System'} onClick={() => { setAddKeyOpen(true); setKeysSaved(false) }}
            className="h-8 px-3 rounded-lg border border-accent/50 bg-accent/10 text-xs font-medium text-accent-light hover:bg-accent/20 transition-colors disabled:opacity-30 disabled:cursor-not-allowed flex items-center gap-1">
            <Plus size={12} /> Add Key
          </button>
        </div>
        {!songKey ? (
          <p className="text-[11px] text-muted pb-2">Set the song's Key on the Chord Chart step to add other keys.</p>
        ) : (
          <div className="divide-y divide-border/60">
            <FieldRow label="Song key">{keyChip(songKey)}</FieldRow>
            <FieldRow label="Other keys">
              {others.length ? <div className="flex flex-wrap gap-1.5">{others.map(keyChip)}</div>
                : <p className="text-xs text-muted">None yet — Add Key for a key the team also sings it in.</p>}
            </FieldRow>
            <p className="text-[11px] text-muted py-1.5">★ The Song Library opens songs in the preferred key. Tap a key for its note.{others.length > 0 && !hasChords(chordChart) ? ' No chords in the chart yet.' : ''}</p>
          </div>
        )}
      </div>
      {addKeyOpen && (
        <AddKeyDialog songKey={songKey} existing={transposedKeys} editing={addKeyOpen.key}
          note={addKeyOpen.key ? keyNotes[addKeyOpen.key] || '' : ''} saving={saving}
          preferred={addKeyOpen.key ? pref === addKeyOpen.key : false}
          onPreferred={addKeyOpen.key ? () => { setPreferredKey(addKeyOpen.key); setAddKeyOpen(false) } : undefined}
          onRemove={addKeyOpen.key && addKeyOpen.key !== songKey ? () => { removeKey(addKeyOpen.key); if (preferredKey === addKeyOpen.key) setPreferredKey(''); setAddKeyOpen(false) } : undefined}
          onClose={() => setAddKeyOpen(false)}
          onSave={async (k, note) => {
            const nextKeys = k === songKey || transposedKeys.includes(k) ? transposedKeys : [...transposedKeys, k]
            const nextNotes = { ...keyNotes, [k]: note.trim() }
            setTransposedKeys(nextKeys); setKeyNotes(nextNotes)
            const ok = await handleSave({ keys: nextKeys, notes: nextNotes, stayOpen: true })
            if (ok) { setAddKeyOpen(false); setKeysSaved(true) }
          }} />
      )}

      <div className="grid lg:grid-cols-2 gap-4 items-start">{notesCards()}</div>

      {/* Song Filters: label column, choices beside it */}
      <div className="rounded-xl border border-border bg-card px-3 py-2">
        <p className="text-sm font-semibold py-1">Song Filters</p>
        <div className="divide-y divide-border/60">
          <FieldRow label="Rotation">
            <div className="flex items-center gap-3 min-h-[1.75rem]">
              <button type="button" role="switch" aria-checked={rotation === true} aria-label="Add to Rotation List"
                onClick={() => setRotation(rotation !== true)}
                className={`relative w-11 h-6 rounded-full transition-colors duration-200 shrink-0 ${rotation === true ? 'bg-accent' : 'bg-stone-400'}`}>
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform duration-200 ${rotation === true ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
              <p className="text-xs text-muted leading-none">On the Rotation List — songs the team plays regularly.</p>
            </div>
          </FieldRow>
          <FieldRow label="Language" top>
            <div className="flex flex-wrap gap-1.5 items-center">
              {langs.map(l => <Chip key={l} tone={l === main ? 'accent' : 'amber'} on={current === l} onClick={() => setLanguage(l)}>{l}</Chip>)}
              <div className="w-32"><AddRow placeholder="Language" list="song-languages" onAdd={v => setLanguage(LANGUAGES.find(x => x.toLowerCase() === v.toLowerCase()) || v)} /></div>
              <datalist id="song-languages">{LANGUAGES.filter(l => !langs.includes(l)).map(l => <option key={l} value={l} />)}</datalist>
            </div>
          </FieldRow>
          <FieldRow label="Themes" top>
            <div className="flex flex-wrap gap-1.5 items-center">
              {[...THEMES, ...themes.filter(t => !THEMES.includes(t))].map(t => (
                <Chip key={t} on={themes.includes(t)} onClick={() => setThemes(prev => (prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]))}
                  onRemove={THEMES.includes(t) ? undefined : () => setThemes(prev => prev.filter(x => x !== t))} removeLabel={`Delete theme ${t}`}>{t}</Chip>
              ))}
              <div className="w-32">
                {addingTheme ? (
                  <input autoFocus className="input !h-8 !py-0 !px-2 text-xs" placeholder="New theme"
                    value={themeInput} onChange={e => setThemeInput(e.target.value)} onBlur={() => addTheme(themeInput)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTheme(themeInput) } if (e.key === 'Escape') { setThemeInput(''); setAddingTheme(false) } }} />
                ) : (
                  <button type="button" onClick={() => setAddingTheme(true)}
                    className="w-full flex items-center gap-1.5 px-2 h-8 rounded-lg border border-dashed border-border text-xs text-muted hover:text-[#f5f5f5]">
                    <Plus size={11} /> Theme
                  </button>
                )}
              </div>
            </div>
          </FieldRow>
          <FieldRow label="Occasion" top>
            <div className="flex flex-wrap gap-1.5 items-center">
              {[...OCCASIONS, ...customOcc].map(o => (
                <Chip key={o} tone="amber" on={occasions.includes(o)} onClick={() => setOccasions(prev => (prev.includes(o) ? prev.filter(x => x !== o) : [...prev, o]))}
                  onRemove={OCCASIONS.includes(o) ? undefined : () => setOccasions(prev => prev.filter(x => x !== o))} removeLabel={`Delete occasion ${o}`}>{o}</Chip>
              ))}
              <div className="w-32"><AddRow label="Occasion" placeholder="New occasion" onAdd={v => {
                const o = OCCASIONS.find(x => x.toLowerCase() === v.toLowerCase()) || v
                setOccasions(prev => (prev.includes(o) ? prev : [...prev, o]))
              }} /></div>
            </div>
          </FieldRow>
        </div>
        <p className={`text-[11px] leading-snug rounded-lg px-2.5 py-1.5 mb-1 ${hiddenBy.length ? 'bg-amber-500/10 text-amber-200/90' : 'text-muted'}`}>
          {hiddenBy.length
            ? `Hidden from the Song Library's main list (${hiddenBy.join(', ')}). Show it any time from the library's sort menu, or by searching.`
            : `Occasion songs and songs not in ${main} are hidden from the Song Library's main list.`}
        </p>
      </div>

      {recordingCard()}

      {/* CCLI reminder */}
      <div className="rounded-xl border border-border/50 bg-card/50 p-3 flex items-start gap-3">
        <Lock size={13} className="text-muted shrink-0 mt-0.5" />
        <p className="text-[11px] text-muted leading-relaxed">
          Song lyrics are protected by copyright. Verify your church's license at <a href="https://ccli.com" target="_blank" rel="noreferrer" className="underline hover:text-accent-light">ccli.com</a>.
        </p>
      </div>
      {song?.id && onDelete && (
        <div className="pt-1">
          <button type="button" onClick={() => { if (confirmDelete) { onDelete(song); onClose() } else setConfirmDelete(true) }}
            onBlur={() => setConfirmDelete(false)}
            className={`h-10 px-4 rounded-xl border text-sm font-medium flex items-center gap-2 transition-colors ${
              confirmDelete ? 'border-red-600 bg-red-700 text-white' : 'border-red-500/40 text-red-400 hover:bg-red-500/10'}`}>
            <Trash2 size={15} /> {confirmDelete ? 'Click again to delete this song' : 'Delete Song'}
          </button>
        </div>
      )}
    </div>
    )
  }

  // Unsaved-changes guard: closing with edits asks to Save or Discard instead of losing them.
  const snapshot = JSON.stringify([title, artist, ccliNumber, rawLyrics, chordChart, leaderNote, bandNote, songKey, bpm, themes, occasions, rotation, transposedKeys, keyNotes, preferredKey, youtubeUrl, linesPerSlide, translations, language, slideTranslation, lineBreaks, autoBreaks])
  const initialSnapshot = useRef(null)
  if (initialSnapshot.current === null) initialSnapshot.current = snapshot
  const dirty = snapshot !== initialSnapshot.current
  // Editing an existing song: X saves any changes and closes. A new song asks Save / Discard.
  const editing = !!song?.id
  const requestClose = () => {
    if (saving) return
    if (!dirty) return onClose()
    if (editing) return handleSave()
    setConfirmLeave(true)
  }

  // ── Render ───────────────────────────────────────────────────────────────────
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-[2dvh] bg-black/70">
      {/* As large as the window allows: preparing a song is real work. */}
      <div className="bg-surface border border-border rounded-2xl w-full max-w-[1400px] h-[calc(100dvh-1.5rem)] sm:h-[96dvh] flex flex-col">

        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
          <div className="flex items-center gap-3">
            <Music2 size={18} className="text-accent-light" />
            <h2 className="text-lg font-semibold">{isNew ? 'Add Song' : 'Edit Song'}</h2>
            {title && <span className="text-muted text-sm hidden sm:block">— {title}</span>}
          </div>
          <div className="flex items-center gap-1">
            <button onClick={requestClose} disabled={saving} className="btn-ghost p-1.5 rounded-lg" aria-label={editing && dirty ? 'Save and close' : 'Close'}
              title={editing && dirty ? 'Save and close' : 'Close'}>
              {saving ? <Loader2 size={18} className="animate-spin" /> : <X size={18} />}
            </button>
          </div>
        </div>

        {/* Progress stepper */}
        <Stepper current={step} maxReached={maxReached} isNew={isNew} onSelect={jumpTo} />
        {review?.status === 'needs_review' && (
          <ReviewBar review={review} step={step} onToggle={toggleCheck} onJump={jumpTo} saving={saving}
            hints={reviewHints({ raw_lyrics: rawLyrics, slides, artist, ccli_number: ccliNumber,
              metadata: { chord_chart: chordChart, key: songKey, bpm, language: language || guessedLanguage, translations } })}
            onReady={() => handleSave({ stayOpen: true, review: { ...review, status: 'ready', reviewed_at: new Date().toISOString(),
              reviewed_by: user?.user_metadata?.full_name || user?.email || '' } })} />
        )}
        {error && <p className="px-4 py-2 text-sm text-red-400 border-b border-red-500/30 bg-red-500/10 shrink-0">{error}</p>}

        {/* Step content */}
        <div className="overflow-y-auto flex-1 p-4 sm:p-5">
          {step === 1 && renderStep1()}
          {/* On Slides and Details, the song being edited, in case you come back to it later */}
          {step > 1 && (title.trim() || artist.trim()) && (
            <div className="mb-3 flex items-baseline gap-2 min-w-0">
              <Music2 size={15} className="text-accent-light shrink-0 self-center" />
              <p className="min-w-0 truncate"><span className="text-base font-semibold">{title.trim() || 'Untitled song'}</span>
                {artist.trim() && <span className="text-sm text-muted"> · {artist.trim()}</span>}</p>
            </div>
          )}
          {step === 2 && renderStep2()}
          {step === 3 && renderStep3()}

          {/* Editing on a phone: Back / Delete / Next at the end of the page (X saves and closes) */}
          {editing && (
            <div className="sm:hidden mt-6 pt-4 border-t border-border flex items-center gap-2">
              {step > 1 && (
                <button onClick={() => setStep(st => st - 1)} aria-label="Back" title="Back" className="btn-secondary h-10 w-12 !p-0 flex items-center justify-center">
                  <ArrowLeft size={18} />
                </button>
              )}
              {onDelete && step !== 3 && (
                <button onClick={() => { if (confirmDelete) { onDelete(song); onClose() } else setConfirmDelete(true) }}
                  onBlur={() => setConfirmDelete(false)}
                  aria-label={confirmDelete ? 'Tap again to delete' : 'Delete song'} title={confirmDelete ? 'Tap again to delete' : 'Delete song'}
                  className={`h-10 w-12 rounded-lg border flex items-center justify-center transition-colors ${
                    confirmDelete ? 'border-red-600 bg-red-700 text-white ring-2 ring-red-500/50' : 'border-border text-muted hover:text-red-400 hover:border-red-500/50'
                  }`}>
                  <Trash2 size={18} />
                </button>
              )}
              {step < 3 ? (
                <button onClick={() => goTo(step + 1)} disabled={!canAdvance()} aria-label="Next" title="Next" className="ml-auto btn-primary h-10 w-12 !p-0 flex items-center justify-center disabled:opacity-40">
                  <ChevronRight size={20} />
                </button>
              ) : null}
            </div>
          )}
        </div>

        {confirmLeave && (
          <div className="flex flex-wrap items-center gap-2 px-3 sm:px-5 py-2.5 border-t border-amber-500/30 bg-amber-500/10 text-sm shrink-0">
            <span className="mr-auto text-amber-200">You have unsaved changes.</span>
            <button onClick={() => { setConfirmLeave(false); onClose() }} className="btn-ghost !py-1 !px-3 text-sm">Discard</button>
            <button onClick={() => { setConfirmLeave(false); handleSave() }} disabled={saving} className="btn-primary !py-1 !px-3 text-sm flex items-center gap-1.5"><Save size={14} /> Save</button>
          </div>
        )}

        {/* Footer navigation */}
        <div className={`${editing ? 'hidden sm:flex' : 'flex'} items-center justify-between px-3 sm:px-5 py-3 border-t border-border shrink-0 gap-2 sm:gap-3`}>
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button onClick={() => setStep(s => s - 1)} aria-label="Back" title="Back"
                className="btn-secondary flex items-center justify-center gap-1.5 !px-3 sm:!px-4 h-9">
                <ArrowLeft size={15} /><span className="hidden sm:inline">Back</span>
              </button>
            )}
            {song?.id && onDelete && step !== 3 && (
              <button onClick={() => { if (confirmDelete) { onDelete(song); onClose() } else setConfirmDelete(true) }}
                onBlur={() => setConfirmDelete(false)}
                aria-label={confirmDelete ? 'Tap again to delete this song' : 'Delete song'} title={confirmDelete ? 'Tap again to delete' : 'Delete song'}
                className={`flex items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-3 rounded-lg border text-sm transition-colors ${
                  confirmDelete ? 'border-red-600 bg-red-700 text-white' : 'border-border text-muted hover:text-red-400 hover:border-red-500/50'
                }`}>
                <Trash2 size={15} /><span className="hidden sm:inline">{confirmDelete ? 'Click again to delete' : 'Delete'}</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {/* Save is always available once we have lyrics */}
            {chartText.trim() && (
              <button onClick={() => handleSave()} disabled={saving} aria-label="Save song" title="Save song"
                className="btn-secondary flex items-center justify-center gap-1.5 !px-3 sm:!px-4 h-9">
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                <span className="hidden sm:inline">{saving ? 'Saving…' : 'Save Song'}</span>
              </button>
            )}

            {step < 3 ? (
              <button onClick={() => goTo(step + 1)} disabled={!canAdvance()}
                aria-label={step === 1 ? 'Next: Slides' : 'Next: Song Details'}
                className="btn-primary flex items-center justify-center gap-1.5 !px-3 sm:!px-4 h-9 disabled:opacity-40">
                <span className="hidden sm:inline">{step === 1 ? 'Slides' : 'Song Details'}</span>
                <ChevronRight size={16} />
              </button>
            ) : (
              <button onClick={() => handleSave()} disabled={saving} aria-label="Save and finish" title="Save & Finish"
                className="btn-primary flex items-center justify-center gap-1.5 !px-3 sm:!px-4 h-9">
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Check size={16} />}
                <span className="hidden sm:inline">{saving ? 'Saving…' : 'Save & Finish'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
