import { db } from './_lib/guard.js'
import { verifySvix, ADDRESS } from './_lib/mail.js'

// POST /api/resend-inbound — Resend's "email.received" webhook. Emails to support@ and feature@
// (forwarded from Google Workspace to the Resend receiving addresses) arrive here. The message is
// fetched from Resend, filed under its thread (a reply joins the thread it answers), and left as
// "new" for the email agent's next run. The signature is checked with the secret saved by
// Email agent → Set up receiving.

async function rawBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(typeof c === 'string' ? Buffer.from(c) : c)
  return Buffer.concat(chunks).toString('utf8')
}
const addr = s => (String(s || '').match(/<([^>]+)>/)?.[1] || String(s || '')).trim().toLowerCase()
const nameOf = s => (String(s || '').match(/^\s*"?([^"<]+?)"?\s*</)?.[1] || null)
const bare = s => String(s || '').replace(/^\s*((re|fwd?|aw)\s*:\s*)+/i, '').trim().toLowerCase()

// Plain text without the quoted earlier messages, so the agent reads only what's new.
function newText(text, html) {
  let t = text || String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  const cut = t.search(/\n\s*On .{5,200}wrote:\s*\n|\n-{2,}\s*Original Message|\n>{1}\s?/i)
  if (cut > 40) t = t.slice(0, cut)
  return t.trim().slice(0, 20000)
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end()
  const sb = db()
  const raw = await rawBody(req)
  const { data: secret } = await sb.from('ops_settings').select('value').eq('key', 'resend_inbound_secret').maybeSingle()
  if (!verifySvix(raw, req.headers, secret?.value)) return res.status(400).json({ error: 'Bad signature' })
  const event = JSON.parse(raw)
  if (event.type !== 'email.received') return res.json({ ignored: event.type })
  const meta = event.data || {}
  const id = meta.email_id || meta.id
  if (!id) return res.json({ ignored: 'no id' })

  try {
    const { data: seen } = await sb.from('support_messages').select('id').eq('resend_id', id).maybeSingle()
    if (seen) return res.json({ duplicate: true })
    const r = await fetch(`https://api.resend.com/emails/receiving/${id}`, { headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` }, signal: AbortSignal.timeout(15000) })
    const email = r.ok ? await r.json() : meta
    const headers = Object.fromEntries(Object.entries(email.headers || {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v)]))
    const fromHeader = headers.from || email.from || meta.from
    const from = addr(headers['reply-to'] && !/stafflist\.app/i.test(headers['reply-to']) ? headers['reply-to'] : fromHeader)
    if (!from || /^(support|feature|ops|noreply|no-reply)@stafflist\.app$/.test(from)) return res.json({ ignored: 'from StaffList' })

    const toAll = [...[].concat(email.to || meta.to || []), ...[].concat(email.cc || []), headers.to || '', headers['delivered-to'] || '', headers['x-forwarded-to'] || ''].join(' ').toLowerCase()
    const kind = /feature@/.test(toAll) ? 'feature' : 'support'
    const subject = String(email.subject || meta.subject || '').slice(0, 200)
    const messageId = headers['message-id'] || email.message_id || null
    const inReplyTo = headers['in-reply-to'] || null
    const body = newText(email.text, email.html)

    // Which thread: the message it replies to, else an open thread from the same person with the same subject.
    let thread = null
    if (inReplyTo) {
      const { data: m } = await sb.from('support_messages').select('thread_id').eq('message_id', inReplyTo).maybeSingle()
      if (m) thread = (await sb.from('support_threads').select('*').eq('id', m.thread_id).single()).data
    }
    if (!thread && bare(subject)) {
      const since = new Date(Date.now() - 60 * 86400000).toISOString()
      const { data: cands } = await sb.from('support_threads').select('*').ilike('email', from).neq('status', 'closed').gte('last_message_at', since).order('last_message_at', { ascending: false }).limit(10)
      thread = (cands || []).find(t => bare(t.subject) === bare(subject)) || null
    }
    const now = new Date().toISOString()
    if (!thread) {
      const { data } = await sb.from('support_threads').insert({ kind, source: 'email', email: from, name: nameOf(fromHeader), subject }).select('*').single()
      thread = data
    } else {
      await sb.from('support_threads').update({ status: 'new', last_message_at: now }).eq('id', thread.id)
    }
    await sb.from('support_messages').insert({ thread_id: thread.id, direction: 'in', from_email: from, to_email: ADDRESS[kind], subject, body, message_id: messageId, in_reply_to: inReplyTo, resend_id: id })
    // An earlier unsent draft is out of date now that they've written again.
    await sb.from('support_drafts').update({ status: 'discarded' }).eq('thread_id', thread.id).eq('status', 'pending')
    return res.json({ ok: true, thread: thread.id })
  } catch (e) {
    console.error('resend-inbound', e)
    return res.status(500).json({ error: 'Could not file the email' })   // Resend retries
  }
}
