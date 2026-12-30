import { guard, audit, Denied, MAX_SESSION_HOURS } from './_lib/guard.js'

// The ops console's one server function. /api/<route> is rewritten to /api/ops?route=<route>.
//   GET  config   public Supabase address and key, for the sign-in page (nothing secret)
//   GET  health   whether the server's keys are set (yes/no only)
//   POST session  checks the sign-in; logs "sign_in" once per sign-in
//   GET  audit    the latest audit log rows

export default async function handler(req, res) {
  const route = String(req.query.route || '')
  res.setHeader('Cache-Control', 'no-store')
  try {
    if (route === 'config' && req.method === 'GET') {
      if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) return res.status(500).json({ error: 'The ops server is missing SUPABASE_URL or SUPABASE_ANON_KEY.' })
      return res.json({ supabaseUrl: process.env.SUPABASE_URL, anonKey: process.env.SUPABASE_ANON_KEY })
    }
    if (route === 'health' && req.method === 'GET') {
      return res.json({
        supabaseUrl: !!process.env.SUPABASE_URL,
        anonKey: !!process.env.SUPABASE_ANON_KEY,
        serviceKey: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
        resendKey: !!process.env.RESEND_API_KEY,
      })
    }

    const ctx = await guard(req)

    if (route === 'session' && req.method === 'POST') {
      if (req.body?.fresh) await audit(ctx, 'sign_in', null, { userAgent: String(req.headers['user-agent'] || '').slice(0, 200) })
      return res.json({
        email: ctx.email,
        role: ctx.role,
        signedInAt: new Date(ctx.signedInAt * 1000).toISOString(),
        expiresAt: new Date((ctx.signedInAt + MAX_SESSION_HOURS * 3600) * 1000).toISOString(),
      })
    }

    if (route === 'audit' && req.method === 'GET') {
      const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500)
      const { data, error } = await ctx.sb.from('admin_audit').select('id, at, actor_email, action, target, detail, ip')
        .order('at', { ascending: false }).limit(limit)
      if (error) throw error
      return res.json({ rows: data })
    }

    if (route === 'sign-out' && req.method === 'POST') {
      await audit(ctx, 'sign_out', null, { reason: String(req.body?.reason || 'button').slice(0, 40) })
      return res.json({ ok: true })
    }

    return res.status(404).json({ error: 'Not found' })
  } catch (e) {
    if (e instanceof Denied) return res.status(e.status).json({ error: e.message, code: e.code })
    console.error(route, e)
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong on the ops server.' })
  }
}
