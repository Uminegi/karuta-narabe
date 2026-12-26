import type { DetectionResult, DetectionStage } from '../detection/detect'
import type { ScoreResult } from '../scoring/score'

export interface AnalyzeRequest {
  id: number
  /** 向きを直した写真の画素（RGBA） */
  pixels: ArrayBuffer
  width: number
  height: number
  rows: readonly number[]
  elapsedSeconds: number
}

export interface Analysis {
  detection: DetectionResult
  /** 撮り直しなら null */
  score: ScoreResult | null
  milliseconds: Record<DetectionStage | 'score', number>
}

export type WorkerMessage =
  /** 画像処理の準備ができた */
  | { type: 'ready'; milliseconds: number }
  | { type: 'done'; id: number; analysis: Analysis }
  /** id がなければ、準備に失敗した */
  | { type: 'error'; id?: number; message: string }
