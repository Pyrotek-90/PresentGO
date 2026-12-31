# StaffList Ops (ops.stafflist.app)

The owner's console: dashboards, customer support and service health. It is a separate site from
stafflist.app, in this folder, deployed as its own Vercel project. Nothing here ships to customers.

## Who can sign in

Only addresses on the `staff_admins` table (supabase/migrations/2026-12-30_ops_console.sql), and
only with **Continue with Google** from a `@stafflist.app` Google Workspace account. Google's
2-Step Verification (turned on in Google Workspace admin) sends the code to the owner's phone.
The server also ends sessions 12 hours after sign-in; the page signs out after 30 minutes idle.
Every sign-in, sign-out, denied attempt and action is written to `admin_audit`.

## Setup (once)

1. Run `supabase/migrations/2026-12-30_ops_console.sql` in the Supabase SQL Editor.
2. Supabase → Authentication → URL Configuration → Redirect URLs: add `https://ops.stafflist.app`.
3. Vercel → New Project → this repo → **Root Directory `admin`** (framework: Vite). Name it
   `stafflist-ops`. Add the domain `ops.stafflist.app`.
4. Vercel → stafflist-ops → Settings → Environment Variables (Production):
   - `SUPABASE_URL` — same as the main project
   - `SUPABASE_ANON_KEY` — same as the main project (public)
   - `SUPABASE_SERVICE_ROLE_KEY` — Supabase → Project Settings → API → service_role (secret: only here)
   - `RESEND_API_KEY` — for alerts (phase 1)
   - `STRIPE_SECRET_KEY` — Stripe secret key (sk_test_… until launch); also add it to the main
     `stafflist` project, which makes Checkout sessions (phase 2)
5. Redeploy. `https://ops.stafflist.app/api/health` shows which keys are set (yes/no only).

## Code

- `api/ops.js` — the one server function (`/api/<route>`): config, health, session, audit, sign-out.
- `api/_lib/guard.js` — the checks every request passes, and the audit log writer.
- `api/stripe-webhook.js` — Stripe events: keeps `churches.plan` in step with payments and records
  money events for the revenue reports. Its secret is saved by Payments → Set up Stripe.
- `api/_lib/limits.js`, `tests.js`, `stripe.js`, `status.js` — limits and the daily limit email,
  the smoke checks, Stripe calls, the 5-minute status checks.
- `src/` — the React site: sign-in, the page shell and one file per page. Phase 3 pages (agents)
  are placeholders until then.

## Phase 2 setup

1. Run `supabase/migrations/2026-12-31_ops_phase2.sql` in the Supabase SQL Editor.
2. Add `STRIPE_SECRET_KEY` to both Vercel projects and redeploy both.
3. In the console, Payments → Set up Stripe products and webhook.
4. Knowledge base articles live in `content/kb/*.md` (shown on stafflist.app/support too).

## Phase 3 setup (agents)

1. Run `supabase/migrations/2027-01-01_ops_phase3.sql` in the Supabase SQL Editor.
2. Ops project environment variables: `ANTHROPIC_API_KEY` (the agents' drafts), `GITHUB_TOKEN`
   (a fine-grained token for Pyrotek-90/PresentGO with Issues: read and write). Redeploy.
3. Console → Email agent → Set up receiving (creates the Resend webhook for received email).
4. Google Workspace: add the aliases support@ and feature@, and forward each to its Resend
   receiving address (support@ / feature@ at the .resend.app domain in Resend → Emails → Receiving).
   Gmail's forwarding confirmation arrives in the Email agent queue.

- `api/resend-inbound.js` — received email: files each message under its thread.
- `api/_lib/agents.js` — the email agent (drafts, every 5 minutes) and the feature agent (nightly).
- `api/_lib/claude.js` — Claude calls with the monthly agent budget ($25 unless changed).
- `api/_lib/mail.js` — replies, sent from support@ or feature@; Resend signature checks.
- `api/_lib/kb-data.js` — generated from `content/kb` by `scripts/build-kb.mjs` on each build.
