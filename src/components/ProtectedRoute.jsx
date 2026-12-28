import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { useChurch } from '../contexts/ChurchContext'
import ChurchSetup from './ChurchSetup'
import Landing from '../pages/Landing'
import { isNativeApp } from '../lib/native'
import TermsPrompt, { useTermsAgreed } from './TermsPrompt'

const Spinner = () => (
  <div className="flex h-full items-center justify-center">
    <div className="w-6 h-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
  </div>
)

export default function ProtectedRoute() {
  const { user, loading } = useAuth()
  const church = useChurch()
  const { pathname } = useLocation()
  const [terms, termsDone] = useTermsAgreed()

  if (loading) return <Spinner />
  // Signed out: on the web, the site's front door is the landing page (its Log in button opens
  // the sign-in screen). The iPad / iPhone app goes straight to sign-in.
  if (!user) {
    // Remember where they were going (a phone that scanned the remote's QR code), to return after sign-in.
    if (pathname !== '/') { try { sessionStorage.setItem('afterAuth', pathname) } catch { /* ignore */ } }
    return pathname === '/' && !isNativeApp() ? <Landing /> : <Navigate to="/auth" replace />
  }
  const after = (() => { try { return sessionStorage.getItem('afterAuth') } catch { return null } })()
  if (after && pathname === '/') {
    try { sessionStorage.removeItem('afterAuth') } catch { /* ignore */ }
    return <Navigate to={after} replace />
  }
  // Everyone agrees to the current Terms of Use once before going on.
  if (terms === 'checking') return <Spinner />
  if (terms === 'needed') return <TermsPrompt onAgreed={termsDone} />
  if (church.loading) return <Spinner />
  // Signed in but not part of any church yet: start one, or wait to be added to a team.
  if (!church.legacy && !church.churches.length) return <ChurchSetup />
  return <Outlet />
}
