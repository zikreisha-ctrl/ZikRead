import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
export const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY
export const supabase = url && publishableKey
  ? createClient(url, publishableKey, { auth: { storageKey: 'zikread-auth' } })
  : undefined
export const teacherEndpoint = import.meta.env.VITE_TEACHER_AUDIO_URL || (url ? url + '/functions/v1/teacher-audio' : undefined)

export async function accessToken() {
  const result = await supabase?.auth.getSession()
  return result?.data.session?.access_token
}
