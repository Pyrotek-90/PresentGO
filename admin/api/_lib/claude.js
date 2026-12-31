import { db } from './guard.js'
import { loadLimits } from './limits.js'

// Claude for the agents, through the Anthropic API key on the ops project (ANTHROPIC_API_KEY).
// Every call is written to agent_runs with its tokens and cost, and the agents stop for the month
// once they reach their budget (ops_settings "agent_budget_usd", $25 unless changed).

export const MODEL = 'claude-sonnet-5-5'
export const DEFAULT_AGENT_BUDGET = 25

export async function agentBudget(sb = db()) {
  const [{ data: s }, { data: runs }, L] = await Promise.all([
    sb.from('ops_settings').select('value').eq('key', 'agent_budget_usd').maybeSingle(),
    sb.from('agent_runs').select('cost_usd').gte('at', new Date(new Date().toISOString().slice(0, 7) + '-01T00:00:00Z').toISOString()),
    loadLimits(sb),
  ])
  const budget = Number(s?.value) > 0 ? Number(s.value) : DEFAULT_AGENT_BUDGET
  const spent = (runs || []).reduce((a, r) => a + Number(r.cost_usd || 0), 0)
  return { budget, spent, left: budget - spent, priceIn: L.ai_price_in, priceOut: L.ai_price_out }
}

export async function ask(agent, { system, prompt, maxTokens = 1500 }) {
  const key = (process.env.ANTHROPIC_API_KEY || '').trim()
  if (!key) throw Object.assign(new Error('Add ANTHROPIC_API_KEY to the ops project to turn the agents on.'), { status: 400, code: 'no_key' })
  const sb = db()
  const b = await agentBudget(sb)
  if (b.left <= 0) throw Object.assign(new Error(`The agents used this month's $${b.budget} budget. They start again next month, or raise the budget on the Email agent page.`), { status: 429, code: 'budget' })

  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(50000),
  })
  const j = await r.json().catch(() => ({}))
  const u = j.usage || {}
  const tin = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0)
  const tout = u.output_tokens || 0
  const cost = (tin * b.priceIn + tout * b.priceOut) / 1e6
  await sb.from('agent_runs').insert({ agent, ok: r.ok, tokens_in: tin, tokens_out: tout, cost_usd: cost.toFixed(4), detail: r.ok ? null : String(j?.error?.message || r.status).slice(0, 300) })
  if (!r.ok) throw Object.assign(new Error(`Claude: ${j?.error?.message || r.status}`), { status: 502 })
  return { text: (j.content || []).map(c => c.text || '').join(''), tokensIn: tin, tokensOut: tout, model: j.model || MODEL }
}

// The JSON object in a reply (the model is asked for JSON only; this tolerates a code fence).
export function jsonFrom(text) {
  const m = String(text).match(/\{[\s\S]*\}/)
  if (!m) throw new Error('The agent did not return JSON.')
  return JSON.parse(m[0])
}
