// Custom Slides (Pro): a designed 1920×1080 slide built from a few answers. The AI writes the
// wording (api/_handlers/custom-slide.js); this file draws it. The same code draws the live
// previews in the browser (HTML canvas) and the saved picture on the server (@napi-rs/canvas),
// so what you see in the popup is what goes to the Content Library and the screen.
//
// spec = {
//   kind: 'title' | 'announcement' | 'event' | 'scripture' | 'info',
//   style: 'modern' | 'classic' | 'bold' | 'minimal',
//   background: { type: 'preset', id } | { type: 'image', url },
//   text: { eyebrow, title, subtitle, body, details: [{ label, value }], items: [], reference, footer },
// }

export const W = 1920
export const H = 1080

export const KINDS = [
  { id: 'title', label: 'Title', hint: 'A service, series or sermon title' },
  { id: 'announcement', label: 'Announcement', hint: 'News for the church' },
  { id: 'event', label: 'Event', hint: 'Date, time and place' },
  { id: 'scripture', label: 'Scripture', hint: 'A verse on screen' },
  { id: 'info', label: 'Info', hint: 'Giving, Wi-Fi, kids check-in…' },
]

export const STYLES = [
  { id: 'modern', label: 'Modern' },
  { id: 'classic', label: 'Classic' },
  { id: 'bold', label: 'Bold' },
  { id: 'minimal', label: 'Minimal' },
]

// Built-in backgrounds, drawn here (no image files). `light` ones get dark text.
export const BACKGROUNDS = [
  { id: 'midnight', label: 'Midnight', stops: ['#0b1220', '#123d5a'], glow: 'rgba(34,211,238,0.28)', accent: '#5eead4' },
  { id: 'rays', label: 'Light Rays', stops: ['#060b1d', '#1e2a5a'], rays: true, glow: 'rgba(255,236,190,0.22)', accent: '#fcd34d' },
  { id: 'dawn', label: 'Dawn', stops: ['#2b1055', '#c2603f'], glow: 'rgba(253,186,116,0.30)', accent: '#fdba74' },
  { id: 'ocean', label: 'Ocean', stops: ['#0b3a66', '#0e8fa1'], glow: 'rgba(165,243,252,0.25)', accent: '#a5f3fc' },
  { id: 'forest', label: 'Forest', stops: ['#0a231d', '#1f6f5c'], glow: 'rgba(167,243,208,0.22)', accent: '#a7f3d0' },
  { id: 'charcoal', label: 'Charcoal', stops: ['#0e0e10', '#2b2b30'], glow: 'rgba(255,255,255,0.08)', accent: '#e5e7eb' },
  { id: 'linen', label: 'Linen', stops: ['#f6f1e8', '#e6dac6'], glow: 'rgba(255,255,255,0.6)', accent: '#9a3412', light: true },
]

export const FONT_FILES = [
  { family: 'SLInter', file: 'Inter_400Regular.ttf', weight: '400', style: 'normal' },
  { family: 'SLInter', file: 'Inter_600SemiBold.ttf', weight: '600', style: 'normal' },
  { family: 'SLInter', file: 'Inter_800ExtraBold.ttf', weight: '800', style: 'normal' },
  { family: 'SLPlayfair', file: 'PlayfairDisplay_700Bold.ttf', weight: '700', style: 'normal' },
  { family: 'SLPlayfair', file: 'PlayfairDisplay_400Regular_Italic.ttf', weight: '400', style: 'italic' },
  { family: 'SLMontserrat', file: 'Montserrat_500Medium.ttf', weight: '500', style: 'normal' },
  { family: 'SLMontserrat', file: 'Montserrat_800ExtraBold.ttf', weight: '800', style: 'normal' },
]

