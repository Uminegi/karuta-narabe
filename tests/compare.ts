import type { Settings } from '../src/config/settings'
import type { DetectionResult } from '../src/detection/detect'
import { toCard, type Card, type Point } from '../src/scoring/cards'
import { scoreLayout } from '../src/scoring/score'

export type Corners = [Point, Point, Point, Point]

/** tools/synth/generate.py が書き出す正解データのうち、テストと評価で使う部分 */
export interface Truth {
  image: { file: string; width: number; height: number }
  rows: number[]
  emptySide: 'left' | 'right'
  gap: number
  floorToImage: number[][]
  lensDistortion: number
  cards: {
    row: number
    col: number
    offset: Point
    floor: { center: Point; angleDeg: number; corners: Corners }
    image: { center: Point; corners: Corners }
  }[]
  options: { tilt: number; bow: number }
}

export interface Comparison {
  ok: boolean
  /** 23枚すべてが、別々の本物の札に重なっているか */
  matched: boolean
  /** 本物の札のうち、検出した札がなかった枚数 */
  missed: number
  /** 補正後の床面での、中心のずれ（札の幅 = 1）。全体の位置・向き・大きさは、正解に合わせてから比べる */
  positionMean: number
  positionMax: number
  /** 傾きのずれ（度） */
  angleMean: number
  angleMax: number
  inferredSides: number
  /** 正解の座標での総合スコア（基準時間ちょうど） */
  trueScore: number
  /** 検出した座標での総合スコア − 正解の座標での総合スコア */
  scoreDifference: number
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** 検出した札を、正解の札と突き合わせる。どの札かは写真の上の位置で決め、ずれと点数は補正後の床面の座標で比べる */
export function compare(truth: Truth, result: DetectionResult, settings: Settings): Comparison {
  const expected = truth.cards.map((card) => toCard({ corners: card.image.corners }))
  const width = mean(expected.map((card) => card.width))
  const found = result.cards.map((card) => toCard({ corners: card.corners }))
  const pairs = found.map((card) => {
    const distance = (other: Card) => Math.hypot(card.center.x - other.center.x, card.center.y - other.center.y) / width
    const nearest = expected.reduce((a, b) => (distance(b) < distance(a) ? b : a))
    return { index: expected.indexOf(nearest), distance: distance(nearest) }
  })
  const near = pairs.filter((pair) => pair.distance < 0.2)
  const covered = new Set(near.map((pair) => pair.index)).size
  const { positions, angles } = floorErrors(
    result.cards.map((card) => toCard({ corners: card.floor })),
    pairs.map(({ index }) => toCard({ corners: truth.cards[index]!.floor.corners })),
  )
  const score = (cards: { corners: Corners }[]) =>
    scoreLayout({ cards, rows: truth.rows, elapsedSeconds: settings.time.baseSeconds }, settings).total
  const trueScore = score(truth.cards.map((card) => card.floor))
  return {
    ok: result.ok,
    matched: covered === expected.length && near.length === found.length,
    missed: expected.length - covered,
    positionMean: mean(positions),
    positionMax: Math.max(0, ...positions),
    angleMean: mean(angles),
    angleMax: Math.max(0, ...angles),
    inferredSides: result.cards.reduce((sum, card) => sum + card.inferredSides, 0),
    trueScore,
    scoreDifference: result.ok ? score(result.cards.map((card) => ({ corners: card.floor }))) - trueScore : Number.NaN,
  }
}

/** found を平行移動・回転・拡大して expected に重ね、残ったずれを返す。並びの形は変えない */
function floorErrors(found: Card[], expected: Card[]) {
  const middle = (cards: Card[]) => ({ x: mean(cards.map((c) => c.center.x)), y: mean(cards.map((c) => c.center.y)) })
  const from = middle(found)
  const to = middle(expected)
  let re = 0
  let im = 0
  let norm = 0
  found.forEach(({ center }, i) => {
    const x = center.x - from.x
    const y = center.y - from.y
    const u = expected[i]!.center.x - to.x
    const v = expected[i]!.center.y - to.y
    re += x * u + y * v
    im += x * v - y * u
    norm += x * x + y * y
  })
  re /= norm
  im /= norm
  const turn = Math.atan2(im, re)
  return {
    positions: found.map(({ center }, i) => {
      const x = center.x - from.x
      const y = center.y - from.y
      const other = expected[i]!.center
      return Math.hypot(re * x - im * y + to.x - other.x, im * x + re * y + to.y - other.y)
    }),
    angles: found.map(({ angle }, i) => {
      const degrees = ((angle + turn - expected[i]!.angle) * 180) / Math.PI
      return Math.abs(degrees - 180 * Math.round(degrees / 180))
    }),
  }
}
