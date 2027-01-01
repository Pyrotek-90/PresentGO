import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import {
  LayoutDashboard, Gauge, BookOpen, FlaskConical, Mail, Lightbulb, Activity, Users, TrendingUp,
  ScrollText, Home, LogOut, Loader2, ShieldCheck, ShieldAlert, BarChart3, CreditCard, Lock, Wallet, Network,
  Menu, X, KeyRound,
} from 'lucide-react'
import { supa, api } from './ops'
import Overview from './pages/Overview'
import AuditLog from './pages/AuditLog'
import Dashboard from './pages/Dashboard'
import Reports from './pages/Reports'
import People from './pages/People'
import Status from './pages/Status'
import Limits from './pages/Limits'
import Trends from './pages/Trends'
import Tests from './pages/Tests'
import Knowledge from './pages/Knowledge'
import Payments from './pages/Payments'
import Privacy from './pages/Privacy'
import EmailAgent from './pages/EmailAgent'
import FeatureAgent from './pages/FeatureAgent'
import Costs from './pages/Costs'
import Keys from './pages/Keys'
import Architecture from './pages/Architecture'

const IDLE_MINUTES = 30

// Sidebar pages, in four groups (Overview sits above them).
export const GROUPS = ['Customers', 'Support', 'Money', 'System']

export const PAGES = [
  { id: 'overview', label: 'Overview', icon: Home },
  { id: 'dashboard', group: 'Customers', label: 'Dashboard', icon: LayoutDashboard, about: 'People and teams by plan (Free, Solo, Pro, Ultimate); sign-ups, upgrades and cancellations per day, month, quarter and year.' },
  { id: 'reports', group: 'Customers', label: 'Reports', icon: BarChart3, about: 'First-week progress, retention, at-risk teams, upgrade candidates, weekly activity, imports, Terms agreement and email delivery.' },
  { id: 'people', group: 'Customers', label: 'People', icon: Users, about: 'Find anyone by email or name: teams, plan, songs, sets, storage, devices, last seen; refund or cancel a Stripe subscription.' },
  { id: 'trends', group: 'Customers', label: 'Trends', icon: TrendingUp, about: 'By plan: songs, sets, storage, and each AI feature for Pro and Ultimate.' },
  { id: 'email', group: 'Support', label: 'Email agent', icon: Mail, about: 'Support emails and form messages with drafted replies; you edit, approve and send.' },
  { id: 'features', group: 'Support', label: 'Feature agent', icon: Lightbulb, about: 'Feature requests grouped by theme, with proposed solutions; approving opens a GitHub issue.' },
  { id: 'knowledge', group: 'Support', label: 'Knowledge base', icon: BookOpen, about: 'Use-case articles, shared with the Support page and the email agent.' },
  { id: 'privacy', group: 'Support', label: 'Privacy requests', icon: Lock, about: 'Requests to delete, copy or correct data, with the 30-day due date.' },
  { id: 'payments', group: 'Money', label: 'Payments', icon: CreditCard, about: 'Stripe subscriptions: revenue, upgrades and cancellations, failed payments and refunds, revenue per team and profit per plan.' },
  { id: 'costs', group: 'Money', label: 'Operational costs', icon: Wallet, about: 'What each service costs to run StaffList: Vercel, Supabase, Resend, Cloudflare, Google Workspace, Apple, AI and Stripe fees, against revenue.' },
  { id: 'status', group: 'System', label: 'Status', icon: Activity, about: 'Website, database, email, AI and file storage, checked every 5 minutes, with history and email alerts when one goes down.' },
  { id: 'limits', group: 'System', label: 'Limits', icon: Gauge, about: "Each service's use against its plan limit: Supabase, Resend, Anthropic AI, YouTube. Warnings at 80% and 95%." },
  { id: 'tests', group: 'System', label: 'Tests', icon: FlaskConical, about: 'Run the smoke checks and see pass or fail, with history.' },
  { id: 'architecture', group: 'System', label: 'Architecture', icon: Network, about: 'Tech stack, conceptual and solution architecture, and the top use cases traced through the system.' },
  { id: 'keys', group: 'System', label: 'Keys', icon: KeyRound, about: 'Every key and secret the app uses: where it lives, what it is for, what breaks without it, and when it expires, with reminder emails.' },
  { id: 'audit', group: 'System', label: 'Audit log', icon: ScrollText },
]

