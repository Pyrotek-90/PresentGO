import path from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { checkPaid } from '../_lib/plan.js'
import { userDb } from '../_lib/db.js'
import { drawSlide, FONT_FILES, W, H } from '../../src/lib/customSlide.js'
import { noteAI } from '../_lib/usage.js'

// Custom Slides (Pro). One handler, three actions:
//   draft  { kind, answers }                       → { text } — the AI's wording for the slide
//   render { spec }                                → image/jpeg (previews for the iOS / Mac app)
//   save   { spec, name, churchId?, itemId? }      → { item } — rendered, stored in the Content
//          Library in the "Custom Slides" folder (made if missing), spec kept in
//          metadata.custom_slide so it can be edited again. itemId updates that slide instead.

let canvasMod = null
async function canvas() {
  if (canvasMod) return canvasMod
  canvasMod = await import('@napi-rs/canvas')
  for (const f of FONT_FILES) {
    canvasMod.GlobalFonts.registerFromPath(path.join(process.cwd(), 'api/_fonts', f.file), f.family)
  }
  return canvasMod
}

async function loadRemote(url) {
  const { loadImage } = await canvas()
  if (!/^https:\/\//.test(url)) throw new Error('bad url')
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) })
  if (!r.ok) throw new Error('image fetch failed')
  return loadImage(Buffer.from(await r.arrayBuffer()))
}

export async function renderJpeg(spec, quality = 90) {
  const { createCanvas } = await canvas()
  const c = createCanvas(W, H)
  await drawSlide(c.getContext('2d'), spec, { loadImage: loadRemote })
  return c.encode('jpeg', quality)
}

const clean = (s, n = 400) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

function cleanSpec(spec = {}) {
  const t = spec.text || {}
  return {
    kind: ['title', 'announcement', 'event', 'scripture', 'info'].includes(spec.kind) ? spec.kind : 'title',
    style: ['modern', 'classic', 'bold', 'minimal'].includes(spec.style) ? spec.style : 'modern',
    background: spec.background?.type === 'image' && /^https:\/\//.test(spec.background.url || '')
      ? { type: 'image', url: spec.background.url }
      : { type: 'preset', id: clean(spec.background?.id, 30) || 'midnight' },
    text: {
      eyebrow: clean(t.eyebrow, 60), title: clean(t.title, 140), subtitle: clean(t.subtitle, 160),
      body: String(t.body ?? '').trim().slice(0, 600), footer: clean(t.footer, 80), reference: clean(t.reference, 60),
      details: (Array.isArray(t.details) ? t.details : []).slice(0, 6).map(d => ({ label: clean(d?.label, 20), value: clean(d?.value, 60) })).filter(d => d.value),
      items: (Array.isArray(t.items) ? t.items : []).slice(0, 6).map(s => clean(s, 70)).filter(Boolean),
    },
    answers: spec.answers && typeof spec.answers === 'object' ? Object.fromEntries(Object.entries(spec.answers).slice(0, 12).map(([k, v]) => [clean(k, 30), String(v ?? '').slice(0, 600)])) : {},
  }
}

const GUIDE = {
  title: `A title slide. Fields: eyebrow (a very short line above the title such as the series, date or "Welcome", ≤ 5 words, may be empty), title (the main text, keep the user's wording), subtitle (≤ 10 words, may be empty).`,
  announcement: `An announcement slide. Fields: eyebrow (e.g. "Announcement" or a 1-3 word category), title (a punchy headline, ≤ 6 words), body (the description: one sentence for "Short", up to 3 short sentences for more detail), footer (the call to action as a short button label ≤ 7 words, or empty).`,
  event: `An event slide. Fields: eyebrow (e.g. "Upcoming Event" or "For Grades 6–12", ≤ 5 words), title (the event name), details (an array of {label, value} using only what was given — labels like Date, Time, Place, Cost, Ages; values short), body (one short inviting sentence, or empty), footer (how to register as a short button label ≤ 7 words, or empty).`,
  scripture: `A Scripture slide. Fields: eyebrow (the heading if given, else empty), body (the verse text quoted exactly from the requested translation — KJV or the World English Bible (WEB); no quotation marks), reference (e.g. "Isaiah 9:6 KJV"). If the passage is long, use only the first verse or two so it fits on one slide and adjust the reference to match.`,
  info: `An information slide (giving, Wi-Fi, kids check-in…). Fields: title (≤ 5 words), items (2-5 short lines, each ≤ 7 words, taken from the information given — keep exact URLs, numbers and names).`,
}

