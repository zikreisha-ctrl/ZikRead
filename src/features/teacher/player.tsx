import { useEffect, useRef, useState } from 'react'
import { CaretDown, CaretUp, FileText, Pause, Play, Repeat } from '@phosphor-icons/react'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import WaveSurfer from 'wavesurfer.js'
import Regions from 'wavesurfer.js/dist/plugins/regions.esm.js'
import { Button } from '@/components/ui/button'
import { Field, Notice } from '@/components/shared'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { db } from '@/db/dexie'
import { sha256 } from '@/features/sync/crdt'
import type { DocumentRecord } from '@/features/documents/model'
import { clipAudio, pageText, saveTeacher, type TeacherSentence } from './cache'
import { sourceScript, streamTeacher } from './stream'
import './teacher.css'

const speeds = [0.75, 1, 1.25, 1.5, 1.75, 2] as const

function formatClock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export function TeacherPlayer({ record, page, pdf }: { record: DocumentRecord; page: number; pdf?: PDFDocumentProxy }) {
  const [source, setSource] = useState<{ text: string; hash: string; cached: boolean }>()
  const [clips, setClips] = useState<TeacherSentence[]>([])
  const [index, setIndex] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [loop, setLoop] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [mode, setMode] = useState<'audio' | 'speech'>()
  const [notice, setNotice] = useState('')
  const [script, setScript] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [clipVersion, setClipVersion] = useState(0)
  const [hasRegion, setHasRegion] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [duration, setDuration] = useState(0)
  const waveform = useRef<HTMLDivElement>(null)
  const transcript = useRef<HTMLOListElement>(null)
  const wave = useRef<WaveSurfer | undefined>(undefined)
  const regions = useRef<ReturnType<typeof Regions.create> | undefined>(undefined)
  const request = useRef<AbortController | undefined>(undefined)
  const spoken = useRef<SpeechSynthesisUtterance | undefined>(undefined)
  const activated = useRef(false)
  const options = useRef({ speed, loop, playing, index })
  options.current = { speed, loop, playing, index }
  const current = clips[index]
  const finished = !generating && index >= clips.length && clips.length > 0

  const spec = record.pages[page]
  useEffect(() => {
    let live = true
    let retry = 0
    async function load() {
      try {
        const text = await pageText(record, page, pdf)
        if (!live) return
        if (!text) {
          setNotice('Waiting for readable text on this page…')
          retry = window.setTimeout(load, 1600)
          return
        }
        const hash = await sha256(text)
        const saved = await db.teacher_audio_cache.get(hash)
        if (!live) return
        setSource({ text, hash, cached: Boolean(saved) })
        setClips(saved?.clips ?? sourceScript(text))
        setNotice('')
      } catch {
        if (live) setNotice('This page could not be read.')
      }
    }
    void load()
    return () => { live = false; window.clearTimeout(retry); request.current?.abort() }
  }, [record.id, spec?.html, spec?.imageKey, page, pdf])

  useEffect(() => {
    const plugin = Regions.create()
    const player = WaveSurfer.create({
      container: waveform.current!, height: 24, waveColor: '#8E8B84', progressColor: '#3D6B59',
      cursorColor: '#3D6B59', barWidth: 2, barGap: 2, barRadius: 1, plugins: [plugin],
    })
    wave.current = player
    regions.current = plugin
    const drag = plugin.enableDragSelection({ color: 'rgba(61, 107, 89, 0.18)' })
    const newRegion = plugin.on('region-created', region => {
      for (const old of plugin.getRegions()) if (old !== region) old.remove()
      setHasRegion(true)
      if (options.current.loop) player.setTime(region.start)
    })
    const out = plugin.on('region-out', region => {
      if (options.current.loop && player.isPlaying()) player.setTime(region.start)
    })
    const onTime = player.on('timeupdate', time => setElapsed(time))
    const onReady = player.on('ready', total => setDuration(total))
    const finish = player.on('finish', () => {
      if (options.current.loop) {
        player.setTime(plugin.getRegions()[0]?.start ?? 0)
        void player.play().catch(() => setPlaying(false))
      } else setIndex(value => value + 1)
    })
    return () => {
      drag()
      newRegion()
      out()
      onTime()
      onReady()
      finish()
      wave.current = undefined
      regions.current = undefined
      player.destroy()
    }
  }, [])

  useEffect(() => {
    if (!current?.ready || !activated.current) return
    const player = wave.current!
    setMode(undefined)
    let live = true
    let utterance: SpeechSynthesisUtterance | undefined
    function speak() {
      if (!live || !options.current.playing) return
      if (!('speechSynthesis' in window)) {
        setNotice('Browser speech is unavailable on this device.')
        setPlaying(false)
        return
      }
      setMode('speech')
      utterance = new SpeechSynthesisUtterance(current.text)
      const voices = speechSynthesis.getVoices()
      const local = voices.find(voice => voice.localService && voice.lang.toLowerCase().startsWith(navigator.language.slice(0, 2)))
        ?? voices.find(voice => voice.localService)
      if (local) utterance.voice = local
      utterance.rate = options.current.speed
      utterance.onend = () => {
        spoken.current = undefined
        if (!live) return
        if (options.current.loop) speak()
        else setIndex(value => value + 1)
      }
      utterance.onerror = event => {
        if (live && event.error !== 'canceled' && event.error !== 'interrupted') {
          setNotice('Browser speech could not play. Check that your device has a speech voice.')
          setPlaying(false)
        }
      }
      spoken.current = utterance
      speechSynthesis.speak(utterance)
    }

    regions.current?.clearRegions()
    setHasRegion(false)
    const audioForClip = navigator.onLine ? clipAudio(current) : Promise.resolve(undefined)
    void audioForClip.then(async audio => {
      if (!live) return
      if (!audio) {
        player.empty()
        speak()
        return
      }
      try {
        await player.loadBlob(audio)
        if (!live) return
        setMode('audio')
        player.setPlaybackRate(options.current.speed, true)
        if (options.current.playing) await player.play()
      } catch (error) {
        if (!live) return
        if (error instanceof DOMException && error.name === 'NotAllowedError') {
          setPlaying(false)
          setNotice('Press Play to start the audio.')
        } else speak()
      }
    })
    return () => {
      live = false
      player.pause()
      if (utterance) {
        utterance.onend = null
        utterance.onerror = null
        speechSynthesis.cancel()
        spoken.current = undefined
      }
    }
  // Sentence data is immutable once ready. Stream updates for later sentences must not restart playback.
  }, [index, current?.ready, clipVersion])

  useEffect(() => {
    const list = transcript.current
    const line = list?.children[index]
    if (!list || !line || list.hidden) return
    const bounds = list.getBoundingClientRect()
    const row = line.getBoundingClientRect()
    if (row.top < bounds.top) list.scrollTop -= bounds.top - row.top
    if (row.bottom > bounds.bottom) list.scrollTop += row.bottom - bounds.bottom
  }, [index, clips.length])

  function pause() {
    wave.current?.pause()
    if (spoken.current) speechSynthesis.pause()
    setPlaying(false)
  }

  async function generate() {
    if (!source) return
    request.current = new AbortController()
    const { signal } = request.current
    setGenerating(true)
    setMode(undefined)
    setClips([])
    setIndex(0)
    let received: TeacherSentence[] = []
    try {
      const oldText = await pageText(record, page - 1, pdf)
      const old = oldText && await db.teacher_audio_cache.get(await sha256(oldText))
      const previous = (old ? old.clips : sourceScript(oldText)).at(-1)?.text ?? ''
      signal.throwIfAborted()
      const result = await streamTeacher(source.text, previous, signal, value => {
        received = value
        if (!signal.aborted) setClips(value)
      })
      if (signal.aborted) return
      if (result?.length) {
        setClips(result)
        await saveTeacher({ hash: source.hash, clips: result })
      } else setClips(sourceScript(source.text))
    } catch {
      if (!signal.aborted) {
        setClips(received.length
          ? received.map(clip => ({ ...clip, ready: true }))
          : sourceScript(source.text))
        setNotice('The teacher stream is unavailable. Browser speech can read the available script.')
      }
    } finally {
      if (!signal.aborted) setGenerating(false)
    }
  }

  function play() {
    if (!source) return
    setPlaying(true)
    setNotice('')
    if (!activated.current) {
      activated.current = true
      if (!source.cached && navigator.onLine) void generate()
      else setClipVersion(value => value + 1)
      return
    }
    if (finished) {
      setIndex(0)
    } else if (mode === 'audio') {
      void wave.current?.play().catch(() => setPlaying(false))
    } else if (spoken.current) {
      speechSynthesis.resume()
    } else {
      setClipVersion(value => value + 1)
    }
  }

  function cycleSpeed() {
    const idx = speeds.indexOf(speed as typeof speeds[number])
    const next = speeds[(idx + 1) % speeds.length]
    setSpeed(next)
    if (mode === 'audio') wave.current?.setPlaybackRate(next, true)
    if (spoken.current) setClipVersion(value => value + 1)
  }

  async function saveScript() {
    if (!source || !draft.trim()) return
    setSaving(true)
    const edited = sourceScript(draft)
    try {
      await saveTeacher({ hash: source.hash, clips: edited, edited: true })
      pause()
      activated.current = false
      setSource({ ...source, cached: true })
      setClips(edited)
      setMode(undefined)
      setIndex(0)
      setClipVersion(value => value + 1)
      setScript(false)
    } catch {
      setNotice('Could not save the edited teacher script.')
    } finally {
      setSaving(false)
    }
  }

  const isPlaying = playing && !finished
  const progressPct = duration > 0 ? Math.min(100, (elapsed / duration) * 100) : clips.length ? ((index + 1) / clips.length) * 100 : 0

  return (
    <section
      className="teacher-bar"
      data-collapsed={collapsed ? 'true' : undefined}
      aria-label="Teacher audio"
    >
      <div className="teacher-bar-row">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={isPlaying ? 'Pause' : 'Play'}
          onClick={isPlaying ? pause : play}
          disabled={!source}
        >
          {isPlaying ? <Pause size={16} weight="fill" aria-hidden="true" /> : <Play size={16} weight="fill" aria-hidden="true" />}
        </Button>

        <div className="teacher-scrubber-wrap">
          <div
            className="teacher-waveform"
            aria-label="Current sentence waveform"
            ref={waveform}
            hidden={mode !== 'audio' || collapsed}
          />
          {(mode !== 'audio' || collapsed) && (
            <div className="teacher-hairline-track" aria-hidden="true">
              <div className="teacher-hairline-fill" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </div>

        <span className="font-mono-num text-xs text-ink-muted shrink-0">
          {mode === 'audio' ? `${formatClock(elapsed)} / ${formatClock(duration)}` : `P.${page + 1} · ${Math.min(index + 1, Math.max(clips.length, 1))}/${Math.max(clips.length, 1)}`}
        </span>

        <button
          type="button"
          className="teacher-speed-btn"
          aria-label={`Playback speed ${speed.toFixed(1)}x`}
          onClick={cycleSpeed}
        >
          {speed.toFixed(1)}x
        </button>

        {!collapsed && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={hasRegion ? 'Loop region' : 'Loop sentence'}
              aria-pressed={loop}
              disabled={!current?.ready}
              onClick={() => setLoop(!loop)}
            >
              <Repeat size={15} weight={loop ? 'bold' : 'regular'} className={loop ? 'text-accent' : undefined} aria-hidden="true" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Teacher Script"
              disabled={!source || generating}
              onClick={() => {
                setDraft(clips.map(clip => clip.text).join('\n'))
                setScript(true)
              }}
            >
              <FileText size={15} weight="regular" aria-hidden="true" />
            </Button>
          </>
        )}

        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={collapsed ? 'Expand audio bar' : 'Collapse audio bar'}
          onClick={() => setCollapsed(prev => !prev)}
        >
          {collapsed ? <CaretUp size={15} weight="regular" aria-hidden="true" /> : <CaretDown size={15} weight="regular" aria-hidden="true" />}
        </Button>
      </div>

      {!collapsed && notice && <div className="px-4 pb-2"><Notice>{notice}</Notice></div>}

      <p className="sr-only" role="status">
        {finished ? 'Page complete' : mode === 'speech' ? 'Browser speech' : mode === 'audio' ? 'Neural audio' : generating ? 'Preparing teacher audio…' : ''}
      </p>

      <ol className="sr-only" aria-label="Follow-along script" ref={transcript} hidden={!clips.length || !activated.current}>
        {clips.map((clip, at) => (
          <li key={at} aria-current={at === index && mode ? 'true' : undefined}>
            <button
              type="button"
              disabled={!clip.ready}
              onClick={() => {
                setIndex(at)
                setPlaying(true)
                if (at === index) setClipVersion(value => value + 1)
              }}
            >
              {clip.text}
            </button>
          </li>
        ))}
      </ol>

      <Sheet open={script} onOpenChange={setScript}>
        <SheetContent side="bottom" className="teacher-drawer">
          <SheetTitle>Teacher Script</SheetTitle>
          <SheetDescription>Edit the narration for this page. Edits are saved on this device.</SheetDescription>
          <Field label="Script">
            <textarea rows={10} value={draft} maxLength={64000} onChange={event => setDraft(event.target.value)} />
          </Field>
          <div className="modal-actions">
            <Button variant="primary" disabled={!draft.trim() || saving} onClick={() => void saveScript()}>
              {saving ? 'Saving…' : 'Save script'}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </section>
  )
}
