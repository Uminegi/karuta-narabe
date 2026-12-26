import type { DeviationSettings, Settings } from '../config/settings'
import { toCard, type CardInput } from './cards'
import { fitGrid, type EmptySide } from './grid'
import { timeCoefficient } from './time'

/** 段の構成（上の段からの枚数） */
export const LAYOUTS = {
  team: [12, 11],
  individual: [8, 8, 7],
} as const satisfies Record<string, readonly number[]>

export interface ScoreInput {
  /** 順番は問わない */
  cards: readonly CardInput[]
  rows: readonly number[]
  elapsedSeconds: number
}

export interface ScoreResult {
  /** 総合スコア = 基準点 × きれいさ × 時間係数 */
  total: number
  /** きれいさ（0〜1） */
  neatness: number
  /** 画面に出す点数。位置と向きは0〜100、時間は係数×100なので100を超えることがある */
  points: { position: number; direction: number; time: number }
  /** 点数にする前の値。調整と調査に使う */
  details: {
    /** 格子の点からのずれの平均（札の幅 = 1） */
    positionDeviation: number
    /** 段の向きからの傾きの平均（度） */
    directionDeviationDeg: number
    timeCoefficient: number
    /** 当てはめた格子の隙間（札の幅 = 1） */
    gap: number
    /** 当てはめた段の向き（度） */
    gridAngleDeg: number
    emptySide: EmptySide | null
  }
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** ずれの平均を0〜1の点にする */
export function deviationToScore(deviation: number, { fullAt, zeroAt, exponent }: DeviationSettings): number {
  const loss = Math.min(Math.max((deviation - fullAt) / (zeroAt - fullAt), 0), 1)
  return (1 - loss) ** exponent
}

export function scoreLayout({ cards: inputs, rows, elapsedSeconds }: ScoreInput, settings: Omit<Settings, 'detection' | 'correction'>): ScoreResult {
  const expected = rows.reduce((sum, count) => sum + count, 0)
  if (inputs.length !== expected) {
    throw new Error(`札の枚数が合いません: ${expected}枚のはずが${inputs.length}枚`)
  }

  const cards = inputs.map(toCard)
  const width = mean(cards.map((card) => card.width))
  const height = mean(cards.map((card) => card.height))
  const grid = fitGrid(cards, rows, width, height)

  const positionDeviation = mean(grid.distances) / width
  const directionDeviationDeg = mean(
    cards.map((card) => {
      const degrees = ((card.angle - grid.angle) * 180) / Math.PI
      return Math.abs(degrees - 180 * Math.round(degrees / 180))
    }),
  )

  const { position, direction } = settings.neatness
  const positionScore = deviationToScore(positionDeviation, position)
  const directionScore = deviationToScore(directionDeviationDeg, direction)
  const neatness =
    (position.weight * positionScore + direction.weight * directionScore) / (position.weight + direction.weight)
  const coefficient = timeCoefficient(elapsedSeconds, settings.time)

  return {
    total: settings.basePoints * neatness * coefficient,
    neatness,
    points: { position: positionScore * 100, direction: directionScore * 100, time: coefficient * 100 },
    details: {
      positionDeviation,
      directionDeviationDeg,
      timeCoefficient: coefficient,
      gap: grid.gap / width,
      gridAngleDeg: (grid.angle * 180) / Math.PI,
      emptySide: grid.emptySide,
    },
  }
}
