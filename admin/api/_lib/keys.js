// Key expiry reminders. ops_keys lists the app's keys (names, places and dates only, never the
// keys). Once a day this emails the Owners when an active key is 14, 3 or 1 days from expiring,
// or has expired, once per step for each expiry date.
import { emailOwners } from './status.js'

const STEPS = [14, 3, 1, 0]
export const chicagoToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
export const daysLeft = (d, today = chicagoToday()) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5)

export async function checkKeys(sb) {
  const { data: keys, error } = await sb.from('ops_keys').select('id, service, name, used_in, expires_on, manage_url, reminded').eq('status', 'active').not('expires_on', 'is', null)
  if (error) return { error: error.message }
  const today = chicagoToday()
  const due = []
  for (const k of keys || []) {
    const left = daysLeft(k.expires_on, today)
    const [forDate, sentList] = String(k.reminded || '').split(':')
    const sent = forDate === k.expires_on ? (sentList || '').split(',').filter(Boolean).map(Number) : []
    const step = STEPS.find(s => left <= s && !sent.includes(s) && (s === 0 || left > (STEPS[STEPS.indexOf(s) + 1] ?? -1)))
    if (step === undefined) continue
    // Mark this step and any larger ones as sent, so a late start doesn't send three emails at once.
    const now = STEPS.filter(s => s >= step)
    due.push({ ...k, left })
    await sb.from('ops_keys').update({ reminded: `${k.expires_on}:${[...new Set([...sent, ...now])].join(',')}` }).eq('id', k.id)
  }
  if (due.length) {
    const lines = due.map(k => `- ${k.service} ${k.name} (${k.used_in || ''}): ${k.left < 0 ? `expired ${-k.left} day(s) ago` : k.left === 0 ? 'expires today' : `expires in ${k.left} day(s), on ${k.expires_on}`}${k.manage_url ? `\n  Replace it here: ${k.manage_url}` : ''}`)
    await emailOwners(sb, due.some(k => k.left <= 0) ? 'StaffList: a key has expired' : 'StaffList: a key expires soon',
      `${lines.join('\n')}\n\nSteps for each key are on the Keys page: https://ops.stafflist.app/#keys`)
  }
  return { reminded: due.length }
}
