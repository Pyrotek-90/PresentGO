import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { CalendarDays, Music, Users, LogOut, FolderOpen, Settings, ChevronDown, FileBarChart, Upload, LifeBuoy } from 'lucide-react'
import Wordmark from './Wordmark'
import NotificationBell from './NotificationBell'
import WorkspaceSwitcher from './WorkspaceSwitcher'
import { useChurch } from '../contexts/ChurchContext'
import { useState, useRef, useEffect } from 'react'
import { WifiOff, ShieldCheck, X } from 'lucide-react'
import { LEGAL } from '../lib/legal'

const allNavItems = [
  { to: '/',      label: 'Sets',  icon: CalendarDays },
  { to: '/songs', label: 'Songs', icon: Music        },
  { to: '/team',  label: 'Team',  icon: Users        },
  { to: '/media', label: 'Media', icon: FolderOpen   },
]

export default function Layout({ children }) {
  const { user, signOut } = useAuth()
  const { isEditor, present } = useChurch()
  // Musicians and singers (Members) need Sets and Songs (their sets, songs and charts).
  const navItems = isEditor ? allNavItems : allNavItems.filter(i => i.to === '/' || i.to === '/songs')
  const tools = [
    ...(isEditor ? [
      { to: '/get-started', label: 'Import Songs', icon: Upload },
      // CCLI Report is Solo and up: it isn't listed on the Free plan
      ...(present ? [{ to: '/ccli-report', label: 'CCLI Report', icon: FileBarChart }] : []),
    ] : []),
    { to: '/support', label: 'Help & Support', icon: LifeBuoy },
  ]
  const navigate = useNavigate()
  const location = useLocation()
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false)
    window.addEventListener('online', up); window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [])
  const [menuOpen, setMenuOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const profileRef = useRef(null)

  const handleSignOut = async () => {
    setProfileOpen(false)
    setMenuOpen(false)
    await signOut()
    navigate('/auth')
  }

  // Close profile dropdown on outside click
  useEffect(() => {
    function handleClick(e) {
      if (profileRef.current && !profileRef.current.contains(e.target)) {
        setProfileOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [])

  const isActive = to => (to === '/' ? location.pathname === '/' || location.pathname.startsWith('/sets') : location.pathname === to)

  const displayName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Account'

  return (
    <div className="flex h-full flex-col">
      {/* Top nav */}
      <header className="flex items-center justify-between px-4 py-3 border-b border-border bg-surface shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Link to="/" onClick={() => { setMenuOpen(false); setProfileOpen(false) }} aria-label="StaffList home" title="Sets"
            className="flex items-center gap-3 rounded-lg hover:opacity-80 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-accent shrink-0">
            <Wordmark className="text-[20px] text-primary" />
          </Link>
          <WorkspaceSwitcher />
        </div>

        {/* Desktop nav */}
        <nav className="hidden md:flex items-center gap-1">
          {navItems.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                isActive(to)
                  ? 'bg-accent/20 text-accent-light'
                  : 'text-muted hover:text-primary hover:bg-card'
              }`}
            >
              <Icon size={16} />
              {label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <NotificationBell userId={user.id} onOpen={() => { setMenuOpen(false); setProfileOpen(false) }} />
          {/* Profile dropdown */}
          <div className="relative hidden md:block" ref={profileRef}>
            <button
              onClick={() => setProfileOpen(o => !o)}
              className="btn-ghost flex items-center gap-2 text-sm px-3 py-2"
            >
              <div className="w-7 h-7 rounded-full bg-accent/20 text-accent-light flex items-center justify-center text-xs font-semibold">
                {displayName[0]?.toUpperCase()}
              </div>
              <span className="hidden md:block [@media(hover:none)]:!hidden text-sm text-primary max-w-[140px] truncate">{displayName}</span>
              <ChevronDown size={14} className={`text-muted transition-transform ${profileOpen ? 'rotate-180' : ''}`} />
            </button>

            {profileOpen && (
              <div className="absolute right-0 top-full mt-1 w-56 bg-card border border-border rounded-xl shadow-xl z-50 overflow-hidden">
                {/* Import & CCLI report */}
                {tools.map(({ to, label, icon: Icon }) => (
                  <Link
                    key={to}
                    to={to}
                    onClick={() => setProfileOpen(false)}
                    className={`flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                      location.pathname === to
                        ? 'text-accent-light bg-accent/10'
                        : 'text-muted hover:text-primary hover:bg-surface'
                    }`}
                  >
                    <Icon size={15} />
                    {label}
                  </Link>
                ))}

                {/* Settings link */}
                <Link
                  to="/settings"
                  onClick={() => setProfileOpen(false)}
                  className={`flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                    location.pathname === '/settings'
                      ? 'text-accent-light bg-accent/10'
                      : 'text-muted hover:text-primary hover:bg-surface'
                  }`}
                >
                  <Settings size={15} />
                  Settings
                </Link>

                {/* Sign out */}
                <div className="border-t border-border">
                  <button
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-muted hover:text-primary hover:bg-surface transition-colors"
                  >
                    <LogOut size={15} />
                    Sign Out
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Mobile menu toggle */}
          <button
            className="md:hidden btn-ghost flex items-center gap-2 text-sm px-2 py-1.5"
            onClick={() => setMenuOpen(o => !o)}
            aria-label="Open menu"
            aria-expanded={menuOpen}
          >
            <div className="w-7 h-7 rounded-full bg-accent/20 text-accent-light flex items-center justify-center text-xs font-semibold shrink-0">
              {displayName[0]?.toUpperCase()}
            </div>
            <ChevronDown size={14} className={`text-muted transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </header>

      {/* Mobile nav drawer */}
      {menuOpen && (
        <nav className="md:hidden bg-surface border-b border-border px-4 py-2 flex flex-col gap-1">
          {navItems.map(({ to, label, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              onClick={() => setMenuOpen(false)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                isActive(to)
                  ? 'bg-accent/20 text-accent-light'
                  : 'text-muted hover:text-primary hover:bg-card'
              }`}
            >
              <Icon size={16} />
              {label}
            </Link>
          ))}
          {/* Mobile profile section */}
          <div className="border-t border-border mt-1 pt-1">
            {tools.map(({ to, label, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-muted hover:text-primary hover:bg-card transition-colors"
              >
                <Icon size={16} />
                {label}
              </Link>
            ))}
            <Link
              to="/settings"
              onClick={() => setMenuOpen(false)}
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-muted hover:text-primary hover:bg-card transition-colors"
            >
              <Settings size={16} />
              Settings
            </Link>
            <button
              onClick={handleSignOut}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-muted hover:text-primary hover:bg-card transition-colors"
            >
              <LogOut size={16} />
              Sign Out
            </button>
          </div>
        </nav>
      )}

      {!online && (
        <div className="shrink-0 flex items-center justify-center gap-2 px-3 py-1.5 bg-amber-500/15 border-b border-amber-500/30 text-xs text-amber-300">
          <WifiOff size={13} /> You're offline. Songs, sets and slides are available; changes can't be saved until you reconnect.
        </div>
      )}

      <PrivacyNotice />

      {/* Page content */}
      <main className="flex-1 overflow-auto">
        {children}
      </main>
    </div>
  )
}

// A one-time note when the Privacy Policy changes (it promises to tell people about important
// changes). Shown to accounts made before the change, until they close it on this device.
const PRIVACY_NOTICE = '2026-12-30'
function PrivacyNotice() {
  const { user } = useAuth()
  const [open, setOpen] = useState(() => {
    try { if (localStorage.getItem('stafflist.privacyNotice') === PRIVACY_NOTICE) return false } catch { /* ignore */ }
    return !!user && (!user.created_at || user.created_at.slice(0, 10) < PRIVACY_NOTICE)
  })
  if (!open) return null
  const close = () => { setOpen(false); try { localStorage.setItem('stafflist.privacyNotice', PRIVACY_NOTICE) } catch { /* ignore */ } }
  return (
    <div className="shrink-0 flex items-center gap-2 px-3 py-1.5 bg-accent/10 border-b border-accent/30 text-xs text-[#e5e5e5]">
      <ShieldCheck size={13} className="text-accent-light shrink-0" />
      <span className="flex-1 min-w-0">
        We updated our Privacy Policy on {LEGAL.privacyEffective}: how we handle payments, support emails (AI may help draft our replies; a person approves each one) and staff access for support.{' '}
        <Link to="/privacy" onClick={close} className="text-accent-light underline">Read it</Link>
      </span>
      <button onClick={close} aria-label="Close the Privacy Policy notice" className="p-1 rounded text-muted hover:text-white shrink-0"><X size={13} /></button>
    </div>
  )
}
