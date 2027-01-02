import { useState, useEffect, useMemo } from 'react'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../contexts/AuthContext'
import { useChurch } from '../../contexts/ChurchContext'
import { useUpgrade, locked } from '../../contexts/UpgradeContext'
import { leaderNoteOf } from '../../lib/songNotes'
import { writeLeaderNote, saveSongMeta, LeaderNoteSheet } from '../songs/SongNotes'
import { X, Music, Star, Megaphone, Search, Plus, FolderOpen, Monitor, Sparkles, Image, Folder, Upload, Loader2, Trash2, Filter, NotebookPen, Check } from 'lucide-react'
import { filesToSlideImages } from '../../lib/importSlides'
import ContentPicker from './ContentPicker'
import CustomSlideDesigner from './CustomSlideDesigner'
import TitleSlide from '../TitleSlide'
import TitleSlideToolbar from '../TitleSlideToolbar'
import SongEditor from '../songs/SongEditor'
import { songLanguage, songThemes, songOccasions, THEMES, DEFAULT_LIBRARY_LANGUAGE } from '../../lib/songTags'

// Text slides and the separate Presentation tab were retired: slides come from the Content Library
// (PDFs and images). Existing text / presentation items in sets can still be edited.
const ITEM_TYPES = [
  { id: 'custom',       label: 'Custom Slide',  icon: Sparkles },
  { id: 'content',      label: 'Content',       icon: FolderOpen },
  { id: 'song',         label: 'Song',          icon: Music },
  { id: 'note',         label: 'Worship Leader Note', short: 'Leader Note', icon: NotebookPen },
]

const MEDIA_ICONS  = { presentation: Monitor, image: Image }
const MEDIA_COLORS = {
  presentation: 'text-blue-400 bg-blue-400/10',
  image:        'text-green-400 bg-green-400/10',
}

