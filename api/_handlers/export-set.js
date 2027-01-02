import { buildSetSheetHtml } from '../../src/lib/setSheet.js'

// Set Details → Export: the set as a formatted service sheet, as a PDF or a JPEG. Reads the set
// with the caller's own login, so the database's rules decide what they can see (anyone who can
// open the set), then renders the sheet with headless Chrome.
//   POST { set_id, format: 'pdf' | 'jpeg', team?: bool, band?: bool }  (Authorization: Bearer …)

async function rest(path, auth) {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
  const anon = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
  return fetch(`${url}/rest/v1/${path}`, { headers: { apikey: anon, Authorization: auth }, signal: AbortSignal.timeout(15000) })
}
const rows = async (path, auth) => { const r = await rest(path, auth); return r.ok ? r.json() : [] }

async function launch() {
  const puppeteer = (await import('puppeteer-core')).default
  if (process.env.CHROME_PATH) return puppeteer.launch({ executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'], headless: true })
  const chromium = (await import('@sparticuz/chromium')).default
  return puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true })
}

const UUID = /^[0-9a-f-]{36}$/i

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const auth = req.headers.authorization || ''
  if (!/^Bearer\s+\S+/.test(auth)) return res.status(401).json({ error: 'Please sign in again to export.' })
  const { set_id: setId, format = 'pdf' } = req.body || {}
  if (!UUID.test(setId || '')) return res.status(400).json({ error: 'Unknown set.' })
  const jpeg = format === 'jpeg' || format === 'jpg'

  const r = await rest(`sets?id=eq.${setId}&select=*`, auth)
  if (r.status === 401) return res.status(401).json({ error: 'Please sign in again to export.' })
  const set = r.ok ? (await r.json())[0] : null
  if (!set) return res.status(404).json({ error: "That set wasn't found, or you can't open it." })

  const [items, church] = await Promise.all([
    rows(`set_items?set_id=eq.${setId}&select=type,content,position&order=position.asc`, auth),
    set.church_id ? rows(`churches?id=eq.${set.church_id}&select=name,details`, auth).then(x => x[0]) : null,
  ])
  const songIds = [...new Set(items.filter(i => i.type === 'song' && UUID.test(i.content?.song_id || '')).map(i => i.content.song_id))]
  const songs = songIds.length ? await rows(`songs?id=in.(${songIds.join(',')})&select=id,title,artist,metadata`, auth) : []
  const songBy = Object.fromEntries(songs.map(s => [s.id, s]))

  // Who's serving: quietly empty if the caller can't read the roster.
  let roster = []
  const assignments = await rows(`set_assignments?set_id=eq.${setId}&select=member_id,position_id,status`, auth)
  if (assignments.length) {
    const memberIds = [...new Set(assignments.map(a => a.member_id).filter(Boolean))]
    const posIds = [...new Set(assignments.map(a => a.position_id).filter(Boolean))]
    const [members, positions] = await Promise.all([
      rows(`team_members?id=in.(${memberIds.join(',')})&select=id,name`, auth),
      posIds.length ? rows(`positions?id=in.(${posIds.join(',')})&select=id,name`, auth) : [],
    ])
    const mBy = Object.fromEntries(members.map(m => [m.id, m])), pBy = Object.fromEntries(positions.map(p => [p.id, p]))
    const by = {}
    for (const a of assignments) {
      const m = mBy[a.member_id]
      if (!m || a.status === 'declined') continue
      const p = by[m.id] || (by[m.id] = { name: m.name, positions: [], status: a.status })
      const pos = pBy[a.position_id]?.name
      if (pos && !p.positions.includes(pos)) p.positions.push(pos)
      if (a.status === 'accepted') p.status = 'accepted'
    }
    roster = Object.values(by).sort((a, b) => (a.positions[0] || 'zz').localeCompare(b.positions[0] || 'zz') || a.name.localeCompare(b.name))
  }

  const generatedOn = `Exported ${new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: set.time_zone || 'America/Chicago' })}`
  const html = buildSetSheetHtml({
    team: church?.name || '', org: church?.details?.church_name || '', set,
    rows: items.map(i => (i.type === 'song' ? { ...i, song: songBy[i.content?.song_id] } : i)),
    roster, options: { team: req.body?.team !== false, band: req.body?.band !== false }, generatedOn,
  })

  let browser
  try {
    browser = await launch()
    const page = await browser.newPage()
    await page.setViewport({ width: 816, height: 1056, deviceScaleFactor: jpeg ? 2 : 1 })
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 30000 }).catch(() => {})
    await page.evaluate(() => document.fonts?.ready).catch(() => {})
    const base = `${(set.name || 'Set').replace(/[^\w\s-]+/g, '').trim() || 'Set'}${set.service_date ? ` ${set.service_date}` : ''}`
    res.setHeader('Cache-Control', 'no-store')
    if (jpeg) {
      const img = await page.screenshot({ type: 'jpeg', quality: 90, fullPage: true })
      res.setHeader('Content-Type', 'image/jpeg')
      res.setHeader('Content-Disposition', `attachment; filename="${base}.jpg"`)
      return res.status(200).send(Buffer.from(img))
    }
    const pdf = await page.pdf({ format: 'Letter', printBackground: true, preferCSSPageSize: true })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="${base}.pdf"`)
    return res.status(200).send(Buffer.from(pdf))
  } catch (err) {
    console.error('export-set', err)
    return res.status(500).json({ error: 'Could not build the file. Please try again.' })
  } finally {
    await browser?.close().catch(() => {})
  }
}
