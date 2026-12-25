import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { supabase } from '../../lib/supabase'
import { Monitor, Laptop, CheckCircle2, X, Loader2 } from 'lucide-react'

// Web Presentation Mode helpers: the phone remote's QR code, wired displays (Audience / Stage)
// and the full-screen slide for Screen Mirroring. Same flow as the iPad and Mac apps.

export const remoteUrl = setId => `${window.location.origin}/sets/${setId}/remote`
export const screenUrl = (setId, role) => `${window.location.origin}/present/${setId}?screen=${role}`

export function RemoteQR({ setId, size = 160 }) {
  const url = remoteUrl(setId)
  const [src, setSrc] = useState(null)
  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: size * 2, errorCorrectionLevel: 'M' }).then(setSrc).catch(() => setSrc(null))
  }, [url, size])
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="rounded-xl bg-white p-2.5" style={{ width: size + 20, height: size + 20 }}>
        {src && <img src={src} alt="QR code for the phone remote" width={size} height={size} />}
      </div>
      <span className="text-[11px] text-muted break-all text-center select-all">{url.replace(/^https?:\/\//, '')}</span>
    </div>
  )
}

export function RemoteStatus({ connected }) {
  return (
    <p className={`flex items-center gap-2 text-sm font-medium ${connected ? 'text-green-400' : 'text-muted'}`}>
      {connected ? <CheckCircle2 size={16} /> : <Loader2 size={16} className="animate-spin" />}
      {connected ? 'Phone connected' : 'Waiting for your phone…'}
    </p>
  )
}

export function RemoteDialog({ setId, onClose }) {
  return (
    <div className="fixed inset-0 z-[70] bg-black/70 flex items-center justify-center p-4" onClick={onClose}>
      <div className="card max-w-sm w-full space-y-4 text-center" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Phone Remote</h2>
          <button onClick={onClose} className="p-1.5 text-muted" aria-label="Close"><X size={18} /></button>
        </div>
        <p className="text-sm text-muted">Scan with your phone's camera to control this presentation: the program, each song's structure, Next, Back, Blank and Loop.</p>
        <div className="flex justify-center"><RemoteQR setId={setId} size={220} /></div>
        <p className="text-xs text-muted">This screen stays in charge: if the phone disconnects, the slides stay where they are.</p>
      </div>
    </div>
  )
}

// ── Wired displays ─────────────────────────────────────────────────────────────
// Chrome and Edge can list the computer's displays (Window Management API) and open a window on
// each one. Other browsers can't: they open the windows here, to be dragged to their display.

export const canListDisplays = () => typeof window !== 'undefined' && 'getScreenDetails' in window
const ROLES_KEY = 'stafflist.displayRoles'
const readRoles = () => { try { return JSON.parse(localStorage.getItem(ROLES_KEY)) || {} } catch { return {} } }

export function useDisplays() {
  const [details, setDetails] = useState(null)
  const [screens, setScreens] = useState([])
  const [error, setError] = useState(null)
  const [roles, setRolesState] = useState(readRoles)

  const find = async () => {
    setError(null)
    try {
      const d = await window.getScreenDetails()
      setDetails(d)
      const update = () => setScreens([...d.screens])
      update()
      d.addEventListener('screenschange', update)
    } catch {
      setError('The browser wasn\'t allowed to see your displays. Allow "Window management" for stafflist.app in the address bar, then try again.')
    }
  }

  const key = s => s.label || `${s.width}x${s.height}@${s.left},${s.top}`
  const isHere = s => details && s === details.currentScreen

  // New displays get a role by themselves: the first extra one Audience, the next Stage.
  useEffect(() => {
    if (!screens.length) return
    const r = { ...readRoles() }
    let changed = false
    for (const s of screens) {
      if (isHere(s) || r[key(s)]) continue
      const used = new Set(screens.filter(x => !isHere(x)).map(x => r[key(x)]))
      r[key(s)] = !used.has('audience') ? 'audience' : !used.has('stage') ? 'stage' : 'off'
      changed = true
    }
    if (changed) { setRolesState(r); try { localStorage.setItem(ROLES_KEY, JSON.stringify(r)) } catch { /* ignore */ } }
  }, [screens]) // eslint-disable-line react-hooks/exhaustive-deps

  const setRole = (s, role) => {
    const r = { ...roles }
    if (role !== 'off') for (const k of Object.keys(r)) if (r[k] === role) r[k] = 'off'   // one display per role
    r[key(s)] = role
    setRolesState(r)
    try { localStorage.setItem(ROLES_KEY, JSON.stringify(r)) } catch { /* ignore */ }
  }

  // The windows to open: [{ role, screen }]
  const chosen = screens.filter(s => !isHere(s)).map(s => ({ role: roles[key(s)] || 'off', screen: s })).filter(x => x.role !== 'off')

  return { supported: canListDisplays(), find, details, screens, error, roles, key, isHere, setRole, chosen }
}

