import { useEffect, useState } from 'react'
import { api } from '../ops'
import { Bars, Loading, PLAN_LABEL, num, bytes, pct, ago } from '../ui'

const ROUTE_LABEL = {
  'cleanup-lyrics': 'Smart Cleanup (AI)', 'translate-lyrics': 'AI Translate', 'worship-note': 'Worship Leader Note (AI)',
  'song-details': 'Key / BPM look-up (AI)', 'custom-slide/draft': 'Custom Slide draft (AI)', 'custom-slide/render': 'Custom Slide render',
  'custom-slide/save': 'Custom Slide save', 'youtube-search': 'YouTube search', 'send-invites': 'Set requests and invites (email)',
  'send-team-message': 'Team message (email)', 'support': 'Support and feature forms', 'export-songbook': 'Songbook PDF',
  'songs/parse': 'Read a chord chart', 'songs/slides': 'Make slides', 'songs/chart': 'Chord chart', 'songs/transpose': 'Transpose',
  'songs/keys': 'Keys', 'songs/language': 'Detect language', 'songs/import-pdf': 'Import a PDF', 'songs/save': 'Save a song',
  'songs/search-lyrics': 'Lyrics search', 'sets/save': 'Save a set', 'sets/slides': 'Set slides', 'reports/ccli': 'CCLI Report',
  'thoughts/week': 'Worship thought', 'billing/checkout': 'Checkout (Stripe)', 'billing/portal': 'Billing page (Stripe)',
}
const PLATFORM = { web: 'Website', iphone: 'iPhone app', ipad: 'iPad app', mac: 'Mac app' }
const ms = n => (n == null ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`)

export default function Reports() {
  const [r, setR] = useState(null)
  const [err, setErr] = useState(null)
  const [mail, setMail] = useState(null)
  const [usage, setUsage] = useState(null)
  const [sup, setSup] = useState(null)
  useEffect(() => {
    api('support-report').then(setSup).catch(e => setSup({ error: e.message }))
    api('usage').then(setUsage).catch(e => setUsage({ error: e.message }))
    api('reports').then(setR).catch(e => setErr(e.message))
    api('email-delivery').then(setMail).catch(e => setMail({ unavailable: e.message }))
  }, [])
  if (err) return <div className="page"><h1>Reports</h1><p className="note error">{err}</p></div>
  if (!r) return <div className="page"><h1>Reports</h1><Loading /></div>

  const f = r.funnel
  const steps = [
    ['Signed up', f.signed_up], ['In a team', f.in_a_team], ['Added a song', f.a_song],
    ['Planned a set', f.a_set], ['A set with songs', f.a_set_with_songs], ['Shared a link', f.shared],
  ]
  return (
    <div className="page">
      <h1>Reports</h1>
      <p className="muted">Counts and dates only, never the words of anyone's songs, sets or messages.</p>
      <nav className="toc">
        {['First-week progress', 'Retention', 'At-risk teams', 'Upgrade candidates', 'Weekly activity', 'Imports', 'Terms agreement', 'Email delivery', 'Feature use', 'Errors and slow functions', 'Devices and versions', 'App crashes', 'Support'].map(t =>
          <a key={t} href={`#reports`} onClick={e => { e.preventDefault(); document.getElementById(t)?.scrollIntoView({ behavior: 'smooth' }) }}>{t}</a>)}
      </nav>

      <section className="card" id="First-week progress">
        <h2>First-week progress</h2>
        <p className="muted small">People who signed up in the last 90 days, and how far their team got.</p>
        <div className="funnel">
          {steps.map(([label, n], i) => (
            <div key={label} className="step">
              <div className="bar" style={{ width: `${Math.max(2, (n / Math.max(1, steps[0][1])) * 100)}%` }} />
              <span>{label}</span><b>{num(n)}</b>
              <em>{i ? `${pct(n, steps[i - 1][1])} of the step before` : ''}</em>
            </div>
          ))}
        </div>
      </section>

      <section className="card flush" id="Retention">
        <h2 className="pad">Retention by month joined</h2>
        <table><thead><tr><th>Month</th><th className="r">New teams</th><th className="r">Active after 4 weeks</th><th className="r">After 8 weeks</th><th className="r">After 12 weeks</th></tr></thead>
          <tbody>{r.retention.length === 0 && <tr><td colSpan={5} className="muted">No teams in the last 12 months.</td></tr>}
            {r.retention.map(m => (
              <tr key={m.month}><td>{new Date(m.month + '-15').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</td><td className="r">{num(m.teams)}</td>
                {[m.week4, m.week8, m.week12].map((v, i) => <td key={i} className="r">{v == null ? <span className="muted">not yet</span> : `${num(v)} (${pct(v, m.teams)})`}</td>)}
              </tr>))}</tbody>
        </table>
        <p className="muted small pad">Active = made a set, or had one on the calendar, at least that many weeks after the team was made.</p>
      </section>

      <section className="card flush" id="At-risk teams">
        <h2 className="pad">At-risk teams</h2>
        <table><thead><tr><th>Team</th><th>Plan</th><th>Last set</th><th>Why</th></tr></thead>
          <tbody>{r.at_risk.length === 0 && <tr><td colSpan={4} className="muted">No paying team is at risk.</td></tr>}
            {r.at_risk.map(t => <tr key={t.id}><td>{t.name}</td><td>{PLAN_LABEL[t.plan] || t.plan}</td><td>{ago(t.last_set)}</td><td>{t.reasons.join(', ')}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="card flush" id="Upgrade candidates">
        <h2 className="pad">Upgrade candidates</h2>
        <table><thead><tr><th>Team</th><th className="r">Storage</th><th className="r">People</th><th className="r">Sets, 30 days</th><th>Why</th></tr></thead>
          <tbody>{r.upgrade_candidates.length === 0 && <tr><td colSpan={5} className="muted">No Free team is near a limit yet.</td></tr>}
            {r.upgrade_candidates.map(t => <tr key={t.id}><td>{t.name}</td><td className="r">{bytes(t.storage_bytes)}</td><td className="r">{t.members}</td><td className="r">{t.sets_30d}</td><td>{t.reasons.join(', ')}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="card" id="Weekly activity">
        <h2>Weekly activity</h2>
        <p className="muted small">Teams that made a set each week (Monday to Sunday), last 12 weeks.</p>
        <Bars items={r.weekly.map(w => ({ label: new Date(w.week + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), value: w.teams_planning }))} height={130} />
        <table><thead><tr><th>Week of</th><th className="r">Teams planning</th><th className="r">Sets made</th><th className="r">Sets held</th><th className="r">Share Links</th></tr></thead>
          <tbody>{[...r.weekly].reverse().map(w => <tr key={w.week}><td>{new Date(w.week + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td><td className="r">{w.teams_planning}</td><td className="r">{w.sets_made}</td><td className="r">{w.sets_held}</td><td className="r">{w.share_links}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="card flush" id="Imports">
        <h2 className="pad">Imports</h2>
        <table><thead><tr><th>Where songs came from</th><th className="r">Songs</th><th className="r">Waiting for review</th></tr></thead>
          <tbody>{r.imports.map(i => <tr key={i.source}><td>{i.source}</td><td className="r">{num(i.songs)}</td><td className="r">{num(i.in_review)}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="card" id="Terms agreement">
        <h2>Terms agreement</h2>
        <p>{num(r.terms.agreed_current)} of {num(r.terms.accounts)} accounts ({pct(r.terms.agreed_current, r.terms.accounts)}) have agreed to the current Terms of Use (December 27, 2026). The rest see the agreement the next time they open StaffList.</p>
      </section>

      <section className="card flush" id="Email delivery">
        <h2 className="pad">Email delivery</h2>
        {!mail && <div className="pad"><Loading /></div>}
        {mail?.unavailable && <p className="muted pad">{mail.unavailable}</p>}
        {mail?.emails && (() => {
          const counts = mail.emails.reduce((m, e) => ({ ...m, [e.status]: (m[e.status] || 0) + 1 }), {})
          const bad = (counts.bounced || 0) + (counts.complained || 0)
          return <>
            <p className="pad">Last {mail.emails.length} emails: {Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')}.
              {bad ? ` ${bad} bounced or were marked as spam (${pct(bad, mail.emails.length)}). Email providers block senders whose bounces and spam reports keep rising, so look into these.` : ' None bounced or were marked as spam.'}</p>
            <table><thead><tr><th>Sent</th><th>Subject</th><th className="r">To</th><th>Result</th></tr></thead>
              <tbody>{mail.emails.slice(0, 25).map((e, i) => <tr key={i}><td className="nowrap">{new Date(e.at).toLocaleString()}</td><td>{e.subject}</td><td className="r">{e.to}</td><td>{e.status}</td></tr>)}</tbody>
            </table>
          </>
        })()}
      </section>
      {usage?.error && <p className="note error">{usage.error}</p>}
      <section className="card flush" id="Feature use">
        <h2 className="pad">Feature use, last 30 days</h2>
        <p className="muted small pad">Calls to the StaffList API, counted from December 31, 2026. Features that run only in the browser (editing, presenting) aren't counted here.</p>
        <table><thead><tr><th>Feature</th><th className="r">Calls</th><th className="r">People</th><th className="r">Web</th><th className="r">App</th><th>Last used</th></tr></thead>
          <tbody>{!usage && <tr><td colSpan={6}><Loading /></td></tr>}
            {usage?.feature_use?.length === 0 && <tr><td colSpan={6} className="muted">No calls counted yet.</td></tr>}
            {usage?.feature_use?.map(f => <tr key={f.route}><td>{ROUTE_LABEL[f.route] || f.route}</td><td className="r">{num(f.calls)}</td><td className="r">{num(f.people)}</td><td className="r">{num(f.web)}</td><td className="r">{num(f.app)}</td><td>{ago(f.last_used)}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="card flush" id="Errors and slow functions">
        <h2 className="pad">Errors and slow functions, last 7 days</h2>
        <p className="muted small pad">Failed = the server broke (5xx). Refused = the request was turned away (not signed in, not on the plan, bad input), which is usually expected. Times are the middle (p50) and slowest 5% (p95).</p>
        <table><thead><tr><th>Function</th><th className="r">Calls</th><th className="r">Failed</th><th className="r">Refused</th><th className="r">p50</th><th className="r">p95</th></tr></thead>
          <tbody>{usage?.errors?.length === 0 && <tr><td colSpan={6} className="muted">No calls counted yet.</td></tr>}
            {usage?.errors?.map(f => <tr key={f.route}><td>{ROUTE_LABEL[f.route] || f.route}</td><td className="r">{num(f.calls)}</td>
              <td className="r" style={{ color: f.failed ? 'var(--error)' : undefined }}>{num(f.failed)}{f.failed ? ` (${pct(f.failed, f.calls)})` : ''}</td>
              <td className="r">{num(f.refused)}</td><td className="r">{ms(f.p50_ms)}</td><td className="r" style={{ color: f.p95_ms > 15000 ? 'var(--warn)' : undefined }}>{ms(f.p95_ms)}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="card flush" id="Devices and versions">
        <h2 className="pad">Devices and versions, last 60 days</h2>
        <p className="muted small pad">Reported once a day at sign-in by the website, and by the app from its next TestFlight build.</p>
        <table><thead><tr><th>Platform</th><th>Version</th><th className="r">People</th><th>Last seen</th></tr></thead>
          <tbody>{usage?.devices?.length === 0 && <tr><td colSpan={4} className="muted">Nothing reported yet.</td></tr>}
            {usage?.devices?.map((d, i) => <tr key={i}><td>{PLATFORM[d.platform] || d.platform}</td><td>{d.app_version}</td><td className="r">{num(d.people)}</td><td>{ago(d.last_seen)}</td></tr>)}</tbody>
        </table>
      </section>

      <section className="card" id="App crashes">
        <h2>App crashes</h2>
        <p>Crash reports from TestFlight and the App Store are collected by Apple. Open them in App Store Connect under <b>TestFlight → Crashes</b>, or in Xcode under <b>Window → Organizer → Crashes</b>.</p>
        <p><a className="link" href="https://appstoreconnect.apple.com/apps" target="_blank" rel="noreferrer">Open App Store Connect ↗</a></p>
      </section>
      <section className="card" id="Support">
        <h2>Support</h2>
        {!sup && <Loading />}
        {sup?.error && <p className="note error">{sup.error}</p>}
        {sup && !sup.error && <>
          <p className="muted small">{sup.open} conversations waiting for you · agents spent ${Number(sup.agent_cost_month).toFixed(2)} this month.</p>
          <Bars items={sup.weekly.map(w => ({ label: new Date(w.week + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), value: Number(w.support) + Number(w.feature) }))} height={110} />
          <table><thead><tr><th>Week of</th><th className="r">Support</th><th className="r">Feature requests</th><th className="r">Time to first reply (middle)</th></tr></thead>
            <tbody>{[...sup.weekly].reverse().slice(0, 6).map(w => <tr key={w.week}><td>{new Date(w.week + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td><td className="r">{w.support}</td><td className="r">{w.feature}</td><td className="r">{w.median_reply_hours == null ? '—' : `${w.median_reply_hours} h`}</td></tr>)}</tbody></table>
          <div className="grid3" style={{ marginTop: 12 }}>
            <div><h2>Top topics, 90 days</h2>{sup.topics.length ? <ul className="plain">{sup.topics.slice(0, 8).map(t => <li key={t.topic}>{t.topic} <span className="muted">· {t.n}</span></li>)}</ul> : <p className="muted small">None yet.</p>}</div>
            <div><h2>Guides used in replies</h2>{sup.articles.length ? <ul className="plain">{sup.articles.slice(0, 8).map(a => <li key={a.slug}>{a.slug} <span className="muted">· {a.n}</span></li>)}</ul> : <p className="muted small">None yet.</p>}</div>
          </div>
        </>}
      </section>
    </div>
  )
}
