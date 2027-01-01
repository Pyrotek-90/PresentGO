import { ExternalLink } from 'lucide-react'
import Diagram, { Legend } from '../components/Diagram'
import KB from '../../api/_lib/kb-data.js'

// Architecture: the tech stack, a conceptual view (who uses what), the solution architecture
// (every component and how they connect) and the top use cases traced through the system, each
// linked to its knowledge base guide. Kept by hand: update it when a service is added or changed.

const STACK = [
  ['Website', 'React 18, Vite, Tailwind CSS, React Router', 'stafflist.app: the app, Share Link pages, Support and guides'],
  ['Apple apps', 'SwiftUI (iPhone, iPad, Mac Catalyst), supabase-swift', 'Native app; offline saving, presenter, Sign in with Apple and Google'],
  ['API', 'Node.js serverless functions on Vercel (/api/v1)', 'Chart parsing, slides, AI tools, email, PDF songbook, billing, usage counting'],
  ['Ops console', 'React + Vite site and Node API on Vercel (ops.stafflist.app)', 'Staff-only: reports, people, payments, costs, tests, agents'],
  ['Database', 'Supabase Postgres with row-level security and RPC functions', 'Songs, sets, teams, plans, usage, support inbox'],
  ['Sign-in', 'Supabase Auth: email, Google, Apple', 'Accounts and sessions; staff sign in with Google + 2-Step Verification'],
  ['Files', 'Supabase Storage', 'Content Library images and files'],
  ['Scheduled jobs', 'pg_cron + pg_net in Supabase', 'Status checks (5 min), agents (5 min, nightly), snapshot and limits (daily)'],
  ['AI', 'Anthropic Claude API', 'Translate, Smart Cleanup, Leader Notes, look-ups, Custom Slide; support and feature agents'],
  ['Email', 'Resend (sending and receiving)', 'Invitations, set requests, team messages, alerts, support replies and inbox'],
  ['Payments', 'Stripe Checkout, billing portal and webhooks', 'Solo and Pro subscriptions on the web'],
  ['Video search', 'YouTube Data API', 'Find a song’s video in the song editor'],
  ['Hosting and DNS', 'Vercel (Hobby, Pro planned), Cloudflare DNS and Registrar', 'Builds on every push to main; stafflist.app domain'],
  ['Builds', 'GitHub, Xcode Cloud, TestFlight', 'Code, feature-request issues, app builds and testing'],
  ['Staff email', 'Google Workspace', 'stafflist.app mailboxes, support@ and feature@ aliases, staff sign-in'],
]

const CONCEPT = {
  height: 480,
  nodes: [
    { id: 'lead', label: 'Worship leaders', sub: 'admins and leaders', tone: 'user', x: 30, y: 20, w: 200, h: 56 },
    { id: 'team', label: 'Musicians & singers', sub: 'team members', tone: 'user', x: 270, y: 20, w: 200, h: 56 },
    { id: 'cong', label: 'Congregation', sub: 'no account', tone: 'user', x: 510, y: 20, w: 200, h: 56 },
    { id: 'staff', label: 'StaffList staff', sub: 'you', tone: 'user', x: 770, y: 20, w: 200, h: 56 },
    { id: 'web', label: 'Website', sub: 'stafflist.app', tone: 'app', x: 30, y: 150, w: 200, h: 56 },
    { id: 'ios', label: 'Apple app', sub: 'iPhone · iPad · Mac', tone: 'app', x: 270, y: 150, w: 200, h: 56 },
    { id: 'share', label: 'Share Link page', sub: 'lyrics on any phone', tone: 'app', x: 510, y: 150, w: 200, h: 56 },
    { id: 'ops', label: 'Ops console', sub: 'ops.stafflist.app', tone: 'app', x: 770, y: 150, w: 200, h: 56 },
    { id: 'api', label: 'StaffList API', sub: 'AI, email, PDFs, billing', tone: 'server', x: 110, y: 280, w: 260, h: 56 },
    { id: 'ext', label: 'Outside services', sub: 'AI · email · payments · video', tone: 'ext', x: 420, y: 280, w: 220, h: 56 },
    { id: 'opsapi', label: 'Ops server', sub: 'reports, agents, webhooks', tone: 'server', x: 700, y: 280, w: 270, h: 56 },
    { id: 'db', label: 'Supabase', sub: 'database · sign-in · files · schedules', tone: 'data', x: 300, y: 405, w: 400, h: 56 },
  ],
  edges: [
    { from: 'lead', to: 'web' }, { from: 'lead', to: 'ios' }, { from: 'team', to: 'ios' }, { from: 'team', to: 'web' },
    { from: 'cong', to: 'share' }, { from: 'staff', to: 'ops' },
    { from: 'web', to: 'api' }, { from: 'ios', to: 'api' }, { from: 'ops', to: 'opsapi' },
    { from: 'web', to: 'db', dashed: true }, { from: 'ios', to: 'db', dashed: true }, { from: 'share', to: 'db', dashed: true },
    { from: 'api', to: 'db' }, { from: 'opsapi', to: 'db' }, { from: 'api', to: 'ext' }, { from: 'opsapi', to: 'ext' },
  ],
}

