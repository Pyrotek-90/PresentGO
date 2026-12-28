import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ScrollText, Loader2 } from 'lucide-react'
import Wordmark from './Wordmark'
import { useAuth } from '../contexts/AuthContext'
import { termsAgreed, recordAgreement } from '../lib/terms'

// Before using StaffList, everyone agrees to the current Terms of Use once: ticked at Create
// Account, or here (accounts made with Google or Apple from Sign In, older accounts, and after the
// Terms change). Returns null once agreed (or while checking).
export function useTermsAgreed() {
  const { user } = useAuth()
  const [state, setState] = useState('checking')     // checking | agreed | needed
  // Checked once per person (not on every session refresh, which would reload the page under them).
  useEffect(() => {
    let gone = false
    if (!user) { setState('agreed'); return }
    setState('checking')
    termsAgreed(user).then(ok => { if (!gone) setState(ok ? 'agreed' : 'needed') }).catch(() => { if (!gone) setState('agreed') })
    return () => { gone = true }
  }, [user?.id])   // eslint-disable-line react-hooks/exhaustive-deps
  return [state, () => setState('agreed')]
}

export default function TermsPrompt({ onAgreed }) {
  const { user, signOut } = useAuth()
  const [agreed, setAgreed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState(null)

  const agree = async () => {
    setSaving(true); setErr(null)
    try { await recordAgreement(user); onAgreed() } catch (e) { setErr(e.message || 'Could not save. Try again.') }
    setSaving(false)
  }

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center"><Wordmark className="text-[40px] text-primary" /></div>
        <div className="card space-y-4">
          <div className="flex items-center gap-2">
            <ScrollText size={18} className="text-accent-light" />
            <h1 className="text-lg font-semibold">Terms of Use</h1>
          </div>
          <p className="text-sm text-muted leading-relaxed">
            Before you continue, please review and agree to StaffList's Terms of Use and Privacy Policy. In short: your
            church or team owns its content, and is responsible for having the song licenses it needs (such as CCLI) to
            copy, display, project, share or stream songs, and for reporting its song use. StaffList's CCLI Report helps
            with that report but doesn't send it for you.
          </p>
          <label className="flex items-start gap-2.5 rounded-lg border border-border bg-surface px-3 py-2.5 cursor-pointer">
            <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="mt-0.5 w-4 h-4 accent-accent shrink-0" />
            <span className="text-sm leading-relaxed">
              I agree to the <Link to="/terms" target="_blank" className="text-accent-light underline">Terms of Use</Link> and <Link to="/privacy" target="_blank" className="text-accent-light underline">Privacy Policy</Link>.
            </span>
          </label>
          {err && <p className="text-sm text-red-400">{err}</p>}
          <button onClick={agree} disabled={!agreed || saving} className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50">
            {saving && <Loader2 size={15} className="animate-spin" />} Agree and Continue
          </button>
          <button onClick={signOut} className="w-full text-sm text-muted hover:text-primary">Sign out</button>
        </div>
      </div>
    </div>
  )
}
