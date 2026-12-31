// Knowledge base: use-case articles kept as Markdown in content/kb/*.md, shown on
// stafflist.app/support and in the ops console. Each file starts with a small header:
//   ---
//   title: Run Sunday from an iPad
//   summary: One sentence.
//   plans: Which plans it applies to.
//   order: 1
//   ---
// The body uses a small Markdown subset: ## headings, paragraphs, - and 1. lists (one level of
// indented sub-items), **bold**, *italic* and [links](https://…). Articles are written in the repo,
// so the HTML here comes only from our own files.

export function parseArticle(slug, raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  const meta = {}
  if (m) for (const line of m[1].split('\n')) {
    const i = line.indexOf(':')
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^"(.*)"$/, '$1')
  }
  return { slug, title: meta.title || slug, summary: meta.summary || '', plans: meta.plans || '', order: Number(meta.order) || 99, body: m ? m[2] : raw }
}

export function articlesFrom(globbed) {
  return Object.entries(globbed)
    .map(([path, raw]) => parseArticle(path.split('/').pop().replace(/\.md$/, ''), raw))
    .sort((a, b) => a.order - b.order || a.title.localeCompare(b.title))
}

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inline = s => esc(s)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/\*(.+?)\*/g, '<i>$1</i>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>')

export function markdownToHtml(md) {
  const lines = md.replace(/\r/g, '').split('\n')
  const out = []
  let para = []
  const stack = []   // open lists: { tag, indent }
  const flushPara = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = [] } }
  const closeLists = (toIndent = -1) => {
    while (stack.length && stack[stack.length - 1].indent > toIndent) out.push(`</li></${stack.pop().tag}>`)
  }
  for (const line of lines) {
    const item = line.match(/^(\s*)(-|\d+\.)\s+(.*)$/)
    if (item) {
      flushPara()
      const indent = item[1].length, tag = item[2] === '-' ? 'ul' : 'ol'
      const top = stack[stack.length - 1]
      if (!top || indent > top.indent) { out.push(`<${tag}><li>`); stack.push({ tag, indent }) }
      else {
        closeLists(indent)
        const cur = stack[stack.length - 1]
        if (cur && cur.indent === indent && cur.tag === tag) out.push('</li><li>')
        else { if (cur && cur.indent === indent) out.push(`</li></${stack.pop().tag}>`); out.push(`<${tag}><li>`); stack.push({ tag, indent }) }
      }
      out.push(inline(item[3]))
      continue
    }
    if (!line.trim()) { flushPara(); continue }
    const h = line.match(/^(#{2,3})\s+(.*)$/)
    if (h) { flushPara(); closeLists(); out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`); continue }
    if (stack.length && /^\s+/.test(line)) { out.push(' ' + inline(line.trim())); continue }
    closeLists()
    para.push(line.trim())
  }
  flushPara(); closeLists()
  return out.join('')
}
