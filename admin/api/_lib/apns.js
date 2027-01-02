// Apple push notifications (APNs), sent over HTTP/2 with a token signed by the StaffList push key.
// Env: APNS_KEY (the .p8 file's text), APNS_KEY_ID, APNS_TEAM_ID (254VWGVZP6), APNS_TOPIC (app.stafflist).
import http2 from 'node:http2'
import { createSign } from 'node:crypto'

const b64url = b => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
let cached = null   // { token, at } — Apple wants a fresh token at most every 20–60 minutes

export const apnsReady = () => !!(process.env.APNS_KEY && process.env.APNS_KEY_ID)

function providerToken() {
  if (cached && Date.now() - cached.at < 40 * 60 * 1000) return cached.token
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: process.env.APNS_KEY_ID.trim() }))
  const claims = b64url(JSON.stringify({ iss: (process.env.APNS_TEAM_ID || '254VWGVZP6').trim(), iat: Math.floor(Date.now() / 1000) }))
  const key = process.env.APNS_KEY.replace(/\\n/g, '\n').trim()
  const sig = createSign('SHA256').update(`${header}.${claims}`).sign({ key, dsaEncoding: 'ieee-p1363' })
  cached = { token: `${header}.${claims}.${b64url(sig)}`, at: Date.now() }
  return cached.token
}

function sendOne(client, token, payload, extraHeaders) {
  return new Promise(resolve => {
    const req = client.request({
      ':method': 'POST', ':path': `/3/device/${token}`,
      authorization: `bearer ${providerToken()}`,
      'apns-topic': (process.env.APNS_TOPIC || 'app.stafflist').trim(),
      'apns-push-type': 'alert', 'apns-priority': '10',
      'content-type': 'application/json', ...extraHeaders,
    })
    let status = 0, body = ''
    req.on('response', h => { status = h[':status'] })
    req.on('data', d => { body += d })
    req.on('end', () => { let reason = null; try { reason = JSON.parse(body || '{}').reason || null } catch { /* none */ } resolve({ token, status, reason }) })
    req.on('error', e => resolve({ token, status: 0, reason: e.message }))
    req.setTimeout(10000, () => { req.close(); resolve({ token, status: 0, reason: 'timeout' }) })
    req.end(JSON.stringify(payload))
  })
}

// devices: [{ token, environment }] → results per token. Production first; a token Apple says
// belongs to the other environment is retried there.
export async function sendPush(devices, payload, headers = {}) {
  const hosts = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' }
  const clients = {}
  const client = env => (clients[env] ||= http2.connect(hosts[env]))
  const results = []
  try {
    for (const d of devices) {
      const env = d.environment === 'sandbox' ? 'sandbox' : 'production'
      let r = await sendOne(client(env), d.token, payload, headers)
      if (r.reason === 'BadDeviceToken') {
        const other = env === 'production' ? 'sandbox' : 'production'
        const r2 = await sendOne(client(other), d.token, payload, headers)
        if (r2.status === 200) r = { ...r2, movedTo: other }
      }
      results.push(r)
    }
  } finally {
    Object.values(clients).forEach(c => { try { c.close() } catch { /* closed */ } })
  }
  return results
}
