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
  cards: {
    row: number
    col: number
    offset: Point
    floor: { center: Point; angleDeg: number; corners: Corners }
    image: { center: Point; corners: Corners }
  }[]
  options: { tilt: number }
}

export interface Comparison {
  ok: boolean
  /** 23枚すべてが、別々の本物の札に重なっているか */
  matched: boolean
  /** 本物の札のうち、検出した札がなかった枚数 */
  missed: number
  /** 中心のずれ（札の幅 = 1） */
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

/** 検出した札を、正解の札と突き合わせる。斜め補正の前なので、真上から撮った画像で使う */
export function compare(truth: Truth, result: DetectionResult, settings: Settings): Comparison {
  const expected = truth.cards.map((card) => toCard({ corners: card.image.corners }))
  const width = mean(expected.map((card) => card.width))
  const found = result.cards.map((card) => toCard({ corners: card.corners }))
  const pairs = found.map((card) => {
    const distance = (other: Card) => Math.hypot(card.center.x - other.center.x, card.center.y - other.center.y) / width
    const nearest = expected.reduce((a, b) => (distance(b) < distance(a) ? b : a))
    const degrees = ((card.angle - nearest.angle) * 180) / Math.PI
    return { nearest, position: distance(nearest), angle: Math.abs(degrees - 180 * Math.round(degrees / 180)) }
  })
  const near = pairs.filter((pair) => pair.position < 0.2)
  const covered = new Set(near.map((pair) => pair.nearest)).size
  const score = (cards: { corners: Corners }[]) =>
    scoreLayout({ cards, rows: truth.rows, elapsedSeconds: settings.time.baseSeconds }, settings).total
  const trueScore = score(truth.cards.map((card) => card.image))
  return {
    ok: result.ok,
    matched: covered === expected.length && near.length === found.length,
    missed: expected.length - covered,
    positionMean: mean(pairs.map((pair) => pair.position)),
    positionMax: Math.max(0, ...pairs.map((pair) => pair.position)),
    angleMean: mean(pairs.map((pair) => pair.angle)),
    angleMax: Math.max(0, ...pairs.map((pair) => pair.angle)),
    inferredSides: result.cards.reduce((sum, card) => sum + card.inferredSides, 0),
    trueScore,
    scoreDifference: result.ok ? score(result.cards) - trueScore : Number.NaN,
  }
}
