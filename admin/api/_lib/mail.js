import { randomUUID } from 'node:crypto'

// Replies to customers, sent with Resend from the address they wrote to:
// support@stafflist.app for the support queue, feature@stafflist.app for feature requests.
// Their answers come back to the same address, and so to the same queue.

export const ADDRESS = { support: 'support@stafflist.app', feature: 'feature@stafflist.app' }
const NAME = { support: 'StaffList Support', feature: 'StaffList' }

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export async function sendReply({ sb, thread, body, by, lastIn }) {
  if (!process.env.RESEND_API_KEY) throw Object.assign(new Error('RESEND_API_KEY is not set on the ops project.'), { status: 400 })
  const from = ADDRESS[thread.kind]
  const subject = /^re:/i.test(thread.subject || '') ? thread.subject : `Re: ${thread.subject || 'Your message to StaffList'}`
  const messageId = `<${randomUUID()}@stafflist.app>`
  const headers = { 'Message-ID': messageId }
  if (lastIn?.message_id) { headers['In-Reply-To'] = lastIn.message_id; headers.References = lastIn.message_id }
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#18181b;white-space:pre-wrap">${esc(body)}</div>`
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: `${NAME[thread.kind]} <${from}>`, to: [thread.email], reply_to: from, subject, text: body, html, headers }),
    signal: AbortSignal.timeout(15000),
  })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(`Resend: ${j?.message || r.status}`), { status: 502 })
  const now = new Date().toISOString()
  await sb.from('support_messages').insert({ thread_id: thread.id, direction: 'out', from_email: from, to_email: thread.email, subject, body, message_id: messageId, in_reply_to: lastIn?.message_id || null, resend_id: j.id || null, sent_by: by })
  await sb.from('support_threads').update({ status: 'replied', last_message_at: now, first_reply_at: thread.first_reply_at || now }).eq('id', thread.id)
  return { id: j.id }
}

// Checks a Resend (Svix) webhook signature: HMAC-SHA256 of "id.timestamp.body" with the secret.
import { createHmac, timingSafeEqual } from 'node:crypto'
export function verifySvix(raw, headers, secret) {
  const id = headers['svix-id'], ts = headers['svix-timestamp'], sig = String(headers['svix-signature'] || '')
  if (!id || !ts || !sig || !secret) return false
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${ts}.${raw}`).digest('base64')
  return sig.split(' ').some(part => {
    const v = part.split(',')[1]
    return v && v.length === expected.length && timingSafeEqual(Buffer.from(v), Buffer.from(expected))
  })
}
