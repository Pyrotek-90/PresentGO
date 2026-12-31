import { noteYouTube } from '../_lib/usage.js'
const decode = t => (t || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  // One video's title and channel, to show a linked recording the way YouTube does.
  // oEmbed needs no API key.
  const id = String(req.body?.id || '').trim()
  if (id) {
    if (!/^[\w-]{11}$/.test(id)) return res.status(400).json({ error: 'bad id' })
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, { signal: AbortSignal.timeout(6000) })
      if (!r.ok) return res.status(404).json({ error: 'not found' })
      const j = await r.json()
      return res.json({ id, title: decode(j.title), channel: decode(j.author_name) })
    } catch {
      return res.status(502).json({ error: 'lookup failed' })
    }
  }

  const q = String(req.body?.q || '').trim().slice(0, 200)
  if (!q) return res.status(400).json({ error: 'q required' })

  const key = process.env.YOUTUBE_API_KEY
  if (!key) return res.status(501).json({ error: 'not_configured' })

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/search')
    url.search = new URLSearchParams({ part: 'snippet', type: 'video', maxResults: '15', videoEmbeddable: 'true', q, key }).toString()
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) })
    noteYouTube(100)   // a search costs 100 units of the daily quota
    const json = await r.json()
    if (!r.ok) return res.status(502).json({ error: json?.error?.message || 'YouTube search failed' })
    const results = (json.items || []).map(i => ({
      id: i.id?.videoId,
      title: decode(i.snippet?.title),
      channel: decode(i.snippet?.channelTitle),
      thumbnail: i.snippet?.thumbnails?.medium?.url || i.snippet?.thumbnails?.default?.url,
    })).filter(v => v.id)
    return res.json({ results })
  } catch (err) {
    console.error('youtube-search error:', err)
    return res.status(502).json({ error: 'YouTube search failed' })
  }
}
