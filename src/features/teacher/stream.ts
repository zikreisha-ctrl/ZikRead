import { accessToken, publishableKey, teacherEndpoint } from '@/features/sync/client'
import { readSSE } from '../../../supabase/functions/_shared/sse'
import { sentences, speakable } from '../../../supabase/functions/_shared/spoken'
import type { TeacherSentence } from './cache'

export function sourceScript(text: string) {
  return sentences(speakable(text)).map(text => ({ text, ready: true }))
}

export async function streamTeacher(text: string, previous: string, signal: AbortSignal, update: (clips: TeacherSentence[]) => void) {
  if (!navigator.onLine || !teacherEndpoint || !publishableKey) return undefined
  const token = await accessToken()
  if (!token) return undefined

  const response = await fetch(teacherEndpoint, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, apikey: publishableKey },
    body: JSON.stringify({ text, previous }),
  })
  if (!response.ok || !response.body) throw new Error('Teacher audio is temporarily unavailable.')
  const clips: TeacherSentence[] = []
  for await (const frame of readSSE(response.body)) {
    const value = JSON.parse(frame.data)
    if (frame.event === 'done') {
      if (value.count !== clips.length || clips.some(clip => !clip.ready)) break
      return clips
    }
    if (frame.event === 'error') break
    if (frame.event === 'sentence' && value.index === clips.length && typeof value.text === 'string') {
      clips.push({ text: value.text, ready: false })
    } else if (frame.event === 'audio' && clips[value.index]) {
      const bytes = Uint8Array.from(atob(value.audio), char => char.charCodeAt(0))
      Object.assign(clips[value.index], {
        audio: new Blob([bytes], { type: 'audio/wav' }), ready: true, start: value.start, end: value.end,
      })
    } else if (frame.event === 'speech' && clips[value.index]) {
      clips[value.index].ready = true
    }
    update(clips.map(clip => ({ ...clip })))
  }
  throw new Error('The teacher audio stream ended early.')
}
