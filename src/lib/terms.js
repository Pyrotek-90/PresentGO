import { supabase } from './supabase'

// The Terms of Use version people agree to (the date the Terms last changed in a way that needs
// everyone to agree again). Change it with src/lib/legal.js `effective` and the app's
// Terms.version (apple/StaffList/Core/Terms.swift).
export const TERMS_VERSION = '2026-12-27'

const PENDING = 'stafflist.termsAgreed'          // ticked on Create Account, saved once signed in
const doneKey = uid => `stafflist.terms.${uid}`

export function markAgreedPending() {
  try { localStorage.setItem(PENDING, TERMS_VERSION) } catch { /* private mode */ }
}

// Has this person agreed to the current Terms? Saves an agreement made at Create Account (or with
// Google / Apple on the Create Account tab) the first time they're signed in.
export async function termsAgreed(user) {
  if (!user) return true
  try { if (localStorage.getItem(doneKey(user.id)) === TERMS_VERSION) return true } catch { /* ignore */ }
  const { data, error } = await supabase.from('terms_acceptances').select('version')
    .eq('user_id', user.id).eq('version', TERMS_VERSION).maybeSingle()
  if (error) return true                          // offline, or before the database update: don't lock anyone out
  if (data) { remember(user.id); return true }
  let pending = false
  try { pending = localStorage.getItem(PENDING) === TERMS_VERSION } catch { /* ignore */ }
  if (pending || user.user_metadata?.terms_version === TERMS_VERSION) {
    await recordAgreement(user)
    return true
  }
  return false
}

export async function recordAgreement(user) {
  const { error } = await supabase.from('terms_acceptances')
    .upsert({ user_id: user.id, version: TERMS_VERSION, platform: 'web' }, { onConflict: 'user_id,version', ignoreDuplicates: true })
  if (error) throw error
  remember(user.id)
  try { localStorage.removeItem(PENDING) } catch { /* ignore */ }
}

function remember(uid) { try { localStorage.setItem(doneKey(uid), TERMS_VERSION) } catch { /* ignore */ } }
