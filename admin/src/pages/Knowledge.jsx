import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { articlesFrom, markdownToHtml } from '../../../src/lib/kb.js'

// The same articles as stafflist.app/support (content/kb/*.md in the repo), bundled at build time.
const ARTICLES = articlesFrom(import.meta.glob('../../../content/kb/*.md', { query: '?raw', import: 'default', eager: true }))

export default function Knowledge() {
  const [open, setOpen] = useState(ARTICLES[0]?.slug)
  const a = ARTICLES.find(x => x.slug === open)
  return (
    <div className="page">
      <h1>Knowledge base</h1>
      <p className="muted">{ARTICLES.length} use-case guides, shown on stafflist.app/support and used by the email agent (phase 3) to answer questions. To add or change one, edit its file in <code>content/kb/</code>; the site and this page update with the next deploy.</p>
      <div className="kb">
        <nav className="card kb-list">
          {ARTICLES.map(x => (
            <button key={x.slug} className={x.slug === open ? 'on' : ''} onClick={() => setOpen(x.slug)}>
              <b>{x.title}</b><span className="muted small">{x.summary}</span>
            </button>
          ))}
        </nav>
        {a && (
          <article className="card kb-article">
            <div className="row"><h2 style={{ margin: 0 }}>{a.title}</h2>
              <a className="muted small" href={`https://stafflist.app/support/${a.slug}`} target="_blank" rel="noreferrer">On the site <ExternalLink size={12} /></a></div>
            {a.plans && <p className="small" style={{ color: 'var(--accent-light)' }}>{a.plans}</p>}
            <p className="muted small">File: content/kb/{a.slug}.md</p>
            <div className="kb-body" dangerouslySetInnerHTML={{ __html: markdownToHtml(a.body) }} />
          </article>
        )}
      </div>
    </div>
  )
}
