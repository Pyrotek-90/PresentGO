// A small SVG box-and-arrow diagram. Nodes are placed by hand (x, y, w, h in a 1000-wide canvas);
// edges connect node edges with a straight or elbow arrow and an optional label.
const TONES = {
  user: { fill: 'rgba(250,204,21,.10)', stroke: '#facc15' },
  app: { fill: 'rgba(14,116,144,.22)', stroke: '#22d3ee' },
  server: { fill: 'rgba(99,102,241,.18)', stroke: '#818cf8' },
  data: { fill: 'rgba(74,222,128,.14)', stroke: '#4ade80' },
  ext: { fill: 'rgba(163,163,163,.12)', stroke: '#a3a3a3' },
  group: { fill: 'rgba(255,255,255,.02)', stroke: '#3f3f46' },
}

function anchor(n, toward) {
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2
  const dx = toward.x + toward.w / 2 - cx, dy = toward.y + toward.h / 2 - cy
  if (Math.abs(dx) / n.w > Math.abs(dy) / n.h) return { x: dx > 0 ? n.x + n.w : n.x, y: cy }
  return { x: cx, y: dy > 0 ? n.y + n.h : n.y }
}

export default function Diagram({ nodes, edges = [], height = 500, groups = [], title }) {
  const byId = Object.fromEntries(nodes.map(n => [n.id, n]))
  return (
    <svg viewBox={`0 0 1000 ${height}`} className="diagram" role="img" aria-label={title}>
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill="#71717a" />
        </marker>
      </defs>
      {groups.map(g => (
        <g key={g.label}>
          <rect x={g.x} y={g.y} width={g.w} height={g.h} rx="14" fill={TONES.group.fill} stroke={TONES.group.stroke} strokeDasharray="5 4" />
          <text x={g.x + 12} y={g.y + 20} className="d-group">{g.label}</text>
        </g>
      ))}
      {edges.map((e, i) => {
        const a = byId[e.from], b = byId[e.to]
        if (!a || !b) return null
        const p = anchor(a, b), q = anchor(b, a)
        const mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2
        return (
          <g key={i}>
            <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="#71717a" strokeWidth="1.4" markerEnd="url(#arrow)" markerStart={e.both ? 'url(#arrow)' : undefined} strokeDasharray={e.dashed ? '4 3' : undefined} />
            {e.label && <text x={mx} y={my - 5} textAnchor="middle" className="d-edge">{e.label}</text>}
          </g>
        )
      })}
      {nodes.map(n => {
        const t = TONES[n.tone] || TONES.app
        const lines = [].concat(n.sub || [])
        return (
          <g key={n.id}>
            <rect x={n.x} y={n.y} width={n.w} height={n.h} rx="10" fill={t.fill} stroke={t.stroke} strokeWidth="1.3" />
            <text x={n.x + n.w / 2} y={n.y + (lines.length ? 22 : n.h / 2 + 5)} textAnchor="middle" className="d-label">{n.label}</text>
            {lines.map((s, i) => <text key={i} x={n.x + n.w / 2} y={n.y + 40 + i * 15} textAnchor="middle" className="d-sub">{s}</text>)}
          </g>
        )
      })}
    </svg>
  )
}

export function Legend() {
  return (
    <div className="d-legend">
      {[['user', 'People'], ['app', 'StaffList apps'], ['server', 'StaffList servers'], ['data', 'Data'], ['ext', 'Outside services']].map(([k, l]) =>
        <span key={k}><i style={{ background: TONES[k].fill, borderColor: TONES[k].stroke }} />{l}</span>)}
    </div>
  )
}
