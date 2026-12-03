export type SpeechEngine = 'browser' | 'whisper' | 'manual'

type SpeechResult = { isFinal: boolean; 0: { transcript: string } }
interface Recognition {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: { resultIndex: number; results: ArrayLike<SpeechResult> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition
  webkitSpeechRecognition?: new () => Recognition
}
const recognitionClass = () => (window as SpeechWindow).SpeechRecognition ?? (window as SpeechWindow).webkitSpeechRecognition

export interface Capture {
  analyser?: AnalyserNode
  stop: () => Promise<string>
  cancel: () => void
}

export interface WhisperWorker {
  load: () => Promise<string>
  transcribe: (audio: Float32Array<ArrayBuffer>) => Promise<string>
  cancel: () => void
}

export function createWhisper(onProgress: (percent: number) => void): WhisperWorker {
  const worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), { type: 'module' })
  let id = 0
  let pending: { resolve: (text: string) => void; reject: (error: Error) => void } | undefined
  worker.onmessage = ({ data }) => {
    if (data.kind === 'progress') { onProgress(data.percent); return }
    if (data.id !== id || !pending) return
    const request = pending
    pending = undefined
    if (data.kind === 'error') request.reject(new Error(data.message))
    else request.resolve(data.text ?? '')
  }
  worker.onerror = () => {
    pending?.reject(new Error('The offline speech engine could not load in this browser.'))
    pending = undefined
  }
  function request(audio?: Float32Array<ArrayBuffer>) {
    return new Promise<string>((resolve, reject) => {
      if (pending) { reject(new Error('The speech engine is busy.')); return }
      pending = { resolve, reject }
      worker.postMessage({ id: ++id, audio }, audio ? [audio.buffer] : [])
    })
  }
  return {
    load: () => request(),
    transcribe: request,
    cancel: () => {
      worker.terminate()
      pending?.reject(new DOMException('Speech session ended.', 'AbortError'))
      pending = undefined
    },
  }
}

async function microphone() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access needs a secure browser connection.')
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  let context: AudioContext | undefined
  let analyser: AnalyserNode | undefined
  try {
    context = new AudioContext()
    analyser = context.createAnalyser()
    analyser.fftSize = 128
    context.createMediaStreamSource(stream).connect(analyser)
    void context.resume().catch(() => undefined)
  } catch {
    // The Web Speech API and MediaRecorder can still capture audio without a waveform.
  }
  return {
    stream, analyser,
    close() {
      stream.getTracks().forEach(track => track.stop())
      if (context && context.state !== 'closed') void context.close().catch(() => undefined)
    },
  }
}

function browserCapture(onError: (message: string) => void, signal: AbortSignal, onMeter: (meter: AnalyserNode) => void): Capture {
  const Constructor = recognitionClass()
  if (!Constructor) throw new Error('This browser does not support browser speech. Choose Offline Whisper or type a transcript.')
  const recognition = new Constructor()
  recognition.lang = 'en-US'
  recognition.continuous = true
  recognition.interimResults = true
  let listening = true
  let session: string[] = []
  const preceding: string[] = []
  let meter: Awaited<ReturnType<typeof microphone>> | undefined
  let finish: (() => void) | undefined
  let timer: number | undefined
  let restart: number | undefined

  recognition.onresult = event => {
    for (let index = event.resultIndex; index < event.results.length; index++) {
      session[index] = event.results[index][0].transcript.trim()
    }
    session.length = event.results.length
  }
  recognition.onend = () => {
    if (!listening) { finish?.(); return }
    preceding.push(...session)
    session = []
    restart = window.setTimeout(() => {
      if (!listening || signal.aborted) return
      try { recognition.start() } catch { onError('Speech recognition stopped. Finish to use the transcript so far.') }
    }, 120)
  }
  recognition.onerror = event => {
    if (event.error === 'no-speech' || event.error === 'aborted' || !listening) return
    listening = false
    meter?.close()
    onError(event.error === 'not-allowed' || event.error === 'service-not-allowed'
      ? 'Allow microphone access or type a transcript.'
      : 'Browser speech is unavailable. Try Offline Whisper or type a transcript.')
  }
  recognition.start()
  void microphone().then(input => {
    if (!listening || signal.aborted) { input.close(); return }
    meter = input
    if (input.analyser) onMeter(input.analyser)
  }).catch(() => undefined)

  function closeMeter() {
    listening = false
    window.clearTimeout(restart)
    meter?.close()
  }
  const cancel = () => {
    closeMeter()
    window.clearTimeout(timer)
    recognition.abort()
    finish?.()
  }
  signal.addEventListener('abort', cancel, { once: true })
  return {
    stop: () => new Promise(resolve => {
      const wasListening = listening
      closeMeter()
      finish = () => {
        window.clearTimeout(timer)
        finish = undefined
        signal.removeEventListener('abort', cancel)
        resolve([...preceding, ...session].filter(Boolean).join(' '))
      }
      if (!wasListening) { finish(); return }
      timer = window.setTimeout(() => { recognition.abort(); finish?.() }, 1500)
      try { recognition.stop() } catch { finish?.() }
    }),
    cancel,
  }
}

async function pcm16k(blob: Blob) {
  const decoder = new AudioContext()
  try {
    const input = await decoder.decodeAudioData(await blob.arrayBuffer())
    const resample = new OfflineAudioContext(1, Math.max(1, Math.ceil(input.duration * 16_000)), 16_000)
    const source = resample.createBufferSource()
    source.buffer = input
    source.connect(resample.destination)
    source.start()
    const samples = (await resample.startRendering()).getChannelData(0)
    return new Float32Array(samples)
  } finally {
    await decoder.close()
  }
}

async function offlineCapture(whisper: WhisperWorker, signal: AbortSignal): Promise<Capture> {
  const mic = await microphone()
  if (signal.aborted) {
    mic.close()
    throw new DOMException('Speech session ended.', 'AbortError')
  }
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(mic.stream)
    recorder.start(250)
  } catch (error) {
    mic.close()
    throw error
  }
  const chunks: Blob[] = []
  let recordingError: Error | undefined
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
  recorder.onerror = () => { recordingError = new Error('The recording failed. Try again or type a transcript.') }
  const stopped = new Promise<void>(resolve => { recorder.onstop = () => { mic.close(); resolve() } })
  function cancel() {
    if (recorder.state !== 'inactive') recorder.stop()
    mic.close()
  }
  signal.addEventListener('abort', cancel, { once: true })
  return {
    analyser: mic.analyser,
    async stop() {
      if (recorder.state !== 'inactive') recorder.stop()
      await stopped
      signal.removeEventListener('abort', cancel)
      if (recordingError) throw recordingError
      if (!chunks.length || signal.aborted) return ''
      const audio = await pcm16k(new Blob(chunks, { type: recorder.mimeType }))
      return signal.aborted ? '' : whisper.transcribe(audio)
    },
    cancel,
  }
}

export async function startCapture(engine: SpeechEngine, signal: AbortSignal, onError: (message: string) => void,
  onMeter: (meter: AnalyserNode) => void, whisper: WhisperWorker): Promise<Capture> {
  if (engine === 'browser') return browserCapture(onError, signal, onMeter)
  if (engine === 'whisper') return offlineCapture(whisper, signal)
  return { stop: async () => '', cancel() {} }
}