async function draft(req, res) {
  const { kind, answers = {} } = req.body || {}
  if (!GUIDE[kind]) return res.status(400).json({ error: 'Choose a slide type.' })
  const apiKey = (process.env.ANTHROPIC_API_KEY || '').trim()
  if (!apiKey) return res.status(500).json({ error: 'AI is not configured on this server.' })
  const given = Object.entries(answers).filter(([, v]) => String(v || '').trim()).map(([k, v]) => `${k}: ${String(v).slice(0, 600)}`).join('\n')
  if (!given) return res.status(400).json({ error: 'Answer a question or two first.' })

  const client = new Anthropic({ apiKey })
  const response = await client.messages.create({
    model: 'claude-sonnet-5-5',
    max_tokens: 800,
    messages: [{
      role: 'user',
      content: `You write the text for a church presentation slide shown on a big screen during a service. Text must be short and easy to read from the back of the room. Use only facts the user gave — never invent dates, times, places, prices, links or names. Fix spelling and capitalisation; keep proper names exactly.

${GUIDE[kind]}

What the user told us:
${given}

Return ONLY a JSON object with those fields, no other text.`,
    }],
  })
  noteAI(response)
  const out = response.content.map(b => b.text || '').join('').trim()
  const json = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1))
  const text = cleanSpec({ kind, text: json }).text
  if (!text.title && !text.body) throw new Error('The slide text came back empty — try again.')
  return res.json({ text })
}

async function render(req, res) {
  const spec = cleanSpec(req.body?.spec)
  const jpg = await renderJpeg(spec, 80)
  res.setHeader('Content-Type', 'image/jpeg')
  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).send(jpg)
}

const FOLDER = 'Custom Slides'

async function save(req, res) {
  const db = userDb(req)
  const userId = req.user.id
  const spec = cleanSpec(req.body?.spec)
  const name = clean(req.body?.name, 80) || spec.text.title || spec.text.reference || 'Custom Slide'
  const churchId = req.body?.churchId || null
  const owned = churchId ? { user_id: userId, church_id: churchId } : { user_id: userId }
  const within = q => (churchId ? q.eq('church_id', churchId) : q.eq('user_id', userId))

  const jpg = await renderJpeg(spec, 90)
  const storagePath = `${userId}/content/custom/${crypto.randomUUID()}.jpg`
  const up = await db.storage.from('media').upload(storagePath, jpg, { contentType: 'image/jpeg', upsert: false })
  if (up.error) return res.status(400).json({ error: `Could not store the slide: ${up.error.message}` })
  const { data: { publicUrl } } = db.storage.from('media').getPublicUrl(storagePath)

  const metadata = { custom_slide: spec, source: 'Custom Slide' }
  let item
  if (req.body?.itemId) {
    const { data: old } = await db.from('media_items').select('*').eq('id', req.body.itemId).single()
    const { data, error } = await db.from('media_items')
      .update({ name, url: publicUrl, storage_path: storagePath, file_size: jpg.length, metadata: { ...(old?.metadata || {}), ...metadata } })
      .eq('id', req.body.itemId).select().single()
    if (error) { await db.storage.from('media').remove([storagePath]); return res.status(400).json({ error: error.message }) }
    // The old picture is kept: other sets may still show it.
    item = data
  } else {
    let folderId = null
    const found = await within(db.from('media_folders').select('id').eq('name', FOLDER).is('parent_id', null)).limit(1)
    if (!found.error) {
      folderId = found.data?.[0]?.id || null
      if (!folderId) {
        const made = await db.from('media_folders').insert({ ...owned, name: FOLDER, parent_id: null }).select('id').single()
        folderId = made.data?.id || null
      }
    }
    const { data, error } = await db.from('media_items').insert({
      ...owned, name, type: 'image', url: publicUrl, storage_path: storagePath, file_size: jpg.length,
      mime_type: 'image/jpeg', metadata, ...(folderId ? { folder_id: folderId } : {}),
    }).select().single()
    if (error) { await db.storage.from('media').remove([storagePath]); return res.status(400).json({ error: error.message }) }
    item = data
  }
  return res.json({ item })
}

export default async function handler(req, res, action) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const plan = await checkPaid(req, 'Custom Slides')
  if (!plan.ok) return res.status(plan.status).json({ error: plan.error })
  try {
    if (action === 'draft') return await draft(req, res)
    if (action === 'render') return await render(req, res)
    if (action === 'save') return await save(req, res)
    return res.status(404).json({ error: 'Not found' })
  } catch (err) {
    console.error(`custom-slide ${action} error:`, err)
    if (/credit balance/i.test(err.message || '')) return res.status(402).json({ error: 'AI features are paused — the Anthropic account behind StaffList is out of credits. Add credits in the Anthropic Console (Plans & Billing) and try again.' })
    if (err?.status === 401 || /invalid x-api-key|authentication_error/i.test(err?.message || '')) return res.status(503).json({ error: "AI features aren't available right now — StaffList's AI key needs to be renewed. Please try again later." })
    return res.status(500).json({ error: err instanceof SyntaxError ? 'The slide text came back in an unexpected format — try again.' : (err.message || 'Could not make the slide — try again.') })
  }
}
