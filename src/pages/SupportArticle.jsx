import { useEffect } from 'react'
import { Link, useParams, Navigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import PublicLayout from '../components/PublicLayout'
import { articleBySlug, ARTICLES } from '../lib/kbArticles'
import { markdownToHtml } from '../lib/kb'

// One knowledge base guide: stafflist.app/support/<slug>.
export default function SupportArticle() {
  const { slug } = useParams()
  const a = articleBySlug(slug)
  useEffect(() => { if (a) document.title = `${a.title} · StaffList Help` }, [a])
  if (!a) return <Navigate to="/support" replace />
  const others = ARTICLES.filter(x => x.slug !== a.slug).slice(0, 4)

  return (
    <PublicLayout>
      <article className="max-w-3xl mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-6">
        <Link to="/support#guides" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-primary"><ArrowLeft size={14} /> Help and Support</Link>
        <header className="space-y-2">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight">{a.title}</h1>
          <p className="text-muted sm:text-lg">{a.summary}</p>
          {a.plans && <p className="text-xs text-accent-light">{a.plans}</p>}
        </header>
        <div className="kb-body rounded-2xl border border-border bg-card p-5 sm:p-7 text-sm sm:text-base leading-relaxed"
          dangerouslySetInnerHTML={{ __html: markdownToHtml(a.body) }} />
        {others.length > 0 && (
          <nav aria-label="More guides" className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted">More guides</p>
            <div className="grid sm:grid-cols-2 gap-2">
              {others.map(o => (
                <Link key={o.slug} to={`/support/${o.slug}`} className="rounded-xl border border-border bg-card p-3 hover:border-accent">
                  <p className="font-medium text-sm">{o.title}</p>
                  <p className="text-xs text-muted line-clamp-2">{o.summary}</p>
                </Link>
              ))}
            </div>
          </nav>
        )}
      </article>
    </PublicLayout>
  )
}