const SOLUTION = {
  height: 500,
  groups: [
    { label: 'Outside services', x: 15, y: 8, w: 970, h: 96 },
    { label: 'Vercel', x: 15, y: 140, w: 660, h: 165 },
    { label: 'Apple', x: 690, y: 140, w: 295, h: 165 },
    { label: 'Supabase', x: 15, y: 345, w: 970, h: 145 },
  ],
  nodes: [
    { id: 'ai', label: 'Anthropic', sub: 'Claude AI', tone: 'ext', x: 30, y: 32, w: 125, h: 60 },
    { id: 'stripe', label: 'Stripe', sub: 'payments', tone: 'ext', x: 168, y: 32, w: 125, h: 60 },
    { id: 'yt', label: 'YouTube API', sub: 'video search', tone: 'ext', x: 306, y: 32, w: 125, h: 60 },
    { id: 'rs', label: 'Resend', sub: 'send · receive', tone: 'ext', x: 444, y: 32, w: 125, h: 60 },
    { id: 'gw', label: 'Workspace', sub: 'Google · staff email', tone: 'ext', x: 582, y: 32, w: 125, h: 60 },
    { id: 'cf', label: 'Cloudflare', sub: 'DNS · domain', tone: 'ext', x: 720, y: 32, w: 125, h: 60 },
    { id: 'gh', label: 'GitHub', sub: 'code · issues', tone: 'ext', x: 858, y: 32, w: 118, h: 60 },
    { id: 'spa', label: 'stafflist.app', sub: ['React + Vite site', 'Share Link, guides'], tone: 'app', x: 30, y: 180, w: 145, h: 80 },
    { id: 'api', label: 'API /api/v1', sub: ['Node functions', 'AI, email, PDF, billing'], tone: 'server', x: 190, y: 180, w: 150, h: 80 },
    { id: 'opsapi', label: 'Ops API', sub: ['service role key', 'webhooks, agents'], tone: 'server', x: 355, y: 180, w: 150, h: 80 },
    { id: 'opsspa', label: 'ops.stafflist.app', sub: ['React console', 'Google + 2SV'], tone: 'app', x: 520, y: 180, w: 145, h: 80 },
    { id: 'ios', label: 'StaffList app', sub: ['SwiftUI', 'iPhone · iPad · Mac'], tone: 'app', x: 700, y: 180, w: 135, h: 80 },
    { id: 'xc', label: 'Xcode Cloud', sub: ['builds', 'to TestFlight'], tone: 'ext', x: 848, y: 180, w: 128, h: 80 },
    { id: 'pg', label: 'Postgres', sub: ['row-level security', 'RPC functions'], tone: 'data', x: 30, y: 385, w: 220, h: 80 },
    { id: 'auth', label: 'Auth', sub: ['email · Google · Apple'], tone: 'data', x: 275, y: 385, w: 220, h: 80 },
    { id: 'st', label: 'Storage', sub: ['Content Library files'], tone: 'data', x: 520, y: 385, w: 210, h: 80 },
    { id: 'cron', label: 'pg_cron + pg_net', sub: ['checks, agents,', 'snapshots, limits'], tone: 'data', x: 755, y: 385, w: 220, h: 80 },
  ],
  edges: [
    { from: 'spa', to: 'api' }, { from: 'opsspa', to: 'opsapi' }, { from: 'xc', to: 'ios' }, { from: 'gh', to: 'xc' },
    { from: 'api', to: 'ai' }, { from: 'api', to: 'stripe' }, { from: 'api', to: 'yt' }, { from: 'api', to: 'rs' },
    { from: 'opsapi', to: 'ai' }, { from: 'opsapi', to: 'rs', both: true }, { from: 'stripe', to: 'opsapi' }, { from: 'opsapi', to: 'gh' },
    { from: 'gw', to: 'rs', dashed: true },
    { from: 'spa', to: 'pg', dashed: true }, { from: 'api', to: 'pg' }, { from: 'opsapi', to: 'pg' },
    { from: 'ios', to: 'st', dashed: true }, { from: 'ios', to: 'auth', dashed: true }, { from: 'cron', to: 'opsapi' },
  ],
}