const TYPE = {
  modern:  { title: ['800', 'SLInter'], body: ['400', 'SLInter'], label: ['600', 'SLInter'], align: 'left', titleMax: 150 },
  classic: { title: ['700', 'SLPlayfair'], body: ['400', 'SLInter'], label: ['600', 'SLInter'], align: 'center', titleMax: 140 },
  bold:    { title: ['800', 'SLMontserrat'], body: ['500', 'SLMontserrat'], label: ['800', 'SLMontserrat'], align: 'center', titleMax: 170, upper: true },
  minimal: { title: ['600', 'SLInter'], body: ['400', 'SLInter'], label: ['600', 'SLInter'], align: 'left', titleMax: 110 },
}

const font = ([weight, family], size, italic = false) => `${italic ? 'italic ' : ''}${weight} ${Math.round(size)}px ${family}`

// Words wrapped to `maxWidth` at `size`, or null if more than `maxLines` lines are needed.
function wrap(ctx, text, f, size, maxWidth, maxLines) {
  ctx.font = f(size)
  const lines = []
  for (const para of String(text || '').split('\n')) {
    let line = ''
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (ctx.measureText(next).width <= maxWidth || !line) line = next
      else { lines.push(line); line = word }
    }
    if (line) lines.push(line)
  }
  if (lines.some(l => ctx.measureText(l).width > maxWidth)) return null
  return lines.length <= maxLines ? lines : null
}

// The largest size (≤ max) at which the text fits in `maxLines` lines.
function fit(ctx, text, f, max, min, maxWidth, maxLines) {
  for (let size = max; size >= min; size -= 4) {
    const lines = wrap(ctx, text, f, size, maxWidth, maxLines)
    if (lines) return { size, lines }
  }
  ctx.font = f(min)
  const lines = wrap(ctx, text, f, min, maxWidth, 99) || [String(text || '')]
  return { size: min, lines: lines.slice(0, maxLines) }
}

function drawLines(ctx, lines, x, y, size, lineHeight, align) {
  ctx.textAlign = align
  ctx.textBaseline = 'alphabetic'
  lines.forEach((l, i) => ctx.fillText(l, x, y + i * size * lineHeight))
  return y + (lines.length - 1) * size * lineHeight
}

function spaced(ctx, text, x, y, spacing, align) {
  // Letter-spaced small caps line (eyebrow / detail labels).
  const chars = [...String(text)]
  const widths = chars.map(c => ctx.measureText(c).width)
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1)
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x
  ctx.textAlign = 'left'
  chars.forEach((c, i) => { ctx.fillText(c, cx, y); cx += widths[i] + spacing })
  return total
}

export async function drawBackground(ctx, background, loadImage) {
  if (background?.type === 'image' && background.url && loadImage) {
    try {
      const img = await loadImage(background.url)
      const s = Math.max(W / img.width, H / img.height)
      const w = img.width * s, h = img.height * s
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h)
      const shade = ctx.createLinearGradient(0, 0, 0, H)
      shade.addColorStop(0, 'rgba(0,0,0,0.45)')
      shade.addColorStop(1, 'rgba(0,0,0,0.70)')
      ctx.fillStyle = shade
      ctx.fillRect(0, 0, W, H)
      return { accent: '#fcd34d', light: false }
    } catch { /* fall back to a preset */ }
  }
  const bg = BACKGROUNDS.find(b => b.id === background?.id) || BACKGROUNDS[0]
  const g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, bg.stops[0])
  g.addColorStop(1, bg.stops[1])
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W * 0.78, H * 0.12, 0, W * 0.78, H * 0.12, W * 0.65)
  glow.addColorStop(0, bg.glow)
  glow.addColorStop(1, 'rgba(0,0,0,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)
  if (bg.rays) {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 7; i++) {
      const a = -0.35 + i * 0.12
      ctx.beginPath()
      ctx.moveTo(W * 0.5, -80)
      ctx.lineTo(W * 0.5 + Math.sin(a) * H * 1.6 - 70, H * 1.2)
      ctx.lineTo(W * 0.5 + Math.sin(a) * H * 1.6 + 70, H * 1.2)
      ctx.closePath()
      const rg = ctx.createLinearGradient(0, 0, 0, H)
      rg.addColorStop(0, 'rgba(255,240,200,0.10)')
      rg.addColorStop(1, 'rgba(255,240,200,0)')
      ctx.fillStyle = rg
      ctx.fill()
    }
    ctx.restore()
  }
  if (!bg.light) {
    const v = ctx.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, W * 0.75)
    v.addColorStop(0, 'rgba(0,0,0,0)')
    v.addColorStop(1, 'rgba(0,0,0,0.35)')
    ctx.fillStyle = v
    ctx.fillRect(0, 0, W, H)
  }
  return { accent: bg.accent, light: !!bg.light }
}

