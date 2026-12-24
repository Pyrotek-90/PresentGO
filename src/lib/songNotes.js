// A song's notes, saved in songs.metadata:
//   leader_note — the Worship Leader Note: { summary, reflection, verses: [{ reference, text }] }
//                 (written by AI from the song's details, then editable)
//   band_note   — plain text for the band: shown to everyone who views the song.

// The song's Worship Leader Note, or null. Older songs kept free-text "leader_notes"; those
// read as the note's reflection.
export function leaderNoteOf(meta) {
  const n = meta?.leader_note
  if (n && (n.summary?.trim() || n.reflection?.trim() || n.verses?.length)) {
    return { summary: n.summary || '', reflection: n.reflection || '', verses: Array.isArray(n.verses) ? n.verses.filter(v => v?.reference || v?.text) : [] }
  }
  if (meta?.leader_notes?.trim()) return { summary: '', reflection: meta.leader_notes.trim(), verses: [] }
  return null
}

export const bandNoteOf = meta => (meta?.band_note || '').trim()

// Verses as editable text, one per line: "John 3:16 — For God so loved…"
export const versesToText = verses => (verses || []).map(v => [v.reference, v.text].filter(Boolean).join(' — ')).join('\n')
export const textToVerses = text => text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
  const m = l.match(/^(.+?)\s+[—–-]\s+(.+)$/)
  return m ? { reference: m[1].trim(), text: m[2].trim().replace(/^[“"]|[”"]$/g, '') } : { reference: l, text: '' }
})
