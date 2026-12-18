// Long lyric lines on slides.
//
// A slide never wraps a line, so one long line made the whole slide's text small. A long line is
// now shown on the slide as two rows. Only the slide changes: the lyrics (Step 1) and the chord
// chart keep the line as it is, and it still counts as one line for "lines per slide".
//
// Where a line splits:
//   • automatically — at a comma, period, semicolon or dash near the middle, otherwise between
//     the words that make the two rows the most even;
//   • or where the user chose in Step 2 (tap a gap between words), or not at all ("keep on one line").
//
// Stored on the song: metadata.line_breaks = { "<line key>": <words before the split> | 'none' }
// and metadata.auto_line_breaks (false turns automatic splitting off for the song). Browser-free:
// the server builds slides with it too (api/_handlers/set-slides.js), so the TV, the apps, the
// remote and the Stage screen all split the same way.

import { stripRepeat } from './repeat.js'

export const LONG_LINE = 30          // characters; shorter lines always stay on one row
const MIN_WORDS = 4
const JOIN = new Set(['and', 'but', 'or', 'nor', 'for', 'so', 'yet', 'to', 'in', 'on', 'with', 'that', 'who', 'when', 'where', 'while', 'till', 'until', 'as', 'from', 'through', 'like', 'because', 'if'])

export const lineKey = line => stripRepeat(String(line || '')).replace(/\s+/g, ' ').trim().toLowerCase()
const wordsOf = line => String(line || '').trim().split(/\s+/).filter(Boolean)

export function isLong(line) {
  const text = stripRepeat(String(line || '')).trim()
  return text.length > LONG_LINE && wordsOf(text).length >= MIN_WORDS
}

// Words before the automatic split, or null to keep the line whole.
export function autoBreakAt(line) {
  if (!isLong(line)) return null
  const words = wordsOf(stripRepeat(line))
  const total = words.join(' ').length
  let best = null
  let bestPunct = null
  let bestJoin = null
  for (let k = 1; k < words.length; k++) {
    const left = words.slice(0, k).join(' ').length
    const right = total - left - 1
    const longest = Math.max(left, right)
    if (best === null || longest < best.longest) best = { k, longest }
    const ratio = left / total
    const punct = /[,.;:!?)\]]$/.test(words[k - 1]) || /^[-–—]$/.test(words[k])
    const off = Math.abs(ratio - 0.5)
    if (ratio < 0.3 || ratio > 0.7) continue
    if (punct) { if (bestPunct === null || off < bestPunct.off) bestPunct = { k, off } }
    // Next best: before a joining word ("… your voice / and sing …"), where a phrase usually starts.
    else if (JOIN.has(words[k].toLowerCase().replace(/[^a-z']/g, ''))) {
      if (bestJoin === null || off < bestJoin.off) bestJoin = { k, off }
    }
  }
  return (bestPunct || bestJoin || best)?.k ?? null
}

// How a line splits: { at: words before the split | null, source: 'auto' | 'manual' | 'none' | null }
export function breakFor(line, breaks = {}, auto = true) {
  const chosen = breaks?.[lineKey(line)]
  if (chosen === 'none') return { at: null, source: 'none' }
  const words = wordsOf(line)
  if (Number.isInteger(chosen) && chosen > 0 && chosen < words.length) return { at: chosen, source: 'manual' }
  if (!auto) return { at: null, source: null }
  const at = autoBreakAt(line)
  return { at, source: at ? 'auto' : null }
}

// The rows a line shows as on a slide: [line] or [first part, second part].
export function splitRows(line, breaks, auto = true) {
  const { at } = breakFor(line, breaks, auto)
  if (!at) return [line]
  const words = wordsOf(line)
  return [words.slice(0, at).join(' '), words.slice(at).join(' ')]
}

// A slide with its long lines split into rows. A translation line ("subs") stays with its lyric
// line, under the second row.
export function splitSlide(slide, breaks, auto = true) {
  if (!slide?.lines?.length) return slide
  const lines = []
  const subs = []
  let changed = false
  slide.lines.forEach((line, i) => {
    const rows = splitRows(line, breaks, auto)
    if (rows.length > 1) changed = true
    rows.forEach((r, j) => { lines.push(r); subs.push(j === rows.length - 1 ? (slide.subs?.[i] ?? null) : null) })
  })
  if (!changed) return slide
  return { ...slide, lines, ...(slide.subs ? { subs } : {}) }
}

export const songBreaks = metadata => ({
  breaks: metadata?.line_breaks || {},
  auto: metadata?.auto_line_breaks !== false,
})

// A rough text size for a slide on a 1080p screen (pixels), to warn about small text in Step 2.
export function slideTextSize(rows, subRows = 0) {
  if (!rows.length) return null
  const longest = Math.max(...rows.map(r => r.length), 1)
  const byWidth = 1700 / (0.55 * longest)
  const byHeight = 860 / (rows.length * 1.3 + subRows * 0.75)
  return Math.round(Math.min(byWidth, byHeight, 120))
}
export const SMALL_TEXT = 60
