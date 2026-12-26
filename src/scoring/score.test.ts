import { describe, expect, it } from 'vitest'
import type { Settings } from '../config/settings'
import type { CardInput, Point } from './cards'
import type { EmptySide } from './grid'
import { deviationToScore, LAYOUTS, scoreLayout } from './score'

// 設定JSONの調整でテストが壊れないよう、テスト用の値を使う
const settings: Omit<Settings, 'detection' | 'correction'> = {
  basePoints: 1000,
  neatness: {
    position: { weight: 1, fullAt: 0, zeroAt: 0.2, exponent: 1 },
    direction: { weight: 3, fullAt: 0, zeroAt: 10, exponent: 1 },
  },
  time: {
    baseSeconds: 60,
    min: 0.5,
    max: 1.5,
    curve: 'power',
    power: { k: 1 },
    exponential: { k: 1 },
    slowGaussian: { sigma: 1 },
  },
}

type RectCard = Extract<CardInput, { center: Point }>
const WIDTH = 50
const HEIGHT = 70

function layout(
  rows: readonly number[],
  { gap = 6, rowGap = gap, emptySide = 'right' }: { gap?: number; rowGap?: number; emptySide?: EmptySide } = {},
): RectCard[] {
  const columns = Math.max(...rows)
  return rows.flatMap((count, row) =>
    Array.from({ length: count }, (_, i) => ({
      center: {
        x: (i + (emptySide === 'left' ? columns - count : 0)) * (WIDTH + gap),
        y: row * (HEIGHT + rowGap),
      },
      width: WIDTH,
      height: HEIGHT,
      angleDeg: 0,
    })),
  )
}

/** 並び全体を回し、拡大して、ずらす */
function transform(cards: RectCard[], angleDeg: number, scale = 1, shift: Point = { x: 0, y: 0 }): RectCard[] {
  const cos = Math.cos((angleDeg * Math.PI) / 180) * scale
  const sin = Math.sin((angleDeg * Math.PI) / 180) * scale
  return cards.map((card) => ({
    center: {
      x: card.center.x * cos - card.center.y * sin + shift.x,
      y: card.center.x * sin + card.center.y * cos + shift.y,
    },
    width: card.width * scale,
    height: card.height * scale,
    angleDeg: card.angleDeg + angleDeg,
  }))
}

function toCorners(card: RectCard, firstCorner = 0): CardInput {
  const base = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => ({ ...card, center: { x: (sx! * card.width) / 2, y: (sy! * card.height) / 2 } }))
  const turned = transform(base, card.angleDeg, 1, card.center).map((c) => c.center)
  return { corners: [0, 1, 2, 3].map((i) => turned[(i + firstCorner) % 4]!) as [Point, Point, Point, Point] }
}

const score = (cards: readonly CardInput[], rows: readonly number[] = LAYOUTS.team, elapsedSeconds = 60) =>
  scoreLayout({ cards, rows, elapsedSeconds }, settings)

const modes = Object.entries(LAYOUTS)
const sides: EmptySide[] = ['left', 'right']

describe.each(modes)('きれいに並んだ陣（%s）', (_, rows) => {
  it.each(sides)('空きが %s でも満点で、空きの側と隙間が分かる', (emptySide) => {
    const result = score(layout(rows, { emptySide }), rows)
    expect(result.total).toBeCloseTo(1000)
    expect(result.points).toEqual({
      position: expect.closeTo(100),
      direction: expect.closeTo(100),
      time: expect.closeTo(100),
    })
    expect(result.details.emptySide).toBe(emptySide)
    expect(result.details.gap).toBeCloseTo(6 / WIDTH)
  })

  it.each([-30, 5, 90, 180, 200])('並び全体が%s度回っても、大きさや位置が変わっても満点', (angle) => {
    const cards = transform(layout(rows, { emptySide: 'left' }), angle, 3.7, { x: 900, y: -40 })
    const result = score(cards, rows)
    expect(result.neatness).toBeCloseTo(1)
    expect(result.details.emptySide).toBe('left')
  })
})

