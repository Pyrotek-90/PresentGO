import { useState } from 'react'
import { X, FileText, Image as ImageIcon, Loader2, Download, Share2 } from 'lucide-react'
import { supabase } from '../../lib/supabase'

// Set Details → Export: the set as a formatted service sheet (order of service with keys, leads
// and band notes, and who's serving), as a PDF or a JPEG, to download or share.
export default function ExportSetDialog({ set, onClose }) {
  const [format, setFormat] = useState('pdf')
  const [team, setTeam] = useState(true)
  const [band, setBand] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const [file, setFile] = useState(null)   // { blob, name }

  const build = async () => {
    setBusy(true); setErr(null); setFile(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const r = await fetch('/api/export-set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify({ set_id: set.id, format, team, band }),
      })
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not build the file.')
      const name = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || `${set.name || 'Set'}.${format === 'jpeg' ? 'jpg' : 'pdf'}`
      setFile({ blob: await r.blob(), name })
    } catch (e) { setErr(e.message) }
    setBusy(false)
  }
  const download = () => {
    const url = URL.createObjectURL(file.blob)
    const a = document.createElement('a'); a.href = url; a.download = file.name; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1500)
  }
  const shareable = file && typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [new File([file.blob], file.name, { type: file.blob.type })] })
  const share = async () => {
    try { await navigator.share({ files: [new File([file.blob], file.name, { type: file.blob.type })], title: set.name }) } catch { /* closed */ }
  }

  const opt = (on, set, label, note) => (
    <label className="flex items-start gap-2.5 text-sm cursor-pointer">
      <input type="checkbox" checked={on} onChange={e => { set(e.target.checked); setFile(null) }} className="mt-1 accent-[#0e7490]" />
      <span><span className="font-medium">{label}</span><span className="block text-xs text-muted">{note}</span></span>
    </label>
  )

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="w-full sm:max-w-md bg-card border border-border rounded-t-2xl sm:rounded-2xl p-4 space-y-4" onClick={e => e.stopPropagation()} role="dialog" aria-label="Export set">
        <div className="flex items-center gap-2">
          <p className="font-semibold mr-auto">Export set</p>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg flex items-center justify-center text-muted hover:text-[#f5f5f5] hover:bg-[#2e2e2e]"><X size={16} /></button>
        </div>
        <p className="text-xs text-muted">A one-page service sheet: the set's date, time and place, the order of service with each song's key, arrangement and lead, and who's serving.</p>
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="File type">
          {[['pdf', 'PDF', FileText, 'Best for printing'], ['jpeg', 'JPEG image', ImageIcon, 'Best for texting']].map(([id, label, Icon, note]) => (
            <button key={id} role="radio" aria-checked={format === id} onClick={() => { setFormat(id); setFile(null) }}
              className={`rounded-xl border p-3 text-left transition-colors ${format === id ? 'border-accent bg-accent/10' : 'border-border hover:border-[#555]'}`}>
              <Icon size={18} className={format === id ? 'text-accent-light' : 'text-muted'} />
              <span className="block text-sm font-semibold mt-1.5">{label}</span>
              <span className="block text-[11px] text-muted">{note}</span>
            </button>
          ))}
        </div>
        <div className="space-y-2.5">
          {opt(team, setTeam, "Who's serving", 'Each person and their positions.')}
          {opt(band, setBand, 'Band notes', "Each song's Band Note beside it.")}
        </div>
        {err && <p className="text-xs text-red-400">{err}</p>}
        {!file ? (
          <button onClick={build} disabled={busy} className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-60">
            {busy ? <><Loader2 size={15} className="animate-spin" /> Building…</> : <>Create {format === 'pdf' ? 'PDF' : 'JPEG'}</>}
          </button>
        ) : (
          <div className="flex gap-2">
            <button onClick={download} className="btn-primary flex-1 flex items-center justify-center gap-2"><Download size={15} /> Download</button>
            {shareable && <button onClick={share} className="btn-secondary flex-1 flex items-center justify-center gap-2"><Share2 size={15} /> Share</button>}
          </div>
        )}
      </div>
    </div>
  )
}