export default function App() {
  const [state, setState] = useState('loading')     // loading | signed_out | checking | denied | ready | error
  const [me, setMe] = useState(null)
  const [msg, setMsg] = useState(null)
  const [page, setPage] = useState(() => (location.hash.slice(1) || 'overview'))
  const [menuOpen, setMenuOpen] = useState(false)

  const check = useCallback(async () => {
    setState('checking')
    try {
      const fresh = sessionStorage.getItem('ops.logged') !== '1'
      const info = await api('session', { method: 'POST', body: { fresh } })
      sessionStorage.setItem('ops.logged', '1')
      setMe(info); setState('ready')
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        setMsg(e.message); setState('denied')
        const sb = await supa(); await sb.auth.signOut()
        sessionStorage.removeItem('ops.logged')
      } else { setMsg(e.message); setState('error') }
    }
  }, [])

  useEffect(() => {
    let sub
    ;(async () => {
      try {
        const sb = await supa()
        const { data } = await sb.auth.getSession()
        if (data.session) check(); else setState('signed_out')
        sub = sb.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_IN' && session) check()
          if (event === 'SIGNED_OUT') { setMe(null); setState(s => (s === 'denied' ? s : 'signed_out')) }
        }).data.subscription
      } catch (e) { setMsg(e.message); setState('error') }
    })()
    return () => sub?.unsubscribe()
  }, [check])

  useEffect(() => {
    const onHash = () => setPage(location.hash.slice(1) || 'overview')
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const signOut = useCallback(async (reason = 'button') => {
    try { await api('sign-out', { method: 'POST', body: { reason } }) } catch { /* still sign out */ }
    const sb = await supa(); await sb.auth.signOut()
    sessionStorage.removeItem('ops.logged')
    if (reason === 'idle') setMsg(`Signed out after ${IDLE_MINUTES} minutes without activity.`)
    if (reason === 'expired') setMsg('Your 12-hour session ended. Sign in again.')
    setMe(null); setState('signed_out')
  }, [])

  // Sign out after 30 minutes idle, and when the 12-hour session ends.
  const last = useRef(Date.now())
  useEffect(() => {
    if (state !== 'ready') return
    const bump = () => { last.current = Date.now() }
    const events = ['mousemove', 'keydown', 'pointerdown', 'scroll', 'touchstart']
    events.forEach(ev => window.addEventListener(ev, bump, { passive: true }))
    const t = setInterval(() => {
      if (Date.now() - last.current > IDLE_MINUTES * 60000) signOut('idle')
      else if (me?.expiresAt && Date.now() > Date.parse(me.expiresAt)) signOut('expired')
    }, 30000)
    return () => { events.forEach(ev => window.removeEventListener(ev, bump)); clearInterval(t) }
  }, [state, me, signOut])

  if (state === 'loading' || state === 'checking') {
    return <div className="center"><Loader2 className="spin" /><p className="muted">{state === 'checking' ? 'Checking your access…' : ''}</p></div>
  }
  if (state === 'signed_out' || state === 'denied' || state === 'error') {
    return <SignIn message={msg} tone={state === 'signed_out' && !msg ? null : state === 'error' ? 'error' : 'warn'} />
  }

  const current = PAGES.find(p => p.id === page) || PAGES[0]
  return (
    <div className="shell">
      <aside className={`side${menuOpen ? ' open' : ''}`}>
        <div className="topbar">
          <div className="brand">StaffList <span>Ops</span></div>
          <span className="here">{current.label}</span>
          <button className="ghost menubtn" onClick={() => setMenuOpen(o => !o)} aria-expanded={menuOpen} aria-label="Menu">{menuOpen ? <X size={18} /> : <Menu size={18} />}</button>
        </div>
        <nav onClick={e => { if (e.target.closest('a')) setMenuOpen(false) }}>
          {PAGES.map((p, i) => (
            <Fragment key={p.id}>
              {p.group && p.group !== PAGES[i - 1]?.group && <h6 className="navgroup">{p.group}</h6>}
              <a href={`#${p.id}`} className={p.id === current.id ? 'on' : ''}>
                <p.icon size={16} /> <span>{p.label}</span>
              </a>
            </Fragment>
          ))}
        </nav>
        <div className="who">
          <p title={me.email}>{me.email}</p>
          <p className="muted small">{me.role === 'owner' ? 'Owner' : 'Support'} · until {new Date(me.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
          <button className="ghost" onClick={() => signOut('button')}><LogOut size={14} /> Sign out</button>
        </div>
      </aside>
      <main className="main">
        {current.id === 'overview' && <Overview me={me} />}
        {current.id === 'keys' && <Keys />}
        {current.id === 'audit' && <AuditLog />}
        {current.id === 'dashboard' && <Dashboard />}
        {current.id === 'reports' && <Reports />}
        {current.id === 'people' && <People me={me} />}
        {current.id === 'status' && <Status />}
        {current.id === 'payments' && <Payments />}
        {current.id === 'costs' && <Costs />}
        {current.id === 'limits' && <Limits />}
        {current.id === 'trends' && <Trends />}
        {current.id === 'tests' && <Tests />}
        {current.id === 'knowledge' && <Knowledge />}
        {current.id === 'architecture' && <Architecture />}
        {current.id === 'privacy' && <Privacy />}
        {current.id === 'email' && <EmailAgent />}
        {current.id === 'features' && <FeatureAgent />}
      </main>
    </div>
  )
}

function SignIn({ message, tone }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const go = async () => {
    setBusy(true); setErr(null)
    try {
      const sb = await supa()
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin, queryParams: { hd: 'stafflist.app', prompt: 'select_account' } },
      })
      if (error) throw error
    } catch (e) { setErr(e.message); setBusy(false) }
  }
  return (
    <div className="center">
      <div className="card signin">
        <div className="brand big">StaffList <span>Ops</span></div>
        <p className="muted">For StaffList staff only. Sign in with your stafflist.app Google account; Google will ask for the code sent to your phone.</p>
        {message && <p className={`note ${tone}`}>{tone === 'error' ? <ShieldAlert size={15} /> : <ShieldCheck size={15} />} {message}</p>}
        {err && <p className="note error"><ShieldAlert size={15} /> {err}</p>}
        <button className="primary" onClick={go} disabled={busy}>{busy ? <Loader2 size={16} className="spin" /> : null} Continue with Google</button>
        <p className="muted small">Every sign-in and action here is recorded in the audit log.</p>
      </div>
    </div>
  )
}
