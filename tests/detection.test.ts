import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { settings } from '../src/config/settings'
import { detectCards } from '../src/detection/detect'
import { loadCv, readImage } from '../tools/detect/common'
import { compare, type Truth } from './compare'

const folder = fileURLToPath(new URL('../private/synthetic/testset/', import.meta.url))
const cases = existsSync(folder)
  ? readdirSync(folder)
      .filter((file) => file.endsWith('.json'))
      .map((file) => ({
        name: file.replace('.json', ''),
        truth: JSON.parse(readFileSync(folder + file, 'utf8')) as Truth,
      }))
  : []

describe.skipIf(cases.length === 0)('合成画像からの検出', async () => {
  const cv = await loadCv()
  const detect = async (truth: Truth) => {
    const result = detectCards(cv, await readImage(folder + truth.image.file), truth.rows, settings)
    return { result, comparison: compare(truth, result, settings) }
  }

  // messy と outliers では、大きくずれた札を捨てていないか、opponent では相手の札を混ぜていないかも分かる
  it.each(cases)('$name: 自陣の23枚を、正しい位置で見つける', async ({ truth }) => {
    const { result, comparison } = await detect(truth)
    expect(result.ok).toBe(true)
    expect(comparison).toMatchObject({ matched: true, missed: 0 })
    expect(comparison.positionMax).toBeLessThan(0.03)
    expect(comparison.angleMax).toBeLessThan(1.5)
    expect(Math.abs(comparison.scoreDifference)).toBeLessThan(20)
  })

  it.each(cases.filter(({ name }) => name.includes('perfect')))('$name: 検出の誤差では減点されない', async ({ truth }) => {
    const { comparison } = await detect(truth)
    expect(comparison.trueScore).toBeCloseTo(1000)
    expect(comparison.scoreDifference).toBeCloseTo(0)
  })

  it.each(cases.filter(({ name }) => name.includes('bow')))(
    '$name: 弓なりの並びを、正解より高い点にしない',
    async ({ truth }) => {
      const { result, comparison } = await detect(truth)
      expect(result.ok).toBe(true)
      expect(comparison.trueScore).toBeLessThan(850)
      expect(comparison.scoreDifference).toBeLessThan(10)
    },
  )

  it('傾きが上限を超えたら、撮り直しにする', async () => {
    const { truth } = cases.find(({ name }) => name === 'team-perfect-tilt')!
    const image = await readImage(folder + truth.image.file)
    const strict = { ...settings, correction: { ...settings.correction, maxTiltDeg: 10 } }
    expect(detectCards(cv, image, truth.rows, strict)).toMatchObject({ ok: false, reason: 'tooTilted' })
  })

  it('斜め補正を切ると、写真の座標のまま返す', async () => {
    const { truth } = cases.find(({ name }) => name === 'team-perfect')!
    const image = await readImage(folder + truth.image.file)
    const off = { ...settings, correction: { ...settings.correction, enabled: false } }
    const result = detectCards(cv, image, truth.rows, off)
    expect(result).toMatchObject({ ok: true, correction: null })
    expect(result.cards[0]!.floor).toEqual(result.cards[0]!.corners)
  })

  it('札が足りなければ、撮り直しにする', async () => {
    const { truth } = cases.find(({ name }) => name === 'team-perfect')!
    const image = await readImage(folder + truth.image.file)
    const data = new Uint8Array(image.data)
    // 自陣の1枚を、すぐ下の床の色で塗りつぶす
    const { corners } = truth.cards[14]!.image
    const floor = data.slice(0, 4)
    for (let y = Math.floor(corners[0].y) - 1; y <= corners[2].y + 1; y++) {
      for (let x = Math.floor(corners[0].x) - 1; x <= corners[2].x + 1; x++) data.set(floor, (y * image.width + x) * 4)
    }
    const result = detectCards(cv, { ...image, data }, truth.rows, settings)
    expect(result).toMatchObject({ ok: false, reason: 'countMismatch', rowCounts: [12, 10] })
  })

  it('札のない画像なら、撮り直しにする', () => {
    const image = { data: new Uint8Array(800 * 600 * 4).fill(200), width: 800, height: 600 }
    expect(detectCards(cv, image, [12, 11], settings)).toMatchObject({ ok: false, reason: 'noCards' })
  })
})
