// A set as a one-page service sheet (Set Details → Export): the set's name, date, time and place,
// its extra times (rehearsal…), the order of service with each song's key, lead and band note, and
// who's serving. Built as one HTML page that the server turns into a PDF or a JPEG with headless
// Chrome (api/_handlers/export-set.js). Pure functions, no DOM.

import { fontsFor } from './songbook.js'
import { CREST_D, CREST_W, CREST_H } from '../components/crestPath.js'

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const shortKey = k => String(k || '').replace(' Major', '').replace(' Minor', 'm')

// "Sunday, January 4, 2027"
export function longDate(iso) {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
// "10:00 AM"
export function clock(t) {
  if (!t) return ''
  const [h, mi] = t.split(':').map(Number)
  return `${((h + 11) % 12) + 1}:${String(mi || 0).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
function endClock(t, minutes) {
  if (!t || !minutes) return ''
  const [h, mi] = t.split(':').map(Number)
  const total = (h * 60 + (mi || 0) + Number(minutes)) % (24 * 60)
  return clock(`${Math.floor(total / 60)}:${total % 60}`)
}
const shortDate = iso => {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

// Section labels shortened for the arrangement line: Verse 1 → V1, Chorus → C, Bridge → B…
const abbrev = label => {
  const m = String(label || '').trim().match(/^(verse|chorus|pre-?chorus|bridge|intro|outro|tag|interlude|instrumental|ending|refrain|vamp|turnaround)\s*(\d*)$/i)
  if (!m) return label
  const k = m[1].toLowerCase().replace('-', '')
  const short = { verse: 'V', chorus: 'C', prechorus: 'PC', bridge: 'B', intro: 'Intro', outro: 'Outro', tag: 'Tag', interlude: 'Int', instrumental: 'Inst', ending: 'End', refrain: 'R', vamp: 'Vamp', turnaround: 'TA' }[k]
  return `${short}${m[2] || ''}`
}

const TYPE_LABEL = { welcome: 'Welcome', announcement: 'Announcements', media: 'Slides', blank: 'Blank slide' }

// rows: set_items in order (notes and blanks are left out), with `song` attached to song items.
export function buildSetSheetHtml({ team, org, set, rows, roster = [], options = {}, generatedOn }) {
  const showTeam = options.team !== false && roster.length > 0
  const showBand = options.band !== false
  const items = rows.filter(r => r.type !== 'note' && r.type !== 'blank')

  let n = 0
  const body = items.map(r => {
    const c = r.content || {}
    if (r.type === 'song') {
      n += 1
      const s = r.song || {}
      const m = s.metadata || {}
      const key = shortKey(c.key || m.key || m.original_key)
      const arr = (c.arrangement?.length ? c.arrangement : m.song_order || []).map(abbrev).filter(Boolean)
      const band = showBand ? String(m.band_note || '').trim() : ''
      return `<tr class="song">
        <td class="no">${n}</td>
        <td class="item"><div class="t">${esc(c.song_title || s.title || 'Song')}</div>
          ${(c.song_artist || s.artist) ? `<div class="a">${esc(c.song_artist || s.artist)}</div>` : ''}
          ${arr.length ? `<div class="arr">${esc(arr.join(' · '))}</div>` : ''}</td>
        <td class="key">${key ? `<span class="pill">${esc(key)}</span>` : ''}${m.bpm ? `<div class="bpm">${esc(m.bpm)} bpm</div>` : ''}</td>
        <td class="lead">${esc(c.lead?.name || '')}</td>
        ${showBand ? `<td class="band">${esc(band)}</td>` : ''}
      </tr>`
    }
    const title = c.title || c.media_name || c.custom_slide?.title || TYPE_LABEL[r.type] || 'Item'
    return `<tr class="other">
      <td class="no"></td>
      <td class="item" colspan="${showBand ? 4 : 3}"><span class="tag">${esc(TYPE_LABEL[r.type] || 'Item')}</span> ${title !== TYPE_LABEL[r.type] ? esc(title) : ''}</td>
    </tr>`
  }).join('')

  const dateLine = longDate(set.service_date)
  const timeLine = set.service_time ? `${clock(set.service_time)}${set.duration_min ? ` – ${endClock(set.service_time, set.duration_min)}` : ''}` : ''
  const teamLine = [org, team].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ')
  const where = [set.venue_name, set.location_address].filter(Boolean).join(' · ')
  const extra = (set.extra_times || []).filter(t => t.date).map(t =>
    `<span class="chip"><b>${esc(t.label || 'Rehearsal')}</b> ${esc(shortDate(t.date))}${t.time ? ` · ${esc(clock(t.time))}` : ''}</span>`).join('')

  const teamHtml = showTeam ? `<section class="team"><h2>Team</h2><div class="grid">${roster.map(p =>
    `<div class="person"><span class="name">${esc(p.name)}</span><span class="pos">${esc(p.positions.join(', '))}${p.status && p.status !== 'accepted' ? ` <i>(${esc(p.status === 'declined' ? 'declined' : 'not confirmed')})</i>` : ''}</span></div>`).join('')}</div></section>` : ''

  const families = fontsFor([set.name, ...items.map(r => `${r.content?.song_title || ''} ${r.content?.song_artist || ''} ${r.song?.metadata?.band_note || ''}`), ...roster.map(p => p.name)].join(' '))
  const fontUrl = `https://fonts.googleapis.com/css2?${families.map(f => `family=${f.replace(/ /g, '+')}:wght@400;500;600;700;800`).join('&')}&family=Grenze+Gotisch:wght@800&family=Cormorant+SC:wght@700&display=block`
  const stack = families.map(f => `'${f}'`).join(', ')

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(set.name)}</title>
<link rel="stylesheet" href="${fontUrl}">
<style>
  @page { size: Letter; margin: 0; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; font-family: ${stack}, sans-serif; color: #111827; font-size: 10.5pt; background: #fff; }
  .sheet { width: 8.5in; min-height: 11in; padding: 0.55in 0.6in 0.5in; display: flex; flex-direction: column; }
  header.top { border-radius: 14px; background: linear-gradient(135deg, #0b3b47, #0e7490); color: #fff; padding: 0.16in 0.32in; display: flex; align-items: center; gap: 0.3in; }
  .titles { flex: 1; min-width: 0; }
  h1 { margin: 0 0 3px; font-size: 24pt; line-height: 1.05; font-weight: 800; letter-spacing: -.01em; }
  .mark { display: inline-flex; align-items: center; font-size: 22pt; color: #fff; flex-shrink: 0; }
  .mark svg { height: 1.72em; width: auto; margin-right: -0.02em; }
  .mark .wm { position: relative; display: inline-block; }
  .mark .name { display: block; font-family: 'Grenze Gotisch', serif; font-weight: 800; line-height: .8; }
  .mark .tagline { position: absolute; left: 0; right: 0; top: 100%; margin-top: .18em; display: flex; justify-content: space-between; font-family: 'Cormorant SC', serif; font-weight: 700; font-size: .25em; line-height: 1; opacity: .82; padding: 0 .1em; }
  .when { font-size: 12.5pt; font-weight: 600; color: #cffafe; }
  .info { margin-top: 14px; display: grid; gap: 6px; font-size: 10pt; color: #374151; }
  .info .row { display: flex; gap: 12px; align-items: baseline; }
  .info .lbl { width: 0.55in; flex-shrink: 0; font-size: 7.5pt; font-weight: 700; letter-spacing: .12em; text-transform: uppercase; color: #0e7490; }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { font-size: 8.5pt; background: #ecfeff; border: 1px solid #a5f3fc; color: #0b3b47; border-radius: 999px; padding: 2px 9px; }
  h2 { font-size: 9pt; letter-spacing: .14em; text-transform: uppercase; color: #0e7490; margin: 0.26in 0 8px; }
  table { width: 100%; border-collapse: collapse; }
  thead th { text-align: left; font-size: 7.5pt; letter-spacing: .1em; text-transform: uppercase; color: #6b7280; font-weight: 700; padding: 0 8px 6px; border-bottom: 2px solid #e5e7eb; }
  td { padding: 9px 8px; border-bottom: 1px solid #eef0f3; vertical-align: top; }
  tr.song td.no { width: 0.32in; font-weight: 800; color: #0e7490; font-size: 12pt; }
  td.item .t { font-weight: 700; font-size: 11.5pt; }
  td.item .a { color: #6b7280; font-size: 9pt; margin-top: 1px; }
  td.item .arr { color: #374151; font-size: 8.5pt; margin-top: 4px; letter-spacing: .02em; }
  td.key { width: 0.75in; }
  .pill { display: inline-block; min-width: 0.38in; text-align: center; font-weight: 800; font-size: 10pt; color: #0e7490; background: #ecfeff; border: 1px solid #a5f3fc; border-radius: 6px; padding: 2px 6px; }
  .bpm { color: #9ca3af; font-size: 7.5pt; margin-top: 3px; }
  td.lead { width: 1.2in; font-size: 9.5pt; }
  td.band { width: 2.1in; font-size: 8.5pt; color: #374151; white-space: pre-line; }
  tr.other td { padding: 6px 8px; color: #6b7280; font-size: 9pt; background: #fafafa; }
  .tag { display: inline-block; font-size: 7pt; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; color: #6b7280; border: 1px solid #d1d5db; border-radius: 4px; padding: 1px 5px; margin-right: 6px; }
  .team .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 24px; }
  .person { display: flex; justify-content: space-between; gap: 10px; border-bottom: 1px dotted #e5e7eb; padding: 4px 0; font-size: 9.5pt; }
  .person .name { font-weight: 600; }
  .person .pos { color: #6b7280; text-align: right; }
  .person i { color: #b45309; font-style: normal; }
  footer { margin-top: auto; padding-top: 0.25in; display: flex; justify-content: space-between; color: #9ca3af; font-size: 7.5pt; }
  .empty { color: #9ca3af; padding: 14px 0; }
</style></head><body><div class="sheet">
  <header class="top">
    <div class="titles">
      <h1>${esc(set.name || 'Set')}</h1>
      ${dateLine ? `<div class="when">${esc(dateLine)}</div>` : ''}
    </div>
    <div class="mark" aria-label="StaffList">
      <svg viewBox="0 0 ${CREST_W} ${CREST_H}" xmlns="http://www.w3.org/2000/svg"><path fill="#fff" fill-rule="evenodd" d="${CREST_D}"/></svg>
      <span class="wm"><span class="name">taffList</span><span class="tagline"><span>To</span><span>the</span><span>Chief</span><span>Musician</span></span></span>
    </div>
  </header>
  ${teamLine || timeLine || where || extra ? `<div class="info">
    ${teamLine ? `<div class="row"><span class="lbl">Team</span><span>${esc(teamLine)}</span></div>` : ''}
    ${timeLine ? `<div class="row"><span class="lbl">Time</span><span>${esc(timeLine)}</span></div>` : ''}
    ${where ? `<div class="row"><span class="lbl">Place</span><span>${esc(where)}</span></div>` : ''}
    ${extra ? `<div class="row"><span class="lbl">Also</span><span class="chips">${extra}</span></div>` : ''}
  </div>` : ''}
  <h2>Order of Service</h2>
  ${items.length ? `<table><thead><tr><th></th><th>Item</th><th>Key</th><th>Lead</th>${showBand ? '<th>Band note</th>' : ''}</tr></thead><tbody>${body}</tbody></table>`
    : '<p class="empty">No items in this set yet.</p>'}
  ${teamHtml}
  <footer><span>${esc(generatedOn)}</span><span>Prepared with StaffList · stafflist.app</span></footer>
</div></body></html>`
}
