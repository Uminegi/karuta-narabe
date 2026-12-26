import { describe, expect, it } from 'vitest'
import { settings } from '../config/settings'
import { scoreLayout } from '../scoring/score'
import { fitCamera, project, tiltDeg, unproject, type Camera } from './camera'
import { rectCorners, type Corners } from './geometry'

const image = { width: 1600, height: 1200 }
const { correction } = settings

const cameraAt = (tilt: number, distortion: number, side = 0): Camera => ({
  center: { x: 799.5, y: 599.5 },
  radius: 1000,
  rx: (-tilt * Math.PI) / 180,
  ry: (side * Math.PI) / 180,
  distance: 13,
  focal: 1.25,
  distortion,
  aspect: 1.4,
})

/** 団体戦の並び。bow は段の両端を手前へずらす距離、turn は札だけを回す角度 */
function layout({ bow = 0, turn = () => 0 }: { bow?: number; turn?: (index: number) => number } = {}): Corners[] {
  return Array.from({ length: 23 }, (_, i) => {
    const x = (i < 12 ? i : i - 12) * 1.13 - 6.2
    const y = (i < 12 ? -0.77 : 0.76) + bow * (x / 6.2) ** 2
    return rectCorners({ x, y, w: 1, h: 1.4, angle: (turn(i) * Math.PI) / 180 })
  })
}

const shoot = (camera: Camera, cards: Corners[], noise = 0) => {
  let seed = 1
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * noise
  return cards.map(
    (corners) =>
      corners.map((p) => {
        const q = project(camera, p)
        return { x: q.x + random(), y: q.y + random() }
      }) as Corners,
  )
}

const total = (cards: Corners[]) =>
  scoreLayout({ cards: cards.map((corners) => ({ corners })), rows: [12, 11], elapsedSeconds: 60 }, settings).total

const correct = (photo: Corners[], options = correction) => {
  const fit = fitCamera(photo, image, options)!
  return { ...fit, floor: photo.map((corners) => corners.map((p) => unproject(fit.camera, p)) as Corners) }
}

describe('撮影の傾きとレンズの推定', () => {
  it.each([0, -0.035, 0.03])('床面と画像の変換が、ゆがみ%sでも互いに逆になる', (distortion) => {
    const camera = cameraAt(25, distortion, 5)
    const p = unproject(camera, project(camera, { x: 5, y: -2 }))
    expect(p.x).toBeCloseTo(5, 6)
    expect(p.y).toBeCloseTo(-2, 6)
  })

  it.each([
    [0, 0, 0],
    [15, -0.0175, 0],
    [30, -0.035, 0],
    [20, -0.035, 15],
  ])('傾き%s度・ゆがみ%s・横の傾き%s度を当てる', (tilt, distortion, side) => {
    const { camera } = correct(shoot(cameraAt(tilt, distortion, side), layout(), 0.3))
    expect(Math.abs(tiltDeg(camera) - tiltDeg(cameraAt(tilt, distortion, side)))).toBeLessThan(2)
    expect(Math.abs(camera.distortion - distortion)).toBeLessThan(0.005)
  })

  it.each([0, 15, 30])('完璧な並びは、傾き%s度とゆがみがあっても満点に近い', (tilt) => {
    expect(total(correct(shoot(cameraAt(tilt, -0.035), layout(), 0.3)).floor)).toBeGreaterThan(995)
  })

  it.each([0.2, -0.2])('弓なりの並び（%s）を、まっすぐに直さない', (bow) => {
    const cards = layout({ bow })
    for (const [tilt, distortion] of [[0, 0], [20, -0.035]] as const) {
      const { floor, camera } = correct(shoot(cameraAt(tilt, distortion), cards))
      expect(Math.abs(camera.distortion - distortion)).toBeLessThan(0.002)
      expect(Math.abs(total(floor) - total(cards))).toBeLessThan(2)
    }
  })

  it('全札が段に対して同じだけ傾いていても、向きをそろえてしまわない', () => {
    const cards = layout({ turn: () => 4 })
    expect(Math.abs(total(correct(shoot(cameraAt(20, 0), cards)).floor) - total(cards))).toBeLessThan(2)
  })

  it('形の違う四角形が混ざっても、引っ張られない', () => {
    const photo = shoot(cameraAt(20, 0), layout(), 0.3)
    photo[3] = photo[3]!.map((p, i) => (i === 1 || i === 2 ? { x: p.x + 25, y: p.y } : p)) as Corners
    expect(Math.abs(tiltDeg(correct(photo).camera) - 20)).toBeLessThan(2)
  })

  it('ゆがみの補正を切ると、ゆがみは0のまま', () => {
    const photo = shoot(cameraAt(15, -0.035), layout())
    expect(correct(photo, { ...correction, lensDistortion: false }).camera.distortion).toBe(0)
  })

  it('縦横比は範囲に収め、端に張り付いたら知らせる', () => {
    const photo = shoot(cameraAt(20, 0), layout())
    const narrow = correct(photo, { ...correction, aspect: [1.33, 1.36] })
    expect(narrow.aspectAtLimit).toBe(true)
    expect(narrow.camera.aspect).toBeCloseTo(1.36)
    expect(correct(photo).aspectAtLimit).toBe(false)
  })

  it('札が少なすぎれば求めない', () => {
    expect(fitCamera(shoot(cameraAt(20, 0), layout()).slice(0, 5), image, correction)).toBeNull()
  })
})
