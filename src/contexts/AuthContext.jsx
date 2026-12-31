import { createContext, useContext, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { TERMS_VERSION } from '../lib/terms'
import { isOfflineEnabled, clearOfflineData } from '../lib/offline'

const USER_KEY = 'presentgo.cachedUser'
const readCachedUser = () => { try { return JSON.parse(localStorage.getItem(USER_KEY)) } catch { return null } }
const cacheUser = u => { try { u ? localStorage.setItem(USER_KEY, JSON.stringify({ id: u.id, email: u.email, user_metadata: u.user_metadata })) : localStorage.removeItem(USER_KEY) } catch { /* ignore */ } }

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // MOCK MODE — set to true to bypass login during development
    const isMockMode = false
    if (isMockMode) {
      setUser({ id: 'mock-user-id', email: 'demo@presentgo.app' })
      setLoading(false)
      return
    }

    const timeout = setTimeout(() => setLoading(false), 5000)
    const offlineUser = () => (isOfflineEnabled() && !navigator.onLine ? readCachedUser() : null)
    supabase.auth.getSession().then(({ data: { session } }) => {
      clearTimeout(timeout)
      const u = session?.user ?? offlineUser()
      if (session?.user) {
        cacheUser(session.user)
      }
      setUser(u)
      setLoading(false)
    }).catch(() => { clearTimeout(timeout); setUser(offlineUser()); setLoading(false) })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT' && isOfflineEnabled() && !navigator.onLine) return
      if (session?.user) cacheUser(session.user)
      setUser(session?.user ?? null)
    })

    return () => subscription.unsubscribe()
  }, [])

  // Tell the ops console which version of the web app this account uses (once a day per browser;
  // platform and version only).
  useEffect(() => {
    if (!user?.id || user.id === 'mock-user-id' || !navigator.onLine) return
    const key = 'stafflist.seen'
    const today = new Date().toISOString().slice(0, 10)
    try { if (localStorage.getItem(key) === `${user.id}:${today}`) return } catch { /* ignore */ }
    const ua = navigator.userAgent
    const os = /iPad|iPhone|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'macOS' : /Win/.test(ua) ? 'Windows' : /Linux|CrOS/.test(ua) ? 'Linux/ChromeOS' : 'Other'
    const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Other'
    supabase.rpc('note_seen', { p_platform: 'web', p_version: __APP_VERSION__, p_os: `${os} · ${browser}` })
      .then(({ error }) => { if (!error) try { localStorage.setItem(key, `${user.id}:${today}`) } catch { /* ignore */ } })
  }, [user?.id])

  // The Terms version they agreed to goes with the account (saved to terms_acceptances once signed in).
  const signUp = (email, password) =>
    supabase.auth.signUp({ email, password, options: { data: { terms_version: TERMS_VERSION } } })

  const signIn = (email, password) =>
    supabase.auth.signInWithPassword({ email, password })

  const signInWithGoogle = () =>
    supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        // Basic sign-in only (name, email, photo). Asking for Drive or Photos access made Google
        // show "Google hasn't verified this app" to everyone; nothing in the app used them.
        queryParams: { prompt: 'select_account' },
      },
    })

  const signInWithApple = () =>
    supabase.auth.signInWithOAuth({ provider: 'apple', options: { redirectTo: window.location.origin } })

  const signOut = async () => {
    cacheUser(null)
    await clearOfflineData()
    return supabase.auth.signOut()
  }

  return (
    <AuthContext.Provider value={{ user, loading, signUp, signIn, signInWithGoogle, signInWithApple, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