// Draws the whole slide on a 1920×1080 canvas context.
export async function drawSlide(ctx, spec, { loadImage } = {}) {
  const t = spec?.text || {}
  const S = TYPE[spec?.style] || TYPE.modern
  const look = await drawBackground(ctx, spec?.background, loadImage)
  const ink = look.light ? '#1c1917' : '#ffffff'
  const soft = look.light ? 'rgba(28,25,23,0.72)' : 'rgba(255,255,255,0.80)'
  const accent = look.accent
  const align = S.align
  const M = spec?.style === 'minimal' ? 170 : 150
  const x = align === 'center' ? W / 2 : M
  const width = W - M * 2
  const up = s => (S.upper ? String(s || '').toUpperCase() : String(s || ''))
  const tf = size => font(S.title, size)
  const bf = size => font(S.body, size)

  // Measure the blocks first, then centre them vertically.
  const blocks = []
  const gap = h => blocks.push({ h, draw: () => {} })

  if (t.eyebrow) {
    const size = 34
    blocks.push({ h: size, draw: y => { ctx.font = font(S.label, size); ctx.fillStyle = accent; spaced(ctx, String(t.eyebrow).toUpperCase(), x, y + size * 0.85, 7, align) } })
    gap(spec.kind === 'scripture' ? 40 : 34)
    if (spec?.style === 'modern' || spec?.style === 'minimal') {
      blocks.push({ h: 6, draw: y => { ctx.fillStyle = accent; ctx.fillRect(align === 'center' ? x - 60 : x, y, 120, 6) } })
      gap(40)
    }
  }

  if (spec?.kind === 'scripture') {
    const verse = t.body || t.title || ''
    const f = size => font(['400', 'SLPlayfair'], size, true)
    const r = fit(ctx, `“${verse}”`, f, 92, 44, width, 7)
    blocks.push({ h: r.size * 1.3 * r.lines.length, draw: y => { ctx.font = f(r.size); ctx.fillStyle = ink; drawLines(ctx, r.lines, x, y + r.size, r.size, 1.3, align) } })
    if (t.reference) {
      gap(44)
      const size = 48
      blocks.push({ h: size, draw: y => { ctx.font = font(S.label, size); ctx.fillStyle = accent; ctx.textAlign = align; ctx.fillText(`— ${t.reference}`, x, y + size * 0.85) } })
    }
  } else {
    if (t.title) {
      const lines = spec?.kind === 'title' ? 3 : 2
      const r = fit(ctx, up(t.title), tf, spec?.kind === 'title' ? S.titleMax : Math.round(S.titleMax * 0.78), 56, width, lines)
      blocks.push({ h: r.size * 1.08 * r.lines.length, draw: y => { ctx.font = tf(r.size); ctx.fillStyle = ink; drawLines(ctx, r.lines, x, y + r.size * 0.92, r.size, 1.08, align) } })
    }
    if (t.subtitle) {
      gap(30)
      const r = fit(ctx, t.subtitle, bf, 60, 34, width, 2)
      blocks.push({ h: r.size * 1.3 * r.lines.length, draw: y => { ctx.font = bf(r.size); ctx.fillStyle = soft; drawLines(ctx, r.lines, x, y + r.size, r.size, 1.3, align) } })
    }
    const details = (t.details || []).filter(d => d && (d.value || '').trim())
    if (details.length) {
      gap(56)
      const cols = Math.min(details.length, details.length === 4 ? 2 : 3)
      const rows = Math.ceil(details.length / cols)
      const colW = width / cols
      const valueSize = cols === 3 ? 48 : 52
      const rowH = 34 + 14 + valueSize * 1.25 * 2 + 30
      blocks.push({
        h: rows * rowH - 30,
        draw: y => {
          details.forEach((d, i) => {
            const c = i % cols, r0 = Math.floor(i / cols)
            const cx = align === 'center' ? M + colW * c + colW / 2 : M + colW * c
            const cy = y + r0 * rowH
            ctx.font = font(S.label, 28); ctx.fillStyle = accent
            spaced(ctx, String(d.label || '').toUpperCase(), cx, cy + 26, 5, align)
            const v = fit(ctx, d.value, bf, valueSize, 30, colW - 40, 2)
            ctx.font = bf(v.size); ctx.fillStyle = ink
            drawLines(ctx, v.lines, cx, cy + 34 + 14 + v.size, v.size, 1.2, align)
          })
        },
      })
    }
    const items = (t.items || []).filter(Boolean)
    if (items.length) {
      gap(48)
      const size = Math.min(54, Math.floor(560 / Math.max(items.length, 1) / 1.5))
      blocks.push({
        h: items.length * size * 1.55,
        draw: y => {
          items.forEach((it, i) => {
            const cy = y + i * size * 1.55 + size
            ctx.font = bf(size); ctx.fillStyle = ink
            if (align === 'center') { ctx.textAlign = 'center'; ctx.fillText(it, x, cy) }
            else {
              ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(x + 10, cy - size * 0.32, 9, 0, Math.PI * 2); ctx.fill()
              ctx.fillStyle = ink; ctx.textAlign = 'left'; ctx.fillText(it, x + 44, cy)
            }
          })
        },
      })
    }
    if (t.body) {
      gap(44)
      const r = fit(ctx, t.body, bf, 50, 30, align === 'center' ? width * 0.86 : width * 0.8, 4)
      blocks.push({ h: r.size * 1.4 * r.lines.length, draw: y => { ctx.font = bf(r.size); ctx.fillStyle = soft; drawLines(ctx, r.lines, x, y + r.size, r.size, 1.4, align) } })
    }
  }

  if (t.footer) {
    gap(60)
    const size = 38
    ctx.font = font(S.label, size)
    const tw = ctx.measureText(t.footer).width
    const pw = Math.min(tw + 80, width), ph = size + 44
    blocks.push({
      h: ph,
      draw: y => {
        const px = align === 'center' ? x - pw / 2 : x
        ctx.fillStyle = accent
        roundRect(ctx, px, y, pw, ph, ph / 2)
        ctx.fill()
        ctx.font = font(S.label, size)
        ctx.fillStyle = look.light ? '#ffffff' : '#0b0f19'
        ctx.textAlign = 'center'
        ctx.fillText(t.footer, px + pw / 2, y + ph / 2 + size * 0.36, pw - 40)
      },
    })
  }

  const total = blocks.reduce((n, b) => n + b.h, 0)
  let y = spec?.style === 'minimal' && spec?.kind !== 'scripture' ? Math.max(M, H - M - total) : Math.max(80, (H - total) / 2)
  for (const b of blocks) { b.draw(y); y += b.h }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

// Questions for each kind (the popup's form). `key` is where the answer goes.
export const QUESTIONS = {
  title: [
    { key: 'title', label: 'Title text', placeholder: 'e.g. Welcome Home · Christmas Eve Service', required: true },
    { key: 'subtitle', label: 'Subtitle (optional)', placeholder: 'e.g. A Night of Carols and Candlelight' },
    { key: 'series', label: 'Series, date or speaker (optional)', placeholder: 'e.g. Advent Week 3 · Pastor John' },
    { key: 'mood', label: 'Feel', options: ['Joyful', 'Reverent', 'Celebration', 'Calm'] },
  ],
  announcement: [
    { key: 'about', label: 'What is the announcement about?', placeholder: 'e.g. Volunteers needed for the Christmas outreach', required: true, multiline: true },
    { key: 'details', label: 'Key details', placeholder: 'Who, what, when, anything people need to know', multiline: true },
    { key: 'action', label: 'What should people do?', placeholder: 'e.g. Sign up at the welcome desk · See Pastor Mike' },
    { key: 'length', label: 'How much text?', options: ['Short', 'A little more detail'] },
  ],
  event: [
    { key: 'name', label: 'Event name', placeholder: 'e.g. Youth Christmas Party', required: true },
    { key: 'date', label: 'Date', placeholder: 'e.g. Saturday, Dec 20' },
    { key: 'time', label: 'Time', placeholder: 'e.g. 6:30 PM' },
    { key: 'place', label: 'Place', placeholder: 'e.g. Fellowship Hall' },
    { key: 'audience', label: 'Who is it for? (optional)', placeholder: 'e.g. Grades 6–12' },
    { key: 'cost', label: 'Cost (optional)', placeholder: 'e.g. Free · $10' },
    { key: 'register', label: 'How to register (optional)', placeholder: 'e.g. Sign up in the lobby by Dec 15' },
    { key: 'description', label: 'Description (optional)', placeholder: 'A sentence about the event', multiline: true },
  ],
  scripture: [
    { key: 'reference', label: 'Verse reference', placeholder: 'e.g. Isaiah 9:6 · John 3:16–17', required: true },
    { key: 'translation', label: 'Translation', options: ['KJV', 'WEB'] },
    { key: 'heading', label: 'Heading (optional)', placeholder: 'e.g. Verse of the Week' },
  ],
  info: [
    { key: 'topic', label: 'What is it?', placeholder: 'e.g. Ways to Give · Wi-Fi · Kids Check-In', required: true },
    { key: 'details', label: 'The information', placeholder: 'One item per line, e.g. Online: evangel.church/give', multiline: true },
  ],
}

// A starting layout from the answers alone (used before / without the AI draft).
export function plainText(kind, a = {}) {
  switch (kind) {
    case 'title': return { eyebrow: a.series || '', title: a.title || '', subtitle: a.subtitle || '' }
    case 'announcement': return { eyebrow: 'Announcement', title: a.about || '', body: a.details || '', footer: a.action || '' }
    case 'event': return {
      eyebrow: a.audience ? `For ${a.audience}` : 'Upcoming Event', title: a.name || '', body: a.description || '',
      details: [{ label: 'Date', value: a.date }, { label: 'Time', value: a.time }, { label: 'Place', value: a.place }, { label: 'Cost', value: a.cost }].filter(d => d.value),
      footer: a.register || '',
    }
    case 'scripture': return { eyebrow: a.heading || '', reference: a.reference || '', body: '' }
    case 'info': return { title: a.topic || '', items: String(a.details || '').split('\n').map(s => s.trim()).filter(Boolean) }
    default: return {}
  }
}

// The text fields shown for editing under the preview, per kind.
export const EDITABLE = {
  title: ['eyebrow', 'title', 'subtitle'],
  announcement: ['eyebrow', 'title', 'body', 'footer'],
  event: ['eyebrow', 'title', 'details', 'body', 'footer'],
  scripture: ['eyebrow', 'body', 'reference'],
  info: ['title', 'items'],
}
export const FIELD_LABEL = { eyebrow: 'Small heading', title: 'Title', subtitle: 'Subtitle', body: 'Text', footer: 'Button text', reference: 'Reference', details: 'Details', items: 'Lines' }
