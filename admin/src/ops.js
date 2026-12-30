import { createClient } from '@supabase/supabase-js'

// The Supabase client for the ops site, made from /api/config (public address and key only), and a
// fetch helper that sends the sign-in token to the ops server.

let client = null
export async function supa() {
  if (client) return client
  const res = await fetch('/api/config')
  const cfg = await res.json().catch(() => ({}))
  if (!res.ok || !cfg.supabaseUrl) throw new Error(cfg.error || 'The ops server is not set up yet.')
  client = createClient(cfg.supabaseUrl, cfg.anonKey, { auth: { storageKey: 'stafflist-ops-auth', detectSessionInUrl: true, flowType: 'pkce' } })
  return client
}

export async function api(route, { method = 'GET', body } = {}) {
  const sb = await supa()
  const { data } = await sb.auth.getSession()
  const token = data.session?.access_token
  const res = await fetch(`/api/${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(json.error || `Request failed (${res.status})`), { status: res.status, code: json.code })
  return json
}