export default function AddItemModal({ onClose, onAdd, onAddNotes, setSongs: setSongItems = [], item, onDelete }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const editing = !!item
  const { user } = useAuth()
  const { scope, isEditor } = useChurch()
  const { pro, requirePro } = useUpgrade()   // AI Worship Leader Notes are Pro
  const [type, setType] = useState(item ? (item.type === 'media' && item.content?.custom_slide ? 'custom' : item.type === 'media' ? (item.content?.files || item.content?.media_id || item.content?.media_category !== 'presentation' ? 'content' : 'announcement') : item.type) : 'custom')
  const [songs, setSongs] = useState([])
  const [query, setQuery] = useState('')
  const [showNewSong, setShowNewSong] = useState(false)
  const [showSongFilters, setShowSongFilters] = useState(false)
  const [songFilters, setSongFilters] = useState([])   // e.g. ['rotation', 'theme:Praise', 'occ:Easter', 'lang:Hindi']

  // Worship Leader Notes
  // Songs whose note is ready (saved on the song, or written here) are picked; songs missing a
  // note are listed so the leader writes just those (with AI or by hand).
  const [written, setWritten] = useState({})          // itemId → note written in this dialog
  const [writingFor, setWritingFor] = useState(null)  // itemId being written by AI
  const [ownFor, setOwnFor] = useState(null)          // the song item being written by hand
  const noteOf = s => written[s.itemId] || leaderNoteOf(s.song?.metadata)
  const [notePick, setNotePick] = useState(() => setSongItems.filter(s => !s.hasNote && leaderNoteOf(s.song?.metadata)).map(s => s.itemId))
  const [noteBusy, setNoteBusy] = useState(null)
  const [noteErr, setNoteErr] = useState(null)
  const [noteEdit, setNoteEdit] = useState(item?.type === 'note' ? {
    ...item.content, versesText: (item.content?.verses || []).map(v => `${v.reference} — ${v.text}`).join('\n'),
  } : null)

  // Welcome slide state
  const [welcomeTitle, setWelcomeTitle] = useState(item?.type === 'welcome' ? item.content?.title || '' : 'Welcome')
  const [welcomeSubtitle, setWelcomeSubtitle] = useState(item?.type === 'welcome' ? item.content?.subtitle || '' : '')
  const [fmtTarget, setFmtTarget] = useState(null)
  const [welcomeStyle, setWelcomeStyle] = useState(item?.type === 'welcome' ? item.content?.style || null : null)

  // Presentation import state (PDF / images → slide images)
  const editingPresentation = item?.type === 'media' && item.content?.media_category === 'presentation'
  const [presMode, setPresMode] = useState(item?.type === 'announcement' ? 'text' : 'import')
  const [presName, setPresName] = useState(editingPresentation ? item.content.media_name || '' : '')
  const [pages, setPages] = useState(editingPresentation ? item.content.images.map(im => ({ ...im, existing: true })) : [])
  const [removed, setRemoved] = useState([])
  const [busy, setBusy] = useState(null)   // progress message while converting / uploading
  const [importErr, setImportErr] = useState(null)

  // Announcement state
  const [announcementTitle, setAnnouncementTitle] = useState(item?.type === 'announcement' ? item.content?.title || '' : 'Announcements')
  const [announcementSlides, setAnnouncementSlides] = useState(
    item?.type === 'announcement' && item.content?.slides?.length ? item.content.slides.map(sl => ({ lines: [...sl.lines] })) : [{ lines: [''] }]
  )

  useEffect(() => {
    scope.church(supabase
      .from('songs')
      .select('id, title, artist, slides, raw_lyrics, lines_per_slide, metadata'))
      .order('title')
      .then(({ data }) => setSongs(data || []))
  }, [scope.churchId])   // eslint-disable-line react-hooks/exhaustive-deps

  const mainLanguage = user?.user_metadata?.library_language || DEFAULT_LIBRARY_LANGUAGE
  const shortKey = k => (k || '').replace(' Major', '').replace(' Minor', 'm')
  const tagged = useMemo(() => songs.map(song => {
    const m = song.metadata || {}
    return {
      song, themes: songThemes(song), occasions: songOccasions(song), language: songLanguage(song), rotation: !!m.rotation,
      keys: [...new Set([m.original_key || m.key, ...(m.transposed_keys || [])].filter(Boolean).map(shortKey))],
    }
  }), [songs])  // eslint-disable-line react-hooks/exhaustive-deps

  // Filter chips: Rotation List, then themes, occasions and other languages found in the library.
  const filterChips = useMemo(() => {
    const count = pred => tagged.filter(pred).length
    const chips = [['rotation', 'Rotation List', count(t => t.rotation)]]
    const themes = [...new Set([...THEMES, ...tagged.flatMap(t => t.themes)])]
    themes.forEach(th => chips.push([`theme:${th}`, th, count(t => t.themes.includes(th))]))
    ;[...new Set(tagged.flatMap(t => t.occasions))].sort().forEach(o => chips.push([`occ:${o}`, o, count(t => t.occasions.includes(o))]))
    ;[...new Set(tagged.map(t => t.language))].filter(l => l !== mainLanguage).sort().forEach(l => chips.push([`lang:${l}`, l, count(t => t.language === l)]))
    return chips.filter(([k, , n]) => n > 0 || songFilters.includes(k))
  }, [tagged, mainLanguage, songFilters])

  const toggleSongFilter = k => setSongFilters(prev => (prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k]))

  const filtered = useMemo(() => {
    const q = query.toLowerCase()
    const themeSel = songFilters.filter(k => k.startsWith('theme:')).map(k => k.slice(6))
    const tagSel = songFilters.filter(k => k.startsWith('occ:') || k.startsWith('lang:'))
    return tagged
      .filter(({ song: s }) => !q || s.title.toLowerCase().includes(q) || (s.artist || '').toLowerCase().includes(q))
      .filter(t => !songFilters.includes('rotation') || t.rotation)
      .filter(t => !themeSel.length || t.themes.some(th => themeSel.includes(th)))
      .filter(t => !tagSel.length || tagSel.some(k => (k.startsWith('occ:') ? t.occasions.includes(k.slice(4)) : t.language === k.slice(5))))
      .sort((a, b) => a.song.title.localeCompare(b.song.title, undefined, { sensitivity: 'base' }))
  }, [tagged, query, songFilters])

  const handleAddSong = (song) => {
    onAdd({
      type: 'song',
      content: { song_id: song.id, song_title: song.title, song_artist: song.artist },
    })
    onClose()
  }

  // Keep a note written here, and save it to the song so it's ready next time.
  const keepNote = async (s, note) => {
    setWritten(w => ({ ...w, [s.itemId]: note }))
    setNotePick(p => (p.includes(s.itemId) ? p : [...p, s.itemId]))
    if (s.song?.id && isEditor) { try { await saveSongMeta(s.song.id, { leader_note: note }) } catch { /* the set still gets it */ } }
  }
  const writeWithAI = async list => {
    setNoteErr(null)
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      setWritingFor(s.itemId)
      setNoteBusy(list.length > 1 ? `Writing note ${i + 1} of ${list.length}: ${s.title}…` : `Writing the note for ${s.title}…`)
      try { await keepNote(s, await writeLeaderNote({ title: s.title, artist: s.artist, lyrics: s.song?.raw_lyrics || '' })) }
      catch (e) { setNoteErr(e.message || 'Could not write the note.'); break }
    }
    setWritingFor(null); setNoteBusy(null)
  }
  const addNotes = async () => {
    const picked = setSongItems.filter(s => notePick.includes(s.itemId) && noteOf(s))
    if (!picked.length) return
    setNoteErr(null); setNoteBusy('Adding to the set…')
    try {
      await onAddNotes(picked.map(s => ({ songItemId: s.itemId, content: { song_id: s.song?.id || null, song_title: s.title, song_artist: s.artist, ...noteOf(s) } })))
      onClose()
    } catch (e) { setNoteErr(e.message || 'Something went wrong'); setNoteBusy(null) }
  }

  const saveNoteEdit = () => {
    const verses = noteEdit.versesText.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
      const m = l.match(/^(.+?)\s+[—–-]\s+(.+)$/)
      return m ? { reference: m[1].trim(), text: m[2].trim().replace(/^[“"]|[”"]$/g, '') } : { reference: l, text: '' }
    })
    const { versesText, ...rest } = noteEdit   // eslint-disable-line no-unused-vars
    onAdd({ type: 'note', content: { ...rest, verses } })
    onClose()
  }

  const handleAddWelcome = () => {
    onAdd({
      type: 'welcome',
      content: { title: welcomeTitle, subtitle: welcomeSubtitle, ...(welcomeStyle ? { style: welcomeStyle } : {}) },
    })
    onClose()
  }

  const handleAddAnnouncement = () => {
    const validSlides = announcementSlides.filter(s => s.lines.some(l => l.trim()))
    if (!validSlides.length) return
    onAdd({
      type: 'announcement',
      content: { title: announcementTitle, slides: validSlides },
    })
    onClose()
  }

  const updateAnnouncementSlide = (idx, lineIdx, value) => {
    setAnnouncementSlides(prev => {
      const next = prev.map((s, i) =>
        i === idx ? { ...s, lines: s.lines.map((l, j) => j === lineIdx ? value : l) } : s
      )
      return next
    })
  }

  const handleFiles = async fileList => {
    const files = Array.from(fileList || [])
    if (!files.length) return
    setImportErr(null); setBusy('Reading files…')
    try {
      const converted = await filesToSlideImages(files, msg => setBusy(`Converting ${msg}…`))
      setPages(prev => [...prev, ...converted])
      if (!presName) setPresName(files[0].name.replace(/\.[^.]+$/, ''))
    } catch (e) {
      setImportErr(e.message || 'Could not read that file.')
    } finally { setBusy(null) }
  }

  const removePage = idx => {
    const p = pages[idx]
    if (p.existing && p.storage_path) setRemoved(r => [...r, p.storage_path])
    if (p.url?.startsWith('blob:')) URL.revokeObjectURL(p.url)
    setPages(prev => prev.filter((_, i) => i !== idx))
  }

  const handleAddPresentation = async () => {
    if (!pages.length) return
    setImportErr(null)
    try {
      const images = []
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i]
        if (p.existing) { images.push({ url: p.url, storage_path: p.storage_path }); continue }
        setBusy(`Uploading slide ${i + 1} of ${pages.length}…`)
        const path = `${user?.id}/presentations/${crypto.randomUUID()}.jpg`
        const { error } = await supabase.storage.from('media').upload(path, p.blob, { contentType: 'image/jpeg', upsert: false })
        if (error) throw new Error(error.message)
        const { data: { publicUrl } } = supabase.storage.from('media').getPublicUrl(path)
        images.push({ url: publicUrl, storage_path: path })
      }
      if (removed.length) await supabase.storage.from('media').remove(removed)
      onAdd({
        type: 'media',
        content: { media_name: presName.trim() || 'Presentation', media_category: 'presentation', images },
      })
      onClose()
    } catch (e) {
      setImportErr(e.message || 'Upload failed — try again.')
    } finally { setBusy(null) }
  }

  if (showNewSong) {
    return (
      <SongEditor
        libraryLanguages={[...new Set(songs.map(songLanguage))]}
        onClose={() => setShowNewSong(false)}
        onSaved={(saved) => {
          setSongs(prev => [...prev, saved])
          setShowNewSong(false)
        }}
      />
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-4 pt-3 sm:pt-8 bg-black/70">
      <div className="bg-surface border border-border rounded-2xl w-full max-w-xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[85dvh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border shrink-0">
          <h2 className="text-lg font-semibold">{editing ? 'Edit Item' : 'Add to Set'}</h2>
          <div className="flex items-center gap-1">
            {item && onDelete && (
              <button onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))} onBlur={() => setConfirmDelete(false)}
                aria-label="Delete item" title={confirmDelete ? 'Click again to delete' : 'Delete from set'}
                className={`flex items-center gap-1.5 h-9 px-2.5 rounded-lg border text-sm transition-colors ${
                  confirmDelete ? 'border-red-600 bg-red-700 text-white' : 'border-transparent text-muted hover:text-red-400 hover:bg-red-500/10'
                }`}>
                <Trash2 size={16} />{confirmDelete && <span>Click again to delete</span>}
              </button>
            )}
            <button onClick={onClose} className="btn-ghost p-1.5 rounded-lg" aria-label="Close"><X size={18} /></button>
          </div>
        </div>

        {/* Type tabs */}
        {!editing && <div className="flex gap-1 px-4 pt-4 shrink-0 flex-wrap">
          {ITEM_TYPES.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setType(id)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                type === id
                  ? 'bg-accent/20 text-accent-light border border-accent/40'
                  : 'bg-card text-muted hover:text-[#f5f5f5] border border-border'
              }`}
            >
              <Icon size={14} />
              {ITEM_TYPES.find(t => t.id === id)?.short ? <><span className="sm:hidden">{ITEM_TYPES.find(t => t.id === id).short}</span><span className="hidden sm:inline">{label}</span></> : label}
            </button>
          ))}
        </div>}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {/* Song picker */}
          {type === 'song' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input className="input !pl-9 !h-9 text-sm" placeholder="Search title or artist…" value={query} onChange={e => setQuery(e.target.value)} autoFocus />
                </div>
                <button onClick={() => setShowSongFilters(v => !v)} aria-expanded={showSongFilters} title="Filter" aria-label="Filter songs"
                  className={`relative shrink-0 flex items-center justify-center gap-1.5 h-9 w-9 sm:w-auto sm:px-2.5 rounded-lg border text-sm transition-colors ${
                    showSongFilters || songFilters.length ? 'border-accent bg-accent/15 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5]'}`}>
                  <Filter size={14} /> <span className="hidden sm:inline text-xs">Filter</span>
                  {songFilters.length > 0 && <span className="absolute -top-1 -right-1 min-w-[1rem] h-4 px-1 rounded-full bg-accent text-white text-[10px] leading-4 text-center">{songFilters.length}</span>}
                </button>
                <button onClick={() => setShowNewSong(true)} title="New song" aria-label="New song"
                  className="btn-primary shrink-0 flex items-center justify-center gap-1.5 h-9 w-9 sm:w-auto !p-0 sm:!px-3 text-sm">
                  <Plus size={14} /> <span className="hidden sm:inline">New Song</span>
                </button>
              </div>
              {showSongFilters && (
                <div className="flex flex-wrap items-center gap-1">
                  {filterChips.map(([k, label, n]) => {
                    const on = songFilters.includes(k)
                    const strong = k === 'rotation' || k.startsWith('occ:') || k.startsWith('lang:')
                    return (
                      <button key={k} onClick={() => toggleSongFilter(k)} aria-pressed={on}
                        className={`px-2.5 h-6 rounded-full border text-[11px] transition-colors ${
                          on ? (strong ? 'border-accent bg-accent text-white font-medium' : 'border-accent bg-accent/20 text-accent-light')
                             : strong ? 'border-accent/50 text-accent-light font-medium hover:bg-accent/10' : 'border-border text-muted hover:text-[#f5f5f5] hover:border-accent/40'
                        }`}>{label} <span className="opacity-60">{n}</span></button>
                    )
                  })}
                  {songFilters.length > 0 && (
                    <button onClick={() => setSongFilters([])} className="flex items-center gap-0.5 px-1.5 h-6 text-[11px] text-muted hover:text-[#f5f5f5]"><X size={10} /> Clear</button>
                  )}
                </div>
              )}
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                {filtered.length ? (
                  <ul className="divide-y divide-border/60">
                    {filtered.map(({ song, keys, occasions, language }) => {
                      const tags = [...occasions, ...(language !== mainLanguage ? [language] : [])]
                      return (
                        <li key={song.id}>
                          <button onClick={() => handleAddSong(song)}
                            className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm hover:bg-[#1a1a1a] transition-colors group">
                            <span className="min-w-0 flex-1 truncate">
                              <span className="font-medium">{song.title}</span>
                              {song.artist && <span className="text-xs text-muted"> · {song.artist}</span>}
                              {tags.length > 0 && (
                                <span className="ml-1.5 inline-block align-middle px-1.5 rounded border border-amber-500/40 text-[10px] text-amber-300/90 leading-4">{tags.join(' · ')}</span>
                              )}
                            </span>
                            {keys.length > 0 && <span className="shrink-0 text-xs text-muted">{keys.join(', ')}</span>}
                            <Plus size={14} className="shrink-0 text-muted group-hover:text-accent-light" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <p className="text-muted text-sm text-center py-6">{songs.length ? 'No songs match.' : 'No songs yet.'}</p>
                )}
              </div>
              <p className="text-[11px] text-muted text-center">{filtered.length} of {songs.length} songs · tap a song to add it</p>
            </div>
          )}

          {/* Worship Leader Note: pick songs already in the set; AI writes a note placed before each */}
          {type === 'note' && !editing && (
            setSongItems.length === 0 ? (
              <div className="text-center py-10 px-4 space-y-2">
                <NotebookPen size={28} className="mx-auto text-muted" />
                <p className="text-sm">Add songs to the set first.</p>
                <p className="text-xs text-muted">Then come back here to add a Worship Leader Note before any of them.</p>
                <button onClick={() => setType('song')} className="btn-secondary text-sm mt-2">Add a song</button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-muted leading-snug">Each song's Worship Leader Note goes just before it in the set (shown in the Song Viewer, not on the TV). Notes already saved on a song are used as they are; only the songs missing one need a note.</p>
                {(() => {
                  const ready = setSongItems.filter(s => !s.hasNote && noteOf(s))
                  const missing = setSongItems.filter(s => !s.hasNote && !noteOf(s))
                  const inSet = setSongItems.filter(s => s.hasNote)
                  const row = (s, right) => {
                    const on = notePick.includes(s.itemId)
                    return (
                      <li key={s.itemId} className="flex items-center gap-2.5 px-3 py-2 text-sm">
                        {right === 'check' ? (
                          <button onClick={() => setNotePick(p => (on ? p.filter(x => x !== s.itemId) : [...p, s.itemId]))} aria-pressed={on} disabled={!!noteBusy}
                            aria-label={`${on ? 'Leave out' : 'Add'} the note for ${s.title}`}
                            className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center ${on ? 'bg-accent border-accent text-white' : 'border-[#555]'}`}>{on && <Check size={11} />}</button>
                        ) : <NotebookPen size={14} className="shrink-0 text-muted" />}
                        <span className="min-w-0 flex-1 truncate"><span className="font-medium">{s.title}</span>{s.artist && <span className="text-xs text-muted"> · {s.artist}</span>}</span>
                        {right === 'missing' ? (
                          <span className="flex items-center gap-1.5 shrink-0">
                            <button onClick={() => requirePro('AI Worship Leader Notes') && writeWithAI([s])} disabled={!!noteBusy}
                              className={`h-7 px-2 rounded-lg border border-accent/50 bg-accent/10 text-[11px] font-medium text-accent-light hover:bg-accent/20 flex items-center gap-1 disabled:opacity-40 ${locked(pro)}`}>
                              {writingFor === s.itemId ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />} AI
                            </button>
                            <button onClick={() => setOwnFor(s)} disabled={!!noteBusy}
                              className="h-7 px-2 rounded-lg border border-border text-[11px] text-muted hover:text-[#f5f5f5] flex items-center gap-1 disabled:opacity-40"><Plus size={11} /> Write</button>
                          </span>
                        ) : right === 'check' ? (
                          <span className={`shrink-0 text-[10px] ${written[s.itemId] ? 'text-green-300/90' : 'text-muted'}`}>{written[s.itemId] ? 'Written now' : 'Saved note'}</span>
                        ) : <span className="shrink-0 text-[10px] text-muted">{on ? 'Will be replaced' : 'In the set'}</span>}
                      </li>
                    )
                  }
                  return (
                    <>
                      {missing.length > 0 && (
                        <div className="rounded-xl border border-amber-400/30 bg-card overflow-hidden">
                          <div className="flex items-center gap-2 px-3 py-2 border-b border-border/60">
                            <p className="text-xs font-semibold text-amber-300 mr-auto">Missing a note · {missing.length}</p>
                            {missing.length > 1 && (
                              <button onClick={() => requirePro('AI Worship Leader Notes') && writeWithAI(missing)} disabled={!!noteBusy}
                                className={`h-7 px-2 rounded-lg border border-accent/50 bg-accent/10 text-[11px] font-medium text-accent-light hover:bg-accent/20 flex items-center gap-1 disabled:opacity-40 ${locked(pro)}`}><Sparkles size={11} /> Write all with AI</button>
                            )}
                          </div>
                          <ul className="divide-y divide-border/60">{missing.map(s => row(s, 'missing'))}</ul>
                        </div>
                      )}
                      {ready.length > 0 && (
                        <div className="rounded-xl border border-border bg-card overflow-hidden">
                          <p className="text-xs font-semibold text-muted px-3 py-2 border-b border-border/60">Ready · {ready.length}</p>
                          <ul className="divide-y divide-border/60">{ready.map(s => row(s, 'check'))}</ul>
                        </div>
                      )}
                      {inSet.length > 0 && (
                        <div className="rounded-xl border border-border bg-card overflow-hidden">
                          <p className="text-xs font-semibold text-muted px-3 py-2 border-b border-border/60">Already in the set · {inSet.length}</p>
                          <ul className="divide-y divide-border/60">{inSet.map(s => row(s, noteOf(s) ? 'check' : 'inset'))}</ul>
                        </div>
                      )}
                      {noteErr && <p className="text-xs text-red-400">{noteErr}</p>}
                      {(() => {
                        const n = setSongItems.filter(s => notePick.includes(s.itemId) && noteOf(s)).length
                        return (
                          <button onClick={addNotes} disabled={!n || !!noteBusy} className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50">
                            {noteBusy ? <><Loader2 size={15} className="animate-spin" /> <span className="truncate">{noteBusy}</span></>
                              : <><NotebookPen size={15} /> {n ? `Add ${n} Worship Leader Note${n > 1 ? 's' : ''}` : missing.length ? 'Write the missing notes above' : 'Nothing to add'}</>}
                          </button>
                        )
                      })()}
                    </>
                  )
                })()}
                {ownFor && (
                  <LeaderNoteSheet note={{ summary: '', reflection: '', verses: [] }} title={ownFor.title} artist={ownFor.artist} canEdit startEditing
                    onSave={async note => { if (note.summary || note.reflection || note.verses.length) { await keepNote(ownFor, note) } setOwnFor(null) }}
                    onClose={() => setOwnFor(null)} />
                )}
              </div>
            )
          )}

          {/* Editing an existing note */}
          {type === 'note' && editing && noteEdit && (
            <div className="space-y-3">
              <p className="text-sm font-semibold">{noteEdit.song_title} <span className="text-xs text-muted font-normal">— Worship Leader Note</span></p>
              {[['summary', 'Summary', 3], ['reflection', 'Reflection', 5]].map(([k, label, rows]) => (
                <div key={k}>
                  <label className="label !mb-1">{label}</label>
                  <textarea className="input text-sm leading-relaxed" rows={rows} value={noteEdit[k] || ''} onChange={e => setNoteEdit(n => ({ ...n, [k]: e.target.value }))} />
                </div>
              ))}
              <div>
                <label className="label !mb-1">Scripture <span className="normal-case font-normal text-muted">(one per line: Reference — verse)</span></label>
                <textarea className="input text-sm leading-relaxed" rows={4} value={noteEdit.versesText} onChange={e => setNoteEdit(n => ({ ...n, versesText: e.target.value }))} />
              </div>
              <button onClick={saveNoteEdit} className="btn-primary w-full">Save Changes</button>
            </div>
          )}

          {/* Welcome slide */}
          {type === 'welcome' && (
            <div className="space-y-4">
              <div>
                <label className="label">Title</label>
                <input className="input" value={welcomeTitle} onChange={e => setWelcomeTitle(e.target.value)} />
              </div>
              <div>
                <label className="label">Subtitle (optional)</label>
                <input className="input" placeholder="Join us as we worship together" value={welcomeSubtitle} onChange={e => setWelcomeSubtitle(e.target.value)} />
              </div>
              {/* Preview */}
              <div className="space-y-2">
                <TitleSlideToolbar style={welcomeStyle} onChange={setWelcomeStyle} target={fmtTarget} />
                <div className="rounded-xl bg-black aspect-video flex items-center justify-center p-3 border border-border" style={{ containerType: 'inline-size' }}>
                  <TitleSlide title={welcomeTitle} subtitle={welcomeSubtitle} style={welcomeStyle} unit="cqw" target={fmtTarget} onTarget={setFmtTarget} />
                </div>
                <p className="text-[11px] text-muted">Preview of the full-screen slide.</p>
              </div>
              <button onClick={handleAddWelcome} className="btn-primary w-full">{editing ? 'Save Changes' : 'Add Slide'}</button>
            </div>
          )}

          {/* Presentation: import or text */}

          {type === 'announcement' && presMode === 'import' && (
            <div className="space-y-3">
              <label className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border hover:border-accent/50 p-6 text-center cursor-pointer transition-colors ${busy ? 'opacity-60 pointer-events-none' : ''}`}>
                {busy ? <Loader2 size={24} className="animate-spin text-accent-light" /> : <Upload size={24} className="text-accent-light" />}
                <span className="text-sm font-medium">{busy || (pages.length ? 'Add more PDF or image files' : 'Choose a PDF or images')}</span>
                <span className="text-xs text-muted">Each PDF page or image becomes one slide.</span>
                <input type="file" multiple accept="application/pdf,image/*,.pdf" className="hidden"
                  onChange={e => { handleFiles(e.target.files); e.target.value = '' }} />
              </label>
              <p className="text-[11px] text-muted">
                Using PowerPoint or Keynote? Export first: PowerPoint → File → Save As → PDF; Keynote → File → Export To → PDF.
              </p>
              {importErr && <p className="text-xs text-red-400">{importErr}</p>}

              {pages.length > 0 && (
                <>
                  <div>
                    <label className="label">Name</label>
                    <input className="input" placeholder="Sermon slides" value={presName} onChange={e => setPresName(e.target.value)} />
                  </div>
                  <p className="text-xs text-muted">{pages.length} slide{pages.length !== 1 ? 's' : ''}</p>
                  <div className="grid grid-cols-4 gap-2">
                    {pages.map((p, i) => (
                      <div key={p.url + i} className="relative group aspect-video rounded-md overflow-hidden border border-border bg-black">
                        <img src={p.url} alt="" className="w-full h-full object-contain" />
                        <span className="absolute bottom-0.5 left-1 text-[9px] text-white/70">{i + 1}</span>
                        <button onClick={() => removePage(i)} aria-label={`Remove slide ${i + 1}`}
                          className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-black/70 text-white/80 hover:bg-red-600 flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity"><X size={11} /></button>
                      </div>
                    ))}
                  </div>
                  <button onClick={handleAddPresentation} disabled={!!busy} className="btn-primary w-full disabled:opacity-50">
                    {busy && busy.startsWith('Uploading') ? busy : editing ? 'Save Changes' : `Add ${pages.length} Slide${pages.length !== 1 ? 's' : ''} to Set`}
                  </button>
                </>
              )}
            </div>
          )}

          {/* Announcement */}
          {type === 'announcement' && presMode === 'text' && (
            <div className="space-y-4">
              <div>
                <label className="label">Title</label>
                <input className="input" value={announcementTitle} onChange={e => setAnnouncementTitle(e.target.value)} />
              </div>
              {announcementSlides.map((slide, idx) => (
                <div key={idx} className="card space-y-2">
                  <p className="text-xs text-muted font-medium">Slide {idx + 1}</p>
                  {slide.lines.map((line, j) => (
                    <input
                      key={j}
                      className="input text-sm"
                      placeholder={`Line ${j + 1}`}
                      value={line}
                      onChange={e => updateAnnouncementSlide(idx, j, e.target.value)}
                    />
                  ))}
                  <button
                    className="text-xs text-accent-light hover:underline"
                    onClick={() =>
                      setAnnouncementSlides(prev =>
                        prev.map((s, i) => i === idx ? { ...s, lines: [...s.lines, ''] } : s)
                      )
                    }
                  >
                    + Add line
                  </button>
                </div>
              ))}
              <button
                className="btn-secondary w-full"
                onClick={() => setAnnouncementSlides(prev => [...prev, { lines: [''] }])}
              >
                + Add slide
              </button>
              <button onClick={handleAddAnnouncement} className="btn-primary w-full">{editing ? 'Save Changes' : 'Add Announcement'}</button>
            </div>
          )}

          {/* Custom Slide (Pro): AI-designed title / announcement / event / scripture / info slide */}
          {type === 'custom' && (
            <CustomSlideDesigner scope={scope} item={editing && item?.type === 'media' ? item : null}
              onLocked={() => requirePro('Custom Slides')}
              onAdd={content => { onAdd({ type: 'media', content }); onClose() }} />
          )}

          {/* Content: pick one or more Content Library files (or a whole folder) as one Program item */}
          {type === 'content' && (
            <ContentPicker scope={scope} item={editing && item?.type === 'media' ? item : null}
              onAdd={content => { onAdd({ type: 'media', content }); onClose() }} />
          )}

        </div>
      </div>
    </div>
  )
}
