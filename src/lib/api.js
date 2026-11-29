import { supabase } from './supabase.js'

// The StaffList API (/api/v1), shared with the iOS app. Heavy work (reading charts, building
// slides, AI, email, exports) happens there so the web app stays light.
//   api('songs/parse', { json: { text } })
//   api('songs/import-pdf', { body: file, query: { filename } })
// Returns the parsed JSON; throws Error(message) with .status on a failed response.
export async function api(route, { json, body, query, method = 'POST' } = {}) {
  // getSession can stall (e.g. a token refresh stuck in another tab); don't let that hang a request.
  const { data: { session } } = await Promise.race([
    supabase.auth.getSession(),
    new Promise(res => setTimeout(() => res({ data: { session: null } }), 15000)),
  ])
  const headers = { Authorization: `Bearer ${session?.access_token || ''}` }
  if (json !== undefined) headers['Content-Type'] = 'application/json'
  else if (body) headers['Content-Type'] = 'application/octet-stream'
  const qs = query ? `?${new URLSearchParams(query)}` : ''
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 75000)   // the server stops at 60 s
  let r
  try {
    r = await fetch(`/api/v1/${route}${qs}`, {
      method,
      headers,
      body: json !== undefined ? JSON.stringify(json) : body,
      signal: ctrl.signal,
    })
  } catch (e) {
    throw Object.assign(new Error(e.name === 'AbortError' ? 'The server took too long. Try again.' : 'Could not reach StaffList. Check your connection.'), { status: 0 })
  } finally {
    clearTimeout(timer)
  }
  const out = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(out.error || 'Something went wrong. Try again.'), { status: r.status })
  return out
}
