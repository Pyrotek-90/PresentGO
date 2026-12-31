import { articlesFrom } from './kb.js'

// The knowledge base articles (content/kb/*.md), bundled into the site at build time.
export const ARTICLES = articlesFrom(import.meta.glob('../../content/kb/*.md', { query: '?raw', import: 'default', eager: true }))
export const articleBySlug = slug => ARTICLES.find(a => a.slug === slug)