// Top use cases, traced through the system. Each step: [where, what happens, services].
const USE_CASES = [
  { slug: 'run-sunday-from-an-ipad', steps: [
    ['Website or app', 'Leader builds the set and picks keys', 'Postgres'],
    ['App', 'Offline mode saves the set, songs and charts', 'On the device'],
    ['App', 'Present: slides go to the TV by AirPlay or cable', 'iPad + TV'],
    ['App', 'Controller and Up Next stay on the iPad', 'On the device'],
  ] },
  { slug: 'no-tv-share-link', steps: [
    ['Website or app', 'Present → Share Link makes a code for today', 'Postgres: create_set_share'],
    ['Congregation', 'Scan the QR code or open the link', 'stafflist.app/l/…'],
    ['Share Link page', 'Lyrics load with no sign-in, today only', 'Postgres: shared_set'],
  ] },
  { slug: 'import-your-songs', steps: [
    ['Website or app', 'Choose ChordPro or PDF files, or a folder', 'Browser / device'],
    ['API', 'Read each chart: lyrics, chords, key', 'songs/parse, songs/import-pdf'],
    ['API', 'Make the chord chart and slides', 'songs/chart, songs/slides'],
    ['Database', 'Save the songs to the team library', 'Postgres'],
  ] },
  { slug: 'schedule-your-team', steps: [
    ['Website', 'Admin adds members and positions', 'Postgres'],
    ['API', 'Email invitations and set requests', 'send-invites → Resend'],
    ['Member', 'Accept or decline the set', 'Postgres'],
    ['Calendar', 'Accepted sets appear in their calendar', 'calendar feed (iCal)'],
  ] },
  { slug: 'ccli-report', steps: [
    ['Website', 'Pick a period for the report', 'Browser'],
    ['API', 'Count each song used in sets, with CCLI numbers', 'reports/ccli → Postgres'],
    ['Website', 'Download, print or email the report', 'Browser'],
  ] },
  { slug: 'keys-and-capo', steps: [
    ['Song editor', 'Save keys and a preferred key', 'Postgres'],
    ['Set', 'Pick the key for this set', 'Postgres (set item)'],
    ['API', 'Transpose the chart; capo shapes if turned on', 'songs/transpose'],
  ] },
  { slug: 'leader-and-band-notes', steps: [
    ['Song editor', 'Create with AI or write your own note', 'worship-note → Anthropic'],
    ['Database', 'The note is saved with the song', 'Postgres'],
    ['Song Viewer', 'Leader and band open their notes in the set', 'Website or app'],
  ] },
  { slug: 'translate-lyrics', steps: [
    ['Song editor', 'Slides step → Translate', 'translate-lyrics → Anthropic'],
    ['Song editor', 'Check and edit the translation', 'Browser / device'],
    ['Slides', 'Both languages show when presenting', 'songs/slides'],
  ] },
  { slug: 'custom-slides', steps: [
    ['Set', 'Add to Set → Custom Slide, answer a few questions', 'Browser / device'],
    ['API', 'AI writes and lays out the slide', 'custom-slide/draft → Anthropic'],
    ['API', 'Render and save the image', 'custom-slide/render, save → Storage'],
    ['Set', 'Slide joins the Run Order and the Content Library', 'Postgres'],
  ] },
  { slug: 'plans-and-billing', steps: [
    ['Website', 'Admin chooses Solo or Pro in Settings → Plans', 'billing/checkout'],
    ['Stripe', 'Customer pays on Stripe Checkout', 'Stripe'],
    ['Ops server', 'Webhook sets the team’s plan and records revenue', 'stripe-webhook → Postgres'],
    ['Website', 'Manage billing: card, plan change, cancel', 'billing/portal → Stripe'],
  ] },
]

