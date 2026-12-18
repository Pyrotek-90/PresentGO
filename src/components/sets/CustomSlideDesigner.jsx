import { useEffect, useMemo, useRef, useState } from 'react'
import { Sparkles, Loader2, ChevronLeft, Upload, Library, Check, X, Type, Megaphone, CalendarDays, BookOpen, Info, Plus, Trash2 } from 'lucide-react'
import { aiFetch } from '../../lib/ai'
import {
  W, H, KINDS, STYLES, BACKGROUNDS, FONT_FILES, QUESTIONS, EDITABLE, FIELD_LABEL, drawSlide, plainText,
} from '../../lib/customSlide'
import { loadLibrary, itemSlides, readImports, saveImport, createFolder, setItemContent, ACCEPT } from '../../lib/contentLibrary'

// Add to Set → Custom Slide (Pro). Pick what it is, answer a few questions, choose a look;
// the AI writes the wording and we show a few designs to choose from. The chosen slide is saved
// to the Content Library (folder "Custom Slides") and added to the set.

const KIND_ICONS = { title: Type, announcement: Megaphone, event: CalendarDays, scripture: BookOpen, info: Info }

// ─── Browser drawing ──────────────────────────────────────────────────────────

let fontsReady = null
function loadFonts() {
  if (!fontsReady) {
    fontsReady = Promise.all(FONT_FILES.map(f => {
      const face = new FontFace(f.family, `url(/fonts/${f.file})`, { weight: f.weight, style: f.style })
      return face.load().then(ff => document.fonts.add(ff)).catch(() => {})
    }))
  }
  return fontsReady
}

const imageCache = new Map()
function browserImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((resolve, reject) => {
      const img = new window.Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => resolve(img)
      img.onerror = () => { imageCache.delete(url); reject(new Error('image')) }
      img.src = url
    }))
  }
  return imageCache.get(url)
}

