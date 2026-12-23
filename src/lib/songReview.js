// "Needs Review" for imported songs (browser-free: used by the web app and the server).
//
// A song brought in by an import (bulk upload, Import Chart, Search Lyrics) starts with
//   metadata.review = { status: 'needs_review', checks: {}, source, imported_at }
// The editor ticks each check as the leader goes through that step (they can untick it too),
// and "Mark as Ready" sets status 'ready' with who and when. Songs with no review record
// (typed in, or imported before this existed) count as ready.

export const REVIEW_CHECKS = [
  { key: 'lyrics', label: 'Lyrics', step: 1, hint: 'Words are right and sections are labeled' },
  { key: 'slides', label: 'Slides', step: 2, hint: 'Lines per slide look right' },
  { key: 'arrangement', label: 'Arrangement', step: 3, hint: 'Section order matches how you sing it' },
  { key: 'chords', label: 'Chords', step: 4, hint: 'Chords line up and are right' },
  { key: 'details', label: 'Details', step: 5, hint: 'Artist, CCLI, YouTube link' },
  { key: 'key', label: 'Key, Tempo & Filters', step: 5, hint: 'Key, BPM, other keys, themes, occasion, language' },
]

export const needsReview = song => song?.metadata?.review?.status === 'needs_review'

export function newReview(source) {
  return { status: 'needs_review', checks: {}, source: source || 'import', imported_at: new Date().toISOString() }
}

const CHORD = /(^|\s)[A-G](#|b)?(m|maj|min|dim|aug|sus|add)?\d*(\/[A-G](#|b)?)?(?=\s|$)/

// Likely problems per check, so the review is quicker. Each entry is a short sentence.
export function reviewHints({ raw_lyrics = '', slides = [], artist = '', ccli_number = '', metadata = {} } = {}) {
  const hints = { lyrics: [], slides: [], arrangement: [], chords: [], key: [], details: [] }
  const lyrics = raw_lyrics || ''
  if (lyrics.trim() && !/^\s*\[[^\]]+\]\s*$/m.test(lyrics)) hints.lyrics.push('No [Section] labels yet')
  const long = (slides || []).reduce((n, s) => n + (s.lines || []).filter(l => (l || '').length > 60).length, 0)
  if (long) hints.slides.push(`${long} line${long === 1 ? '' : 's'} may be too long to fit on a slide`)
  const chart = metadata.chord_chart || ''
  if (!chart.split('\n').some(l => CHORD.test(l))) hints.chords.push('No chords yet')
  if (!metadata.key) hints.key.push('No key set')
  if (!String(metadata.bpm || '').trim()) hints.key.push('No tempo (BPM)')
  if (!String(artist || '').trim()) hints.details.push('No artist')
  if (!String(ccli_number || '').trim()) hints.details.push('No CCLI number')
  const lang = metadata.language || ''
  if (lang && lang !== 'English' && !(metadata.translations || []).some(t => t.text?.trim())) hints.key.push(`${lang} song with no translation`)
  return hints
}