export default function Architecture() {
  const guide = slug => KB.find(a => a.slug === slug)
  return (
    <div className="page">
      <h1>Architecture</h1>
      <p className="muted">How StaffList is built: the technology, who uses which part, how the pieces connect, and the main use cases traced through the system. Kept by hand in <code>admin/src/pages/Architecture.jsx</code>.</p>

      <section className="card flush">
        <h2 className="pad">Tech stack</h2>
        <table><thead><tr><th>Layer</th><th>Technology</th><th>What StaffList uses it for</th></tr></thead>
          <tbody>{STACK.map(([layer, tech, use]) => <tr key={layer}><td className="nowrap"><b>{layer}</b></td><td>{tech}</td><td className="muted">{use}</td></tr>)}</tbody></table>
      </section>

      <section className="card">
        <h2>Conceptual architecture</h2>
        <p className="muted small">Who uses which part. Solid arrows go through StaffList’s servers; dashed arrows read and write the database directly, protected by row-level security (each team sees only its own data).</p>
        <Diagram {...CONCEPT} title="Conceptual architecture" />
        <Legend />
      </section>

      <section className="card">
        <h2>Solution architecture</h2>
        <p className="muted small">Every component and how they connect. Dashed arrows: the website and app use Supabase directly (data, sign-in, files) under row-level security; Google Workspace forwards support@ and feature@ mail to Resend. Stripe and Resend call the Ops API with webhooks; Supabase’s scheduler calls it every 5 minutes. Secret keys live only in the Vercel projects’ settings, never in the website or app.</p>
        <Diagram {...SOLUTION} title="Solution architecture" />
        <Legend />
        <ul className="arch-notes">
          <li><b>Deploys:</b> a push to main builds stafflist.app and ops.stafflist.app on Vercel; app builds run in Xcode Cloud and go to TestFlight.</li>
          <li><b>Security:</b> row-level security on every table; ops data is readable only with the service role key on the ops server; staff sign in with Google and 2-Step Verification, with a 12-hour session and an audit log.</li>
          <li><b>Scheduled work:</b> Supabase’s scheduler calls the ops server with a secret key every 5 minutes (status checks, email agent) and daily (snapshot, limits, feature agent).</li>
          <li><b>Counting use:</b> each API call writes one usage row (route, time, tokens, emails), which feeds Limits, Trends, Reports and Costs.</li>
        </ul>
      </section>

      <h2 className="section-title">Top 10 use cases</h2>
      <p className="muted small">Each use case traced through the system, with its guide in the knowledge base.</p>
      {USE_CASES.map((u, i) => {
        const g = guide(u.slug)
        return (
          <section key={u.slug} className="card usecase">
            <div className="row">
              <h2 style={{ margin: 0 }}><span className="uc-num">{i + 1}</span>{g?.title || u.slug}</h2>
              <a className="link small nowrap" href={`https://stafflist.app/support/${u.slug}`} target="_blank" rel="noreferrer">Guide <ExternalLink size={12} /></a>
            </div>
            {g?.summary && <p className="muted small">{g.summary}{g.plans ? ` ${g.plans}` : ''}</p>}
            <div className="flow">
              {u.steps.map(([where, what, sys], j) => (
                <div key={j} className="flow-step-wrap">
                  <div className="flow-step">
                    <span className="flow-where">{where}</span>
                    <span className="flow-what">{what}</span>
                    <span className="flow-sys">{sys}</span>
                  </div>
                  {j < u.steps.length - 1 && <span className="flow-arrow" aria-hidden>→</span>}
                </div>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}
