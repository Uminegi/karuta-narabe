import opencv from '@techstark/opencv-js'
import { settings } from '../config/settings'
import type { Cv } from '../detection/candidates'
import { detectCards } from '../detection/detect'
import { scoreLayout } from '../scoring/score'
import type { Analysis, AnalyzeRequest, WorkerMessage } from './protocol'

const post = (message: WorkerMessage) => self.postMessage(message)
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

// 型の上ではそのまま使える形だが、実際は準備が終わるのを待つ Promise が入っている
const ready = Promise.resolve(opencv as unknown as Promise<Cv>)
ready.then(
  () => post({ type: 'ready', milliseconds: performance.now() }),
  (error: unknown) => post({ type: 'error', message: messageOf(error) }),
)

self.onmessage = async ({ data }: MessageEvent<AnalyzeRequest>) => {
  try {
    post({ type: 'done', id: data.id, analysis: analyze(await ready, data) })
  } catch (error) {
    post({ type: 'error', id: data.id, message: messageOf(error) })
  }
}

function analyze(cv: Cv, { pixels, width, height, rows, elapsedSeconds }: AnalyzeRequest): Analysis {
  const milliseconds = { shrink: 0, tilt: 0, detect: 0, score: 0 }
  const image = { data: new Uint8Array(pixels), width, height }
  const detection = detectCards(cv, image, rows, settings, (stage, time) => (milliseconds[stage] += time))
  const started = performance.now()
  const score = detection.ok
    ? scoreLayout({ cards: detection.cards.map((card) => ({ corners: card.floor })), rows, elapsedSeconds }, settings)
    : null
  milliseconds.score = performance.now() - started
  return { detection, score, milliseconds }
}