// Opens the Audience / Stage windows. With a screen, the window is placed to fill it.
export function openScreens(setId, list) {
  for (const { role, screen } of list) {
    const pos = screen
      ? `,left=${screen.availLeft},top=${screen.availTop},width=${screen.availWidth},height=${screen.availHeight}`
      : ',width=960,height=540'
    window.open(screenUrl(setId, role), `stafflist-${role}`, `popup${pos}`)
  }
  window.focus()
}

export function DisplayList({ displays }) {
  const { screens, roles, key, isHere, setRole } = displays
  return (
    <div className="space-y-2">
      {screens.map((s, i) => {
        const here = isHere(s)
        const role = roles[key(s)] || 'off'
        return (
          <div key={i} className="flex items-center gap-3 rounded-lg border border-border bg-white/[0.03] px-3 py-2.5">
            {s.isInternal ? <Laptop size={20} className="text-accent-light shrink-0" /> : <Monitor size={20} className="text-accent-light shrink-0" />}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium truncate">{s.label || `Display ${i + 1}`}</p>
              <p className="text-xs text-muted">{s.width} × {s.height}{here ? ' · This display' : ''}</p>
            </div>
            {here ? <span className="text-sm text-muted">Controller</span> : (
              <select value={role} onChange={e => setRole(s, e.target.value)} aria-label={`What ${s.label || 'this display'} shows`}
                className={`input !w-auto !py-1.5 text-sm font-semibold ${role === 'off' ? 'text-muted' : 'text-accent-light'}`}>
                <option value="audience">Audience — slide only</option>
                <option value="stage">Stage — current + next</option>
                <option value="off">Not used</option>
              </select>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Share Link ─────────────────────────────────────────────────────────────────
// A link to the set's songs, lyrics only, for phones in the room when there's no TV or Wi-Fi to
// mirror. One random link per set per day (the database makes it and checks the day).

export const shareUrl = token => `${window.location.origin}/l/${token}`

export async function createShareLink(setId) {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  let tz = null
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { /* older browsers */ }
  const { data, error } = await supabase.rpc('create_set_share', { p_set: setId, p_today: today, p_tz: tz })
  if (error) {
    if (/create_set_share|function .* does not exist|schema cache/i.test(error.message || '')) throw new Error('Share Link needs a database update first (supabase/migrations/2026-12-25_set_share_links.sql).')
    throw new Error(error.message || 'Could not make the link.')
  }
  const row = Array.isArray(data) ? data[0] : data
  if (!row?.token) throw new Error('Could not make the link.')
  return { url: shareUrl(row.token), validOn: row.valid_on }
}

export function ShareLinkPanel({ setId }) {
  const [link, setLink] = useState(null)
  const [err, setErr] = useState(null)
  const [qr, setQr] = useState(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let gone = false
    createShareLink(setId).then(l => { if (!gone) setLink(l) }).catch(e => { if (!gone) setErr(e.message) })
    return () => { gone = true }
  }, [setId])
  useEffect(() => {
    if (!link) return
    QRCode.toDataURL(link.url, { margin: 1, width: 440, errorCorrectionLevel: 'M' }).then(setQr).catch(() => setQr(null))
  }, [link])

  const day = link?.validOn ? (() => { const [y, m, d] = link.validOn.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }) })() : ''
  const copy = async () => {
    try { await navigator.clipboard.writeText(link.url); setCopied(true); setTimeout(() => setCopied(false), 1800) } catch { /* the link is selectable */ }
  }
  const share = async () => {
    try { await navigator.share({ title: 'Song lyrics for today', text: 'Follow along with today\'s songs:', url: link.url }) } catch { /* cancelled */ }
  }

  if (err) return <p className="text-sm text-red-400 text-center">{err}</p>
  if (!link) return <p className="flex items-center justify-center gap-2 text-sm text-muted"><Loader2 size={16} className="animate-spin" /> Making the link…</p>
  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center gap-3">
        <div className="rounded-xl bg-white p-2.5" style={{ width: 240, height: 240 }}>
          {qr && <img src={qr} alt="QR code for the shared lyrics link" width={220} height={220} />}
        </div>
        <span className="text-sm break-all text-center select-all font-medium">{link.url.replace(/^https?:\/\//, '')}</span>
        <span className="text-xs text-muted text-center">Works on {day}. No sign-in needed — lyrics only, no chords or notes.</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button onClick={copy} className="btn-secondary py-2.5 text-sm">{copied ? 'Copied' : 'Copy Link'}</button>
        <button onClick={share} disabled={!navigator.share} className="btn-secondary py-2.5 text-sm disabled:opacity-40">Share…</button>
        <a href={link.url} target="_blank" rel="noreferrer" className="btn-primary py-2.5 text-sm text-center">Open</a>
      </div>
    </div>
  )
}
