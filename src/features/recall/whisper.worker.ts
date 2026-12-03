import { env, pipeline, type AutomaticSpeechRecognitionPipeline, type ProgressInfo } from '@huggingface/transformers'

const assets = new URL(import.meta.env.BASE_URL + 'document-assets/whisper/', self.location.origin).href
env.allowLocalModels = false
env.useBrowserCache = true
env.backends.onnx.wasm!.numThreads = 1
env.backends.onnx.wasm!.wasmPaths = {
  mjs: assets + 'ort-wasm-simd-threaded.mjs',
  wasm: assets + 'ort-wasm-simd-threaded.wasm',
}

let model: Promise<AutomaticSpeechRecognitionPipeline> | undefined
function loadModel() {
  model ??= pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny.en', {
    device: 'wasm', dtype: 'q8',
    progress_callback(progress: ProgressInfo) {
      if (progress.status === 'progress') self.postMessage({ kind: 'progress', percent: Math.floor(progress.progress) })
    },
  }).catch(error => { model = undefined; throw error })
  return model
}

self.onmessage = async ({ data }: MessageEvent<{ id: number; audio?: Float32Array }>) => {
  try {
    const transcribe = await loadModel()
    if (!data.audio) {
      self.postMessage({ id: data.id, kind: 'ready' })
      return
    }
    const result = await transcribe(data.audio, { chunk_length_s: 25, stride_length_s: 4 })
    self.postMessage({ id: data.id, kind: 'transcript', text: result.text.trim() })
  } catch (error) {
    self.postMessage({ id: data.id, kind: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