describe('入力の形', () => {
  const cards = layout(LAYOUTS.team).map((card, i) => ({ ...card, angleDeg: (i % 5) - 1 }))
  const expected = score(cards)

  it('四隅で渡しても、中心・大きさ・角度で渡しても同じ', () => {
    for (const first of [0, 1, 2, 3]) {
      const result = score(cards.map((card) => toCorners(card, first)))
      expect(result.total).toBeCloseTo(expected.total)
      expect(result.details.directionDeviationDeg).toBeCloseTo(expected.details.directionDeviationDeg)
    }
  })
  it('四隅が逆回りでも同じ', () => {
    const reversed = cards.map((card) => {
      const { corners } = toCorners(card) as { corners: [Point, Point, Point, Point] }
      return { corners: [...corners].reverse() as [Point, Point, Point, Point] }
    })
    expect(score(reversed).total).toBeCloseTo(expected.total)
  })
  it('札の順番や、上下逆の札に左右されない', () => {
    const shuffled = cards
      .map((card, i) => (i % 3 ? card : { ...card, angleDeg: card.angleDeg + 180 }))
      .sort((a, b) => Math.sin(a.center.x + a.center.y) - Math.sin(b.center.x + b.center.y))
    expect(score(shuffled).total).toBeCloseTo(expected.total)
  })
  it('枚数や時間がおかしければエラーにする', () => {
    expect(() => score(cards.slice(1))).toThrow('23枚のはずが22枚')
    expect(() => score(cards, LAYOUTS.team, 0)).toThrow('かかった時間')
    expect(() => score(cards, LAYOUTS.team, Number.NaN)).toThrow('かかった時間')
  })
})

describe('向きのずれ', () => {
  it('全札が段に対して同じだけ傾いていたら、その角度の分だけ減点する', () => {
    const cards = layout(LAYOUTS.team).map((card) => ({ ...card, angleDeg: 4 }))
    const result = score(cards)
    expect(result.details.directionDeviationDeg).toBeCloseTo(4)
    expect(result.points.direction).toBeCloseTo(60)
    expect(result.points.position).toBeCloseTo(100)
    expect(result.neatness).toBeCloseTo((1 * 1 + 3 * 0.6) / 4)
  })
  it('段に対する傾きは、並び全体が回っていても同じに測る', () => {
    const cards = layout(LAYOUTS.team).map((card) => ({ ...card, angleDeg: 4 }))
    expect(score(transform(cards, 12)).details.directionDeviationDeg).toBeCloseTo(4)
  })
  it('左右に傾いた札が打ち消し合わない', () => {
    const cards = layout(LAYOUTS.team).map((card, i) => ({ ...card, angleDeg: i % 2 ? 3 : -3 }))
    expect(score(cards).details.directionDeviationDeg).toBeCloseTo(3)
  })
})

describe('位置のずれ', () => {
  it('1枚だけずれると、全札の平均に薄まる', () => {
    const cards = layout(LAYOUTS.team)
    cards[5]!.center.y -= 10
    const { positionDeviation } = score(cards).details
    expect(positionDeviation).toBeGreaterThan(0.2 / 23)
    expect(positionDeviation).toBeLessThan((2 * 0.2) / 23)
  })
  it('上下の隙間だけ広いと減点し、向きにはほとんど影響しない', () => {
    const result = score(layout(LAYOUTS.team, { gap: 6, rowGap: 16 }))
    expect(result.points.position).toBeLessThan(90)
    // 最下段が1枚少なく左右非対称なので、一番よく合う格子はわずかに回る
    expect(result.details.directionDeviationDeg).toBeLessThan(0.2)
  })
  it('隙間が広くても、横と上下でそろっていれば減点しない', () => {
    expect(score(layout(LAYOUTS.individual, { gap: 20 }), LAYOUTS.individual).points.position).toBeCloseTo(100)
  })
  it('ずれが大きいほど点が下がる', () => {
    const points = [0, 2, 4, 8].map((size) => {
      const cards = layout(LAYOUTS.team)
      cards.forEach((card, i) => {
        card.center.x += size * Math.sin(i * 12.9)
        card.center.y += size * Math.sin(i * 78.2)
      })
      return score(cards).points.position
    })
    expect(points).toEqual([...points].sort((a, b) => b - a))
    expect(new Set(points).size).toBe(4)
  })
})

describe('総合スコア', () => {
  it('基準点 × きれいさ × 時間係数になる', () => {
    const cards = layout(LAYOUTS.team).map((card) => ({ ...card, angleDeg: 4 }))
    const result = score(cards, LAYOUTS.team, 50)
    expect(result.total).toBeCloseTo(1000 * 0.7 * 1.2)
    expect(result.points.time).toBeCloseTo(120)
  })
})

describe('deviationToScore', () => {
  const curve = { weight: 1, fullAt: 1, zeroAt: 3, exponent: 2 }
  it.each([
    [0, 1],
    [1, 1],
    [2, 0.25],
    [3, 0],
    [9, 0],
  ])('ずれ%sなら%s', (deviation, expected) => {
    expect(deviationToScore(deviation, curve)).toBeCloseTo(expected)
  })
})
