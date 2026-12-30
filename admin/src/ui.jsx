import { Loader2 } from 'lucide-react'

export const PLANS = ['free', 'solo', 'pro', 'ultimate']
export const PLAN_LABEL = { free: 'Free', solo: 'Solo', pro: 'Pro', ultimate: 'Ultimate' }
export const num = n => (n ?? 0).toLocaleString()
export const bytes = b => {
  if (!b) return '0 MB'
  const mb = b / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}
export const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—')
export const day = d => (d ? new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—')
export const ago = d => {
  if (!d) return 'never'
  const days = Math.floor((Date.now() - Date.parse(d)) / 864e5)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`
}

export const Loading = () => <p className="muted"><Loader2 size={16} className="spin" /> Loading…</p>
export const Stat = ({ label, value, sub }) => (
  <div className="card stat"><p className="muted small">{label}</p><p className="big">{value}</p>{sub && <p className="muted small">{sub}</p>}</div>
)

// A plain bar chart: one bar per item, the value over each bar, labels under them.
export function Bars({ items, height = 160, unit = '' }) {
  const max = Math.max(1, ...items.map(i => i.value))
  const w = 720, gap = 6, bw = Math.max(4, (w - gap * (items.length - 1)) / Math.max(1, items.length))
  const every = Math.ceil(items.length / 12)
  return (
    <svg viewBox={`0 0 ${w} ${height + 40}`} className="chart" role="img" aria-label={items.map(i => `${i.label}: ${i.value}${unit}`).join(', ')}>
      <line x1="0" x2={w} y1={height} y2={height} stroke="var(--border)" />
      {items.map((it, i) => {
        const h = (it.value / max) * (height - 18), x = i * (bw + gap)
        return (
          <g key={it.label}>
            <rect x={x} y={height - h} width={bw} height={Math.max(h, it.value ? 1 : 0)} rx="3" fill="var(--accent)" />
            {it.value > 0 && bw > 14 && <text x={x + bw / 2} y={height - h - 5} textAnchor="middle" fontSize="11" fill="var(--muted)">{it.value}</text>}
            {i % every === 0 && <text x={x + bw / 2} y={height + 16} textAnchor="middle" fontSize="11" fill="var(--muted)">{it.label}</text>}
          </g>
        )
      })}
    </svg>
  )
}
