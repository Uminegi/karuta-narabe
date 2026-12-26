import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { settings } from '../src/config/settings'
import type { Point } from '../src/scoring/cards'
import { scoreLayout } from '../src/scoring/score'
import type { Truth } from './compare'

interface NamedTruth extends Truth {
  name: string
}

const folder = fileURLToPath(new URL('../private/synthetic/testset/', import.meta.url))
const truths: NamedTruth[] = existsSync(folder)
  ? readdirSync(folder)
      .filter((file) => file.endsWith('.json'))
      .map((file) => ({ name: file.replace('.json', ''), ...JSON.parse(readFileSync(folder + file, 'utf8')) }))
  : []

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
const score = (truth: Truth, plane: 'floor' | 'image') =>
  scoreLayout(
    {
      cards: truth.cards.map((card) => ({ corners: card[plane].corners })),
      rows: truth.rows,
      elapsedSeconds: settings.time.baseSeconds,
    },
    settings,
  )
const named = (name: string) => {
  const truth = truths.find((t) => t.name === name)
  if (!truth) throw new Error(`${name} がありません。generate.py --testset で作り直してください`)
  return truth
}

// CI で生成に失敗したとき、スキップのまま通ってしまわないようにする
it.runIf(process.env.REQUIRE_SYNTHETIC)('合成画像が用意されている', () => {
  expect(truths.length).toBeGreaterThan(0)
})

describe.skipIf(truths.length === 0)('合成画像の正解データ', () => {
  it.each(truths)('$name: 画像があり、画像上の座標が床面の座標の変換と合う', (truth) => {
    expect(existsSync(folder + truth.image.file)).toBe(true)
    const [a, b, c] = truth.floorToImage as [number[], number[], number[]]
    const dot = (row: number[], p: Point) => row[0]! * p.x + row[1]! * p.y + row[2]!
    const { width, height } = truth.image
    const middle = { x: (width - 1) / 2, y: (height - 1) / 2 }
    for (const card of truth.cards) {
      card.floor.corners.forEach((p, i) => {
        const actual = card.image.corners[i]!
        // レンズのゆがみの分だけ、画像の中心へ寄せる
        const x = dot(a, p) / dot(c, p) - middle.x
        const y = dot(b, p) / dot(c, p) - middle.y
        const shrink = 1 + (truth.lensDistortion * 4 * (x * x + y * y)) / (width ** 2 + height ** 2)
        expect(middle.x + x * shrink).toBeCloseTo(actual.x, 3)
        expect(middle.y + y * shrink).toBeCloseTo(actual.y, 3)
        expect(actual.x).toBeGreaterThanOrEqual(0)
        expect(actual.x).toBeLessThan(truth.image.width)
        expect(actual.y).toBeGreaterThanOrEqual(0)
        expect(actual.y).toBeLessThan(truth.image.height)
      })
    }
  })

  it.each(truths)('$name: 空きの側と、置いたときのばらつきどおりのずれが出る', (truth) => {
    const { details } = score(truth, 'floor')
    expect(details.emptySide).toBe(truth.emptySide)
    // 格子はずれの2乗和が最小になるように合わせるので、置いたときのずれより大きくはならない
    const placedRms = Math.sqrt(mean(truth.cards.map(({ offset }) => offset.x ** 2 + offset.y ** 2)))
    expect(details.positionDeviation).toBeLessThanOrEqual(placedRms + 1e-6)
    // 傾きの差は、当てはめた段の向きのずれの分に収まる
    const placedAngle = mean(truth.cards.map((card) => Math.abs(card.floor.angleDeg)))
    expect(Math.abs(details.directionDeviationDeg - placedAngle)).toBeLessThanOrEqual(
      Math.abs(details.gridAngleDeg) + 1e-6,
    )
  })

  it.each(truths.filter((t) => t.options.tilt === 0 && t.lensDistortion === 0))(
    '$name: 真上から撮れば、画像上の座標でも床面の座標でも同じ点数になる',
    (truth) => {
      expect(score(truth, 'image').total).toBeCloseTo(score(truth, 'floor').total, 3)
    },
  )

  it.each(['team-perfect', 'team-perfect-left-roll', 'individual-perfect'])('%s: 満点になる', (name) => {
    const { neatness, details } = score(named(name), 'image')
    expect(neatness).toBeCloseTo(1)
    expect(details.gap).toBeCloseTo(named(name).gap)
  })

  it('全札が同じだけ傾いていると、向きだけ下がる', () => {
    const { points, details } = score(named('team-common-tilt'), 'image')
    expect(details.directionDeviationDeg).toBeCloseTo(4)
    expect(points.direction).toBeLessThan(100)
    expect(points.position).toBeCloseTo(100)
  })

  it('ばらつきが大きいほど、位置も向きも下がる', () => {
    const [none, small, large] = ['team-perfect', 'team-small-jitter', 'team-large-jitter'].map(
      (name) => score(named(name), 'floor').points,
    )
    for (const key of ['position', 'direction'] as const) {
      expect(none![key]).toBeGreaterThan(small![key])
      expect(small![key]).toBeGreaterThan(large![key])
    }
  })
})
