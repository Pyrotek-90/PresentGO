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
5. Redeploy. `https://ops.stafflist.app/api/health` shows which keys are set (yes/no only).

## Code

- `api/ops.js` — the one server function (`/api/<route>`): config, health, session, audit, sign-out.
- `api/_lib/guard.js` — the checks every request passes, and the audit log writer.
- `src/` — the React site: sign-in, the page shell, Overview and Audit log. The other pages are
  placeholders until their phase.
