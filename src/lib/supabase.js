import { createClient } from '@supabase/supabase-js'

const env = import.meta.env || {}
const supabaseUrl = env.VITE_SUPABASE_URL?.trim()
const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

const hasPlaceholder = /your-project-ref|replace_me/i.test(`${supabaseUrl || ''} ${publishableKey || ''}`)
const hasSecretKey = /^sb_secret_/i.test(publishableKey || '')
export const isSupabaseConfigured = Boolean(supabaseUrl && publishableKey && !hasPlaceholder && !hasSecretKey)

// Browser client uses only the publishable key. Auth, workspace setup, and
// membership invitations use the reviewed schema/RLS. Fitness records remain
// LocalStorage-backed; never put a secret or service-role key in browser code.
export const supabaseClient = isSupabaseConfigured
  ? createClient(supabaseUrl, publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null
