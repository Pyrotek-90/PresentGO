// "Needs Review" for imported songs (browser-free: used by the web app and the server).
//
// A song brought in by an import (bulk upload, Import Chart, Search Lyrics) starts with
//   metadata.review = { status: 'needs_review', checks: {}, source, imported_at }
// The editor ticks each check as the leader goes through that step (they can untick it too),
// and "Mark as Ready" sets status 'ready' with who and when. Songs with no review record
// (typed in, or imported before this existed) count as ready.

export const REVIEW_CHECKS = [
  { key: 'lyrics', label: 'Chord Chart', step: 1, hint: 'Song details, key, words, chords and section labels' },
  { key: 'slides', label: 'Slides', step: 2, hint: 'Lines per slide, long lines, translation' },
  { key: 'arrangement', label: 'Arrangement', step: 3, hint: 'Section order matches how you sing it' },
  { key: 'details', label: 'Details', step: 4, hint: 'Worship leader notes' },
  { key: 'key', label: 'Keys & Filters', step: 4, hint: 'Other keys, preferred key, themes, occasion, language' },
]

export const needsReview = song => song?.metadata?.review?.status === 'needs_review'

export function newReview(source) {
  return { status: 'needs_review', checks: {}, source: source || 'import', imported_at: new Date().toISOString() }
}

const CHORD = /(^|\s)[A-G](#|b)?(m|maj|min|dim|aug|sus|add)?\d*(\/[A-G](#|b)?)?(?=\s|$)/

// Likely problems per check, so the review is quicker. Each entry is a short sentence.
export function reviewHints({ raw_lyrics = '', slides = [], artist = '', ccli_number = '', metadata = {} } = {}) {
  const hints = { lyrics: [], slides: [], arrangement: [], key: [], details: [] }
  const lyrics = raw_lyrics || ''
  if (lyrics.trim() && !/^\s*\[[^\]]+\]\s*$/m.test(lyrics)) hints.lyrics.push('No [Section] labels yet')
  const long = (slides || []).reduce((n, s) => n + (s.lines || []).filter(l => (l || '').length > 60).length, 0)
  if (long) hints.slides.push(`${long} line${long === 1 ? '' : 's'} may be too long to fit on a slide`)
  const chart = metadata.chord_chart || ''
  if (!chart.split('\n').some(l => CHORD.test(l))) hints.lyrics.push('No chords yet')
  if (!metadata.key) hints.lyrics.push('No key set')
  if (!String(metadata.bpm || '').trim()) hints.lyrics.push('No tempo (BPM)')
  if (!String(artist || '').trim()) hints.lyrics.push('No artist')
  if (!String(ccli_number || '').trim()) hints.lyrics.push('No CCLI number')
  const lang = metadata.language || ''
  if (lang && lang !== 'English' && !(metadata.translations || []).some(t => t.text?.trim())) hints.slides.push(`${lang} song with no translation`)
  return hints
}