export function SlideCanvas({ spec, className = '' }) {
  const ref = useRef(null)
  const key = JSON.stringify(spec)
  useEffect(() => {
    let live = true
    loadFonts().then(async () => {
      if (!live || !ref.current) return
      const ctx = ref.current.getContext('2d')
      ctx.clearRect(0, 0, W, H)
      await drawSlide(ctx, spec, { loadImage: browserImage })
    })
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={ref} width={W} height={H} className={`w-full aspect-video rounded-lg bg-black ${className}`} />
}

function BackgroundSwatch({ bg, active, onClick }) {
  const style = bg.type === 'image'
    ? { backgroundImage: `url(${bg.url})`, backgroundSize: 'cover', backgroundPosition: 'center' }
    : { background: `linear-gradient(135deg, ${bg.stops[0]}, ${bg.stops[1]})` }
  return (
    <button type="button" onClick={onClick} title={bg.label}
      className={`relative aspect-video rounded-lg border-2 overflow-hidden ${active ? 'border-accent' : 'border-transparent hover:border-border'}`} style={style}>
      {active && <span className="absolute top-1 right-1 rounded-full bg-accent p-0.5"><Check size={10} className="text-white" /></span>}
    </button>
  )
}

// ─── Picking a background from the Content Library ─────────────────────────────

function LibraryPicker({ scope, onPick, onClose }) {
  const [items, setItems] = useState(null)
  useEffect(() => { loadLibrary(scope).then(r => setItems(r.items.filter(i => itemSlides(i).length))) }, [scope])
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/70" onClick={onClose}>
      <div className="bg-surface border border-border rounded-2xl w-full max-w-lg max-h-[80dvh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-border">
          <h3 className="font-semibold">Choose a background</h3>
          <button onClick={onClose} className="btn-ghost p-1.5 rounded-lg" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          {!items ? <div className="flex justify-center py-8"><Loader2 className="animate-spin text-muted" /></div>
            : !items.length ? <p className="text-sm text-muted text-center py-8">No pictures in your Content Library yet.</p>
            : <div className="grid grid-cols-3 gap-2">
                {items.map(it => {
                  const url = itemSlides(it)[0].url
                  return (
                    <button key={it.id} onClick={() => onPick({ type: 'image', url, label: it.name })} className="text-left">
                      <img src={url} alt="" className="w-full aspect-video object-cover rounded-md border border-border hover:border-accent" />
                      <p className="text-[11px] text-muted truncate mt-0.5">{it.name}</p>
                    </button>
                  )
                })}
              </div>}
        </div>
      </div>
    </div>
  )
}

// ─── The designer ─────────────────────────────────────────────────────────────

export default function CustomSlideDesigner({ scope, item, onAdd, onLocked }) {
  const existing = item?.content?.custom_slide || null   // editing a custom slide in the set
  const [step, setStep] = useState(existing ? 'pick' : 'kind')
  const [kind, setKind] = useState(existing?.kind || null)
  const [answers, setAnswers] = useState(existing?.answers || {})
  const [style, setStyle] = useState(existing?.style || 'modern')
  const [background, setBackground] = useState(existing?.background || { type: 'preset', id: 'midnight' })
  const [extraBgs, setExtraBgs] = useState(existing?.background?.type === 'image' ? [existing.background] : [])
  const [text, setText] = useState(existing?.text || null)
  const [name, setName] = useState(item?.content?.media_name || '')
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const [showLibrary, setShowLibrary] = useState(false)
  const fileRef = useRef(null)

  const questions = kind ? QUESTIONS[kind] : []
  const canDraft = questions.filter(q => q.required).every(q => String(answers[q.key] || '').trim())
  const spec = useMemo(() => ({ kind, style, background, text: text || plainText(kind, answers), answers }), [kind, style, background, text, answers])

  // A few designs to choose from: the look they picked, and two other styles.
  const options = useMemo(() => {
    const others = STYLES.map(s => s.id).filter(s => s !== style)
    const preferred = kind === 'scripture' ? ['classic', 'minimal', 'modern'] : kind === 'event' || kind === 'info' ? ['modern', 'bold', 'minimal'] : ['classic', 'bold', 'modern']
    const alt = preferred.filter(s => others.includes(s)).slice(0, 2)
    return [style, ...alt]
  }, [style, kind])

  const set = (k, v) => setAnswers(a => ({ ...a, [k]: v }))

  async function draft() {
    if (!onLocked()) return
    setBusy('Writing your slide…'); setErr(null)
    try {
      const res = await aiFetch('/api/v1/custom-slide/draft', { kind, answers })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not write the slide — try again.')
      setText(data.text)
      if (!name.trim()) setName(data.text.title || data.text.reference || KINDS.find(k => k.id === kind)?.label || 'Custom Slide')
      setStep('pick')
    } catch (e) { setErr(e.message) } finally { setBusy(null) }
  }

  async function uploadBackground(file) {
    if (!file) return
    setBusy('Uploading picture…'); setErr(null)
    try {
      const [group] = await readImports([file])
      const { folders } = await loadLibrary(scope)
      let top = folders.find(f => f.name === 'Custom Slides' && !f.parent_id) || await createFolder(scope, 'Custom Slides')
      let bgFolder = folders.find(f => f.name === 'Backgrounds' && f.parent_id === top.id) || await createFolder(scope, 'Backgrounds', top.id)
      const saved = await saveImport(scope, { ...group, pages: group.pages.slice(0, 1) }, group.name, null, bgFolder.id)
      const bg = { type: 'image', url: itemSlides(saved)[0].url, label: saved.name }
      setExtraBgs(list => [bg, ...list.filter(b => b.url !== bg.url)])
      setBackground(bg)
    } catch (e) { setErr(e.message) } finally { setBusy(null); if (fileRef.current) fileRef.current.value = '' }
  }

  async function save() {
    if (!onLocked()) return
    setBusy(existing ? 'Saving…' : 'Adding to the set…'); setErr(null)
    try {
      const res = await aiFetch('/api/v1/custom-slide/save', {
        spec, name: name.trim(), churchId: scope.legacy ? null : scope.churchId,
        itemId: existing ? item.content.media_id : undefined,
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Could not save the slide — try again.')
      onAdd({ ...setItemContent(data.item), custom_slide: data.item.metadata?.custom_slide || spec })
    } catch (e) { setErr(e.message); setBusy(null) }
  }

  const bgChoices = [...extraBgs, ...BACKGROUNDS.map(b => ({ ...b, type: 'preset' }))]
  const isActive = b => (b.type === 'image' ? background.type === 'image' && background.url === b.url : background.type !== 'image' && background.id === b.id)

  const lookPicker = (
    <div className="space-y-3">
      <div>
        <label className="label">Style</label>
        <div className="grid grid-cols-4 gap-1.5">
          {STYLES.map(s => (
            <button key={s.id} type="button" onClick={() => setStyle(s.id)}
              className={`h-9 rounded-lg border text-sm ${style === s.id ? 'border-accent bg-accent/15 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5]'}`}>{s.label}</button>
          ))}
        </div>
      </div>
      <div>
        <label className="label">Background</label>
        <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5">
          {bgChoices.map(b => <BackgroundSwatch key={b.type === 'image' ? b.url : b.id} bg={b} active={isActive(b)} onClick={() => setBackground(b.type === 'image' ? { type: 'image', url: b.url } : { type: 'preset', id: b.id })} />)}
        </div>
        <div className="flex gap-2 mt-2">
          <button type="button" onClick={() => fileRef.current?.click()} className="btn-secondary flex-1 flex items-center justify-center gap-1.5 text-sm h-9"><Upload size={14} /> Upload picture</button>
          <button type="button" onClick={() => setShowLibrary(true)} className="btn-secondary flex-1 flex items-center justify-center gap-1.5 text-sm h-9"><Library size={14} /> From Content Library</button>
          <input ref={fileRef} type="file" accept={ACCEPT} className="hidden" onChange={e => uploadBackground(e.target.files?.[0])} />
        </div>
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      {showLibrary && <LibraryPicker scope={scope} onClose={() => setShowLibrary(false)}
        onPick={bg => { setExtraBgs(list => [bg, ...list.filter(b => b.url !== bg.url)]); setBackground({ type: 'image', url: bg.url }); setShowLibrary(false) }} />}

      {step === 'kind' && (
        <>
          <p className="text-sm text-muted">What kind of slide? Answer a few questions and AI designs it for you. It's saved in your Content Library under <span className="text-[#f5f5f5]">Custom Slides</span>.</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {KINDS.map(k => {
              const Icon = KIND_ICONS[k.id]
              return (
                <button key={k.id} onClick={() => { if (k.id !== kind) { setAnswers({}); setText(null) } setKind(k.id); setStep('questions') }}
                  className="text-left rounded-xl border border-border bg-card hover:border-accent/60 p-3 transition-colors">
                  <Icon size={18} className="text-accent-light mb-1.5" />
                  <p className="font-medium text-sm">{k.label}</p>
                  <p className="text-[11px] text-muted">{k.hint}</p>
                </button>
              )
            })}
          </div>
        </>
      )}

      {step === 'questions' && (
        <>
          <button onClick={() => setStep('kind')} className="flex items-center gap-1 text-sm text-muted hover:text-[#f5f5f5]"><ChevronLeft size={14} /> {KINDS.find(k => k.id === kind)?.label}</button>
          {questions.map(q => (
            <div key={q.key}>
              <label className="label">{q.label}</label>
              {q.options ? (
                <div className="flex flex-wrap gap-1.5">
                  {q.options.map(o => (
                    <button key={o} type="button" onClick={() => set(q.key, answers[q.key] === o ? '' : o)}
                      className={`px-3 h-8 rounded-lg border text-sm ${answers[q.key] === o ? 'border-accent bg-accent/15 text-accent-light' : 'border-border text-muted hover:text-[#f5f5f5]'}`}>{o}</button>
                  ))}
                </div>
              ) : q.multiline ? (
                <textarea className="input min-h-[72px]" placeholder={q.placeholder} value={answers[q.key] || ''} onChange={e => set(q.key, e.target.value)} />
              ) : (
                <input className="input" placeholder={q.placeholder} value={answers[q.key] || ''} onChange={e => set(q.key, e.target.value)} />
              )}
            </div>
          ))}
          {lookPicker}
          {err && <p className="text-sm text-red-400">{err}</p>}
          <button onClick={draft} disabled={!canDraft || !!busy} className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50">
            {busy ? <><Loader2 size={16} className="animate-spin" /> {busy}</> : <><Sparkles size={16} /> Design my slide</>}
          </button>
        </>
      )}

      {step === 'pick' && (
        <>
          {!existing && <button onClick={() => setStep('questions')} className="flex items-center gap-1 text-sm text-muted hover:text-[#f5f5f5]"><ChevronLeft size={14} /> Change answers</button>}
          <SlideCanvas spec={spec} className="border border-border" />
          <div>
            <label className="label">Designs</label>
            <div className="grid grid-cols-3 gap-2">
              {options.map(s => (
                <button key={s} onClick={() => setStyle(s)} className={`rounded-lg border-2 ${style === s ? 'border-accent' : 'border-transparent hover:border-border'}`}>
                  <SlideCanvas spec={{ ...spec, style: s }} />
                </button>
              ))}
            </div>
          </div>
          {lookPicker}
          <TextEditor kind={kind} text={spec.text} onChange={setText} />
          <div>
            <label className="label">Name in the Content Library</label>
            <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Custom Slide" />
          </div>
          {err && <p className="text-sm text-red-400">{err}</p>}
          <div className="flex gap-2">
            {!existing && <button onClick={draft} disabled={!!busy} className="btn-secondary flex items-center justify-center gap-1.5 px-3 disabled:opacity-50" title="Write it again"><Sparkles size={14} /> Rewrite</button>}
            <button onClick={save} disabled={!!busy} className="btn-primary flex-1 flex items-center justify-center gap-2 disabled:opacity-50">
              {busy ? <><Loader2 size={16} className="animate-spin" /> {busy}</> : existing ? 'Save Changes' : 'Add to Set'}
            </button>
          </div>
        </>
      )}

      {busy && step !== 'questions' && step !== 'pick' && <p className="text-sm text-muted flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> {busy}</p>}
    </div>
  )
}

// Fix the wording without retyping the answers.
function TextEditor({ kind, text, onChange }) {
  const put = (k, v) => onChange({ ...text, [k]: v })
  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-xs text-muted">Edit the words</p>
      {EDITABLE[kind].map(k => {
        if (k === 'details') {
          const list = text.details || []
          return (
            <div key={k} className="space-y-1.5">
              <label className="label">{FIELD_LABEL[k]}</label>
              {list.map((d, i) => (
                <div key={i} className="flex gap-1.5">
                  <input className="input !w-28" value={d.label} onChange={e => put('details', list.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                  <input className="input flex-1" value={d.value} onChange={e => put('details', list.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
                  <button onClick={() => put('details', list.filter((_, j) => j !== i))} className="btn-ghost p-2 text-muted hover:text-red-400" aria-label="Remove"><Trash2 size={14} /></button>
                </div>
              ))}
              {list.length < 6 && <button onClick={() => put('details', [...list, { label: '', value: '' }])} className="text-xs text-accent-light flex items-center gap-1"><Plus size={12} /> Add detail</button>}
            </div>
          )
        }
        if (k === 'items') {
          return (
            <div key={k}>
              <label className="label">{FIELD_LABEL[k]} (one per line)</label>
              <textarea className="input min-h-[88px]" value={(text.items || []).join('\n')} onChange={e => put('items', e.target.value.split('\n'))} />
            </div>
          )
        }
        const long = k === 'body'
        return (
          <div key={k}>
            <label className="label">{FIELD_LABEL[k]}</label>
            {long ? <textarea className="input min-h-[64px]" value={text[k] || ''} onChange={e => put(k, e.target.value)} />
              : <input className="input" value={text[k] || ''} onChange={e => put(k, e.target.value)} />}
          </div>
        )
      })}
    </div>
  )
}
