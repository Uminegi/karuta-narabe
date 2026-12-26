import { analyze, prepare } from '../analysis/client'
import type { Analysis } from '../analysis/protocol'
import { drawUpright, readPixels, toJpeg, type Photo, type Turns } from '../photo/photo'

/** 1回分の結果 */
export interface Run {
  analysis: Analysis
  /** 調べた写真（向きを直したもの）の大きさ */
  width: number
  height: number
  /** 向きを直した写真。撮影情報は入っていない。テスト用モードでだけ作る */
  jpeg: Blob | null
  /** 段階ごとの時間（ミリ秒） */
  times: Times
}

export const STAGES = {
  open: '写真を開く（選んだとき）',
  draw: '向きを直して画素を取り出す',
  wait: '画像処理の準備を待つ',
  shrink: '写真を縮める',
  tilt: '傾きを求める',
  detect: '札を見つける',
  score: '採点する',
  other: 'そのほか（受け渡しなど）',
  /** 「さいてんする」を押してから結果が出るまで。open は含まない */
  total: '合計（ボタンを押してから）',
} as const

export type Times = Record<keyof typeof STAGES, number>

export async function runAnalysis(
  photo: Photo,
  turns: Turns,
  openMs: number,
  rows: readonly number[],
  elapsedMs: number,
  keepJpeg: boolean,
): Promise<Run> {
  const started = performance.now()
  // 重い処理の前に「しらべているよ」を画面に出す
  await new Promise((resolve) => setTimeout(resolve, 30))
  const drawStarted = performance.now()
  const canvas = drawUpright(photo, turns)
  try {
    const { width, height } = canvas
    const pixels = readPixels(canvas)
    const draw = performance.now() - drawStarted
    const waitStarted = performance.now()
    await prepare()
    const wait = performance.now() - waitStarted
    const analysis = await analyze({ pixels, width, height, rows, elapsedSeconds: elapsedMs / 1000 })
    const total = performance.now() - started
    const known = { draw, wait, ...analysis.milliseconds }
    const other = total - Object.values(known).reduce((sum, value) => sum + value, 0)
    const jpeg = keepJpeg ? await toJpeg(canvas) : null
    return { analysis, width, height, jpeg, times: { open: openMs, ...known, other, total } }
  } finally {
    canvas.width = canvas.height = 0 // iPhone は canvas に使えるメモリが少ないので、すぐに空ける
  }
}
