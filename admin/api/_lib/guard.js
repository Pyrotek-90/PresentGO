import { createClient } from '@supabase/supabase-js'

// Every ops request is checked here, on the server:
//   1. a valid StaffList (Supabase) sign-in token,
//   2. signed in with Google this session, as a stafflist.app address (Google Workspace, where
//      2-Step Verification texts the code to the owner's phone),
//   3. that sign-in is under 12 hours old,
//   4. the address is on the staff_admins allow list.
// Only this server holds the service role key (Vercel environment variable).

export const DOMAIN = 'stafflist.app'
export const MAX_SESSION_HOURS = 12

export function db() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw Object.assign(new Error('The ops server is missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.'), { status: 500 })
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

// The token's claims (already verified by Supabase in getUser; read here for amr / session time).
function claims(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) } catch { return {} }
}

export class Denied extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code }
}

export async function guard(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (!token) throw new Denied(401, 'signed_out', 'Sign in to continue.')
  const sb = db()
  const { data, error } = await sb.auth.getUser(token)
  const user = data?.user
  if (error || !user) throw new Denied(401, 'signed_out', 'Your sign-in has ended. Sign in again.')

  const email = (user.email || '').toLowerCase()
  const google = (user.identities || []).some(i => i.provider === 'google')
  if (!google || !email.endsWith('@' + DOMAIN)) {
    throw new Denied(403, 'wrong_account', `Use Continue with Google with your @${DOMAIN} account.`)
  }
  const c = claims(token)
  const oauth = (c.amr || []).find(a => a.method === 'oauth')
  if (!oauth) throw new Denied(403, 'wrong_method', 'Sign in with Continue with Google.')
  if (Date.now() / 1000 - oauth.timestamp > MAX_SESSION_HOURS * 3600) {
    throw new Denied(401, 'session_expired', `Sessions last ${MAX_SESSION_HOURS} hours. Sign in again.`)
  }

  const { data: admin, error: e2 } = await sb.from('staff_admins').select('email, role').eq('email', email).maybeSingle()
  if (e2) throw Object.assign(new Error('Could not check the allow list. Has the ops database update been run?'), { status: 500 })
  if (!admin) {
    await audit({ sb, email, ip: ipOf(req) }, 'denied', null, { reason: 'not_on_allow_list' })
    throw new Denied(403, 'not_allowed', 'This account is not on the ops allow list.')
  }

  return { sb, user, email, role: admin.role, ip: ipOf(req), signedInAt: oauth.timestamp }
}

export function ipOf(req) {
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || null
}

// Adds a row to the audit log. Never throws: a failed log line must not hide the action's result,
// but it is reported in the server log.
export async function audit(ctx, action, target = null, detail = {}) {
  const { error } = await ctx.sb.from('admin_audit').insert({ actor_email: ctx.email, action, target, detail, ip: ctx.ip })
  if (error) console.error('audit failed', action, error.message)
}
