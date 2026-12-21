const SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLAT  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const NOTE_PC = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
}
const FLAT_MAJOR_PCS = new Set([5, 10, 3, 8, 1, 6])

const CHORD_RE = /^([A-G][#b♭]?)((?:m|maj|min|dim|aug|sus|add|M|\d|\+|°|ø|-|\(|\)|#|b|♭)*)(?:\/([A-G][#b♭]?))?$/

const normNote = n => n.replace('♭', 'b')

// Bar lines and rhythm marks allowed in a chord line: | || |: :| / // % and repeat counts.
export const BAR_RE = /^(\|{1,2}:?|:?\|{1,2}|\/+|%|x\d+|\d+x)$/i
export const isBarToken = tok => BAR_RE.test(tok)
// A chord token, optionally in parentheses: "(D)" marks an optional / last-time chord.
const isChordToken = tok => CHORD_RE.test(tok) || (/^\(.+\)$/.test(tok) && CHORD_RE.test(tok.slice(1, -1)))

export function parseKey(str) {
  const m = (str || '').match(/^([A-G])([#♭b]?)\s*(Major|Minor)?/i)
  if (!m) return null
  const accidental = m[2] === '♭' ? 'b' : m[2]
  const mode = /minor/i.test(m[3] || '') ? 'Minor' : 'Major'
  return { root: m[1], accidental, mode }
}

export function formatKey(root, accidental, mode) {
  const note = accidental === 'b' ? `${root}♭` : accidental === '#' ? `${root}#` : root
  return `${note} ${mode}`
}

function tonicPc(key) {
  const k = parseKey(key)
  return k ? NOTE_PC[k.root + k.accidental] : null
}

function useFlats(key) {
  const k = parseKey(key)
  if (!k) return false
  const pc = NOTE_PC[k.root + k.accidental]
  const majorPc = k.mode === 'Minor' ? (pc + 3) % 12 : pc
  return FLAT_MAJOR_PCS.has(majorPc)
}

export function transposeKeyOptions(originalKey, mode) {
  const orig = parseKey(originalKey)
  if (!orig) return []
  const k = { ...orig, mode: mode || orig.mode }
  const origPc = tonicPc(originalKey)
  const names = k.mode === 'Minor'
    ? ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B']
    : ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
  return names
    .map((n, pc) => ({ pc, label: `${n.replace('b', '♭')} ${k.mode}` }))
    .filter(o => k.mode !== orig.mode || o.pc !== origPc)
    .map(o => o.label)
}

function transposeNote(note, semis, flats) {
  const pc = NOTE_PC[normNote(note)]
  return (flats ? FLAT : SHARP)[(pc + semis + 120) % 12]
}

export function isChordLine(line) {
  const t = line.trim()
  if (!t || t.startsWith('[')) return false
  const toks = t.split(/\s+/)
  return toks.some(isChordToken) && toks.every(tok => isChordToken(tok) || isBarToken(tok))
}

export function hasChords(chart) {
  return (chart || '').split('\n').some(isChordLine)
}

export function transposeChart(chart, fromKey, toKey) {
  const from = tonicPc(fromKey)
  const to = tonicPc(toKey)
  if (from === null || to === null || !chart) return chart || ''
  const semis = (to - from + 12) % 12
  const flats = useFlats(toKey)

  const shiftToken = tok => {
    if (isBarToken(tok)) return tok
    if (!CHORD_RE.test(tok)) return `(${shiftToken(tok.slice(1, -1))})`
    const m = tok.match(CHORD_RE)
    const root = transposeNote(m[1], semis, flats)
    const bass = m[3] ? `/${transposeNote(m[3], semis, flats)}` : ''
    return `${root}${m[2]}${bass}`
  }

  return chart.split('\n').map(line => {
    if (!isChordLine(line)) return line
    const parts = line.split(/(\s+)/)
    for (let i = 0; i < parts.length; i += 2) {
      const old = parts[i]
      if (!old) continue
      const next = shiftToken(old)
      parts[i] = next
      const diff = next.length - old.length
      const gap = parts[i + 1]
      if (gap !== undefined && diff !== 0) {
        parts[i + 1] = ' '.repeat(Math.max(1, gap.length - diff))
      }
    }
    return parts.join('')
  }).join('\n')
}

// Capo (Settings → Capo chords, for guitar players): the easy open-chord shapes that sound in
// `key` with a capo. Each option: { capo, shapeKey: 'G Major', label: 'G' }.
const CAPO_SHAPES = {
  Major: { 0: 'C', 2: 'D', 4: 'E', 7: 'G', 9: 'A' },
  Minor: { 9: 'A', 4: 'E', 2: 'D' },
}
export function capoOptions(key, max = 7) {
  const k = parseKey(key)
  const pc = tonicPc(key)
  if (!k || pc == null) return []
  const out = []
  for (let capo = 1; capo <= max; capo++) {
    const letter = CAPO_SHAPES[k.mode][(pc - capo + 12) % 12]
    if (letter) out.push({ capo, shapeKey: `${letter} ${k.mode}`, label: k.mode === 'Minor' ? `${letter}m` : letter })
  }
  return out
}
