export default function Placeholder({ page }) {
  return (
    <div className="page">
      <h1><page.icon size={22} /> {page.label}</h1>
      <section className="card">
        <p>{page.about}</p>
        <p className="muted">Coming in phase {page.phase}.</p>
      </section>
    </div>
  )
}
