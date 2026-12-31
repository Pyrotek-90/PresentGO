// Usage counting for the ops console (Limits, Trends, Feature use, Errors).
//
// v1.js runs every request inside `track()`. Handlers that call a paid service add to the
// request's tally with noteAI / noteEmail / noteYouTube; when the response finishes, one row is
// written to usage_events through the log_usage() database function, as the caller (or anon).
// Only counts are recorded: route, status, time taken, tokens, emails sent, YouTube units —
// never the words of songs, prompts or emails. A failure to log never affects the request.

import { AsyncLocalStorage } from 'node:async_hooks'
import { supabaseEnv } from './auth.js'

const store = new AsyncLocalStorage()

export function track(fn) {
  const tally = { tokensIn: 0, tokensOut: 0, model: null, emails: 0, ytUnits: 0 }
  return { tally, run: () => store.run(tally, fn) }
}

export function noteAI(response) {
  const t = store.getStore()
  const u = response?.usage
  if (!t || !u) return
  t.tokensIn += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
  t.tokensOut += u.output_tokens || 0
  t.model = response.model || t.model
}

export function noteEmail(n = 1) {
  const t = store.getStore()
  if (t) t.emails += n
}

export function noteYouTube(units = 100) {
  const t = store.getStore()
  if (t) t.ytUnits += units
}

export async function logUsage(req, { route, status, ms, tally, platform }) {
  const { url, anon } = supabaseEnv()
  if (!url || !anon) return
  const auth = req.headers.authorization || ''
  try {
    await fetch(`${url}/rest/v1/rpc/log_usage`, {
      method: 'POST',
      headers: {
        apikey: anon,
        Authorization: /^Bearer\s+\S+/.test(auth) ? auth : `Bearer ${anon}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_route: String(route).slice(0, 60),
        p_status: status,
        p_ms: Math.round(ms),
        p_tokens_in: tally.tokensIn,
        p_tokens_out: tally.tokensOut,
        p_model: tally.model,
        p_emails: tally.emails,
        p_yt_units: tally.ytUnits,
        p_platform: platform,
      }),
      signal: AbortSignal.timeout(3000),
    })
  } catch { /* never block the request on logging */ }
}
