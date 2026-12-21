import { splitSlide, songBreaks } from './lineBreaks.js'
import { translationForSlides, slideTranslationText } from './translationLines.js'
import { arrangedSlides } from './arrangement.js'
import { stripRepeat } from './repeat.js'
/**
 * Parses raw lyric text into structured slides.
 * - Detects section labels: [Verse 1], [Chorus], Chorus:, etc.
 * - Filters out Tag / Echo / Instrumental sections (not for display)
 * - Deduplicates repeated sections with identical content (e.g. repeated Chorus)
 * - Strips common metadata lines that lyrics APIs prepend (author, contributor counts)
 * - Label appears only on the FIRST slide of each section; subsequent slides carry
 *   sectionLabel for reference but label: null so they don't repeat the heading.
 */

// Section types that are performance cues — not lyric content to display
const SKIP_SECTION = /^(tag|echo|instrumental|interlude|ad.?lib|spoken|background|vamp|repeat|outro vocal)/i

// Patterns that identify a section header line
const SECTION_HEADER = /^\[.+\]$|^(verse|chorus|bridge|pre-?chorus|tag|echo|outro|intro|hook|refrain|coda)\s*\d*:?$/i

// Metadata lines that lyrics APIs sometimes prepend — strip these
const META_LINE = /^(writer|author|written by|music by|lyrics by|artist|paroles|composers?|publisher|\d+\s*contributors?)[^\n]*/i

function stripMetadata(raw) {
  return raw
    .split('\n')
    .filter(line => !META_LINE.test(line.trim()))
    .join('\n')
    .trim()
}

export function formatLyrics(rawLyrics, linesPerSlide = 2) {
  if (!rawLyrics || !rawLyrics.trim()) return []

  const cleaned = stripMetadata(rawLyrics)
  const rawSections = cleaned.split(/\n\s*\n/)
  const slides = []

  // Content fingerprints for deduplication across sections
  const seen = new Set()

  for (const section of rawSections) {
    const lines = section.split('\n').map(l => l.trim()).filter(Boolean)
    if (!lines.length) continue

    // Detect section label on first line
    let label = null
    let contentLines = lines

    if (SECTION_HEADER.test(lines[0])) {
      label = lines[0].replace(/[\[\]]/g, '').trim()
      contentLines = lines.slice(1)
    }

    // Skip tag / echo / instrumental sections entirely
    if (label && SKIP_SECTION.test(label)) continue

    // Skip sections with no displayable content
    if (!contentLines.length) continue

    // Deduplicate: skip if this exact content was already added
    // (handles songs where Chorus appears verbatim 3× in the raw text)
    const fingerprint = contentLines.join('\n').toLowerCase().replace(/\s+/g, ' ').trim()
    if (seen.has(fingerprint)) continue
    seen.add(fingerprint)

    // Chunk content into slides of linesPerSlide lines each
    for (let i = 0; i < contentLines.length; i += linesPerSlide) {
      const chunk = contentLines.slice(i, i + linesPerSlide)
      if (!chunk.length) continue
      slides.push({
        lines: chunk,
        // Label only on the first slide of this section — subsequent slides
        // belong to the same section but don't repeat the heading
        label: i === 0 ? (label || null) : null,
        // sectionLabel is always set so Controller can reference the section
        sectionLabel: label || null,
      })
    }
  }

  return slides
}

/**
 * Builds a flat array of all slides across all items in a set,
 * with metadata about which item each slide belongs to.
 */
export function buildPresentationSlides(setItems, songs) {
  const all = []

  for (const item of setItems) {
    if (item.type === 'welcome') {
      all.push({
        type: 'welcome',
        itemId: item.id,
        itemTitle: item.content.title || 'Welcome',
        title: item.content.title || 'Welcome',
        subtitle: item.content.subtitle || '',
        style: item.content.style || null,
        lines: [item.content.title, item.content.subtitle].filter(Boolean),
        label: null,
        sectionLabel: null,
      })
    } else if (item.type === 'song') {
      const song = songs.find(s => s.id === item.content.song_id)
      if (!song) continue
      const slides = (song.slides?.length ? arrangedSlides(song, item.content?.arrangement) : null)
        || formatLyrics(song.raw_lyrics, song.lines_per_slide || 2)
      const subs = translationForSlides(slides, slideTranslationText(song.metadata), song.raw_lyrics)
      const { breaks, auto } = songBreaks(song.metadata)
      // Every song opens with a title slide: its name and artist.
      all.push({
        type: 'welcome',
        songTitle: true,
        itemId: item.id,
        itemTitle: song.title,
        title: song.title,
        subtitle: song.artist || '',
        style: null,
        lines: [song.title, song.artist].filter(Boolean),
        label: null,
        sectionLabel: null,
      })
      slides.forEach((slide, si) => {
        all.push(splitSlide({
          type: 'song',
          itemId: item.id,
          itemTitle: song.title,
          lines: slide.lines.map(stripRepeat),   // "-2X" repeat marks are for the band, not the screen
          ...(subs[si]?.some(Boolean) ? { subs: subs[si] } : {}),
          label: slide.label,
          sectionLabel: slide.sectionLabel || slide.label || null,
        }, breaks, auto))   // long lines show as two rows (lineBreaks.js)
      })
    } else if (item.type === 'announcement') {
      for (const slide of (item.content.slides || [])) {
        all.push({
          type: 'announcement',
          itemId: item.id,
          itemTitle: item.content.title || 'Announcement',
          lines: slide.lines,
          label: null,
          sectionLabel: null,
        })
      }
    } else if (item.type === 'blank') {
      all.push({
        type: 'blank',
        itemId: item.id,
        itemTitle: 'Blank',
        lines: [],
        label: null,
        sectionLabel: null,
      })
    } else if (item.type === 'media' && item.content?.images?.length) {
      // Several library files grouped in one item: each file's first slide is a section (its file name),
      // so the presenter can jump between files.
      const imgs = item.content.images
      const name = item.content?.media_name || 'Presentation'
      const starts = new Map((item.content.files || []).map(f => [f.start, f.name]))
      if (!starts.size) starts.set(0, name)
      imgs.forEach((img, i) => all.push({
        type: 'media',
        itemId: item.id,
        itemTitle: name,
        image: img.url,
        lines: [],
        label: starts.get(i) || null,
        sectionLabel: starts.get(i) || null,
      }))
    } else if (item.type === 'media') {
      all.push({
        type: 'media',
        itemId: item.id,
        itemTitle: item.content?.media_name || 'Media',
        lines: [item.content?.media_name || 'Media file'],
        label: item.content?.media_category || 'Content',
        sectionLabel: item.content?.media_category || null,
      })
    }
  }

  return all
}
